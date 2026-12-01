import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { badRequest, notFound } from "../api/errors";
import { classifyReply, type Classification } from "../classifier";
import { addMinutes, campaignNow } from "../clock";
import { config } from "../config";
import { getDb, type Db } from "../db";
import { rowsOf } from "../db/migrate";
import {
  campaigns,
  creators as creatorsTable,
  emails,
  invitations,
  type CampaignRow,
  type EmailRow,
  type HistoryEntry,
  type InvitationRow,
} from "../db/schema";
import { flushQueue, MailQueue, writeEmail } from "../email/outbox";
import { decideReply, type Action } from "../engine/decide";
import type { GuardrailViolation } from "../engine/guardrail";
import { SUMMARY_SUBJECT, templates, VALIDATION_SUBJECT } from "../engine/templates";
import { dueTimerEvents } from "../engine/timers";
import { isFinal, type EmailSpec, type InviteCtx, type InviteState, type Status } from "../engine/types";
import type { RosterResult } from "../roster/types";

// ------------------------------------------------------------------------------------------------
// helpers
// ------------------------------------------------------------------------------------------------

const iso = (d: Date) => d.toISOString();
const h = (at: Date, type: string, extra: Record<string, unknown> = {}): HistoryEntry => ({ at: iso(at), type, ...extra });

export const toState = (i: InvitationRow): InviteState => ({
  status: i.status as Status,
  current_offer: i.current_offer,
  agreed_fee: i.agreed_fee,
  reminder_sent: i.reminder_sent,
  reminder_at: i.reminder_at,
  clarification_asked: i.clarification_asked,
  counter_sent: i.counter_sent,
  opted_out: i.opted_out,
  last_outbound_at: i.last_outbound_at,
});

export const toCtx = (i: InvitationRow): InviteCtx => ({
  invite_id: i.invite_id,
  creator_name: i.creator_name,
  creator_email: i.creator_email,
  campaign_name: i.campaign_name,
  deliverables: i.deliverables,
  post_deadline: i.post_deadline,
  manager_email: i.manager_email,
  standard_fee: i.standard_fee,
  max_fee: i.max_fee,
});

const deadlineOf = (c: CampaignRow) => addMinutes(c.created_at, c.deadline_min);
const timerCfg = (c: CampaignRow) => ({ reminder_after_min: c.reminder_after_min, no_response_after_min: c.no_response_after_min });

async function loadInvitations(db: Db, campaignId: string): Promise<InvitationRow[]> {
  return db.select().from(invitations).where(eq(invitations.campaign_id, campaignId)).orderBy(asc(invitations.row_order));
}

export async function requireCampaign(id: string): Promise<CampaignRow> {
  const db = await getDb();
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!c) throw notFound(`Campaign "${id}" was not found.`, "campaign_not_found");
  return c;
}

/** Serialise every mutation of a campaign (row lock) so replies, timers and the summary can never interleave. */
export async function withCampaignLock<T>(campaignId: string, fn: (tx: Db, q: MailQueue, camp: CampaignRow) => Promise<T>): Promise<T> {
  const db = await getDb();
  const q = new MailQueue();
  const result = await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db;
    const locked = rowsOf(await tx.execute(sql`select id from campaigns where id = ${campaignId} for update`));
    if (locked.length === 0) throw notFound(`Campaign "${campaignId}" was not found.`, "campaign_not_found");
    const [camp] = await tx.select().from(campaigns).where(eq(campaigns.id, campaignId));
    return fn(tx, q, camp);
  });
  await flushQueue(q);
  return result;
}

async function saveInvitation(tx: Db, inv: InvitationRow, patch: Partial<InvitationRow>, history: HistoryEntry[]) {
  await tx
    .update(invitations)
    .set({ ...patch, history })
    .where(and(eq(invitations.campaign_id, inv.campaign_id), eq(invitations.invite_id, inv.invite_id)));
}

export interface SentEmail {
  id: number;
  invite_id: string | null;
  type: string;
  to: string;
  subject: string;
  body: string;
}
const toSent = (r: EmailRow): SentEmail => ({ id: r.id, invite_id: r.invite_id, type: r.type, to: r.to_email, subject: r.subject, body: r.body });

/**
 * Deliver the emails an invitation's decision produced. If the fee guardrail blocks one, the rest of the
 * creator-facing mail is dropped, the invitation is ESCALATED and the manager is told - never sent.
 */
async function deliver(
  tx: Db,
  q: MailQueue,
  camp: CampaignRow,
  inv: InvitationRow,
  specs: EmailSpec[],
  at: Date,
): Promise<{ sent: SentEmail[]; history: HistoryEntry[]; blocked: GuardrailViolation | null; creatorMailSent: boolean }> {
  const ctx = toCtx(inv);
  const sent: SentEmail[] = [];
  const history: HistoryEntry[] = [];
  let blocked: GuardrailViolation | null = null;
  let creatorMailSent = false;
  for (const spec of specs) {
    if (blocked && spec.to === "creator") continue;
    const r = await writeEmail(tx, q, {
      campaignId: camp.id,
      inviteId: inv.invite_id,
      spec,
      toEmail: spec.to === "creator" ? inv.creator_email : inv.manager_email,
      sentAt: at,
      maxFee: spec.to === "creator" ? inv.max_fee : undefined,
    });
    if (!r.ok) {
      blocked = r.blocked;
      history.push(h(at, "guardrail_blocked", { subject: spec.subject, fee: r.blocked.fee, max_fee: r.blocked.maxFee, message: r.blocked.message }));
      continue;
    }
    if (spec.to === "creator") creatorMailSent = true;
    sent.push(toSent(r.row));
    history.push(h(at, "email_sent", { email_type: spec.kind, to: r.row.to_email, subject: spec.subject }));
  }
  if (blocked) {
    const r = await writeEmail(tx, q, {
      campaignId: camp.id,
      inviteId: inv.invite_id,
      spec: templates.escalation(ctx, {
        request: "Fee guardrail triggered",
        verbatim: "(no creator message - an outbound email was blocked by the system)",
        feeMentioned: null,
        note: `An outbound email to the creator was BLOCKED because it stated a fee (${blocked.fee}) above the approved maximum (${blocked.maxFee}). Nothing was sent to the creator.`,
      }),
      toEmail: inv.manager_email,
      sentAt: at,
    });
    if (r.ok) sent.push(toSent(r.row));
  }
  return { sent, history, blocked, creatorMailSent };
}

// ------------------------------------------------------------------------------------------------
// summary: ONE email per distinct manager, once, the moment every invitation is final
// ------------------------------------------------------------------------------------------------

export function summaryLine(i: Pick<InvitationRow, "invite_id" | "status" | "agreed_fee">): string {
  const fee = i.status === "CONFIRMED" && i.agreed_fee !== null ? String(Math.trunc(i.agreed_fee)) : "-";
  return `${i.invite_id} | ${i.status} | ${fee}`;
}

async function maybeSendSummary(tx: Db, q: MailQueue, camp: CampaignRow, now: Date): Promise<SentEmail[]> {
  if (camp.status !== "active" || camp.summary_sent_at) return [];
  const invs = await loadInvitations(tx, camp.id);
  if (invs.length === 0 || invs.some((i) => !isFinal(i.status))) return [];
  // atomic claim: only one caller can ever flip summary_sent_at from NULL
  const claimed = await tx
    .update(campaigns)
    .set({ summary_sent_at: now })
    .where(and(eq(campaigns.id, camp.id), sql`${campaigns.summary_sent_at} is null`))
    .returning({ id: campaigns.id });
  if (claimed.length === 0) return [];

  const groups = new Map<string, { email: string; invs: InvitationRow[] }>();
  for (const i of invs) {
    const key = i.manager_email.trim().toLowerCase();
    if (!groups.has(key)) groups.set(key, { email: i.manager_email, invs: [] });
    groups.get(key)!.invs.push(i);
  }
  const sent: SentEmail[] = [];
  for (const g of groups.values()) {
    for (const i of g.invs) {
      if (i.status === "CONFIRMED" && (i.agreed_fee === null || i.agreed_fee > i.max_fee)) {
        throw new Error(`Refusing to report ${i.invite_id}: agreed fee ${i.agreed_fee} is not within max_fee ${i.max_fee}`);
      }
    }
    const r = await writeEmail(tx, q, {
      campaignId: camp.id,
      inviteId: null,
      spec: { kind: "summary", to: "manager", subject: SUMMARY_SUBJECT, body: g.invs.map(summaryLine).join("\n"), fees: [] },
      toEmail: g.email,
      sentAt: now,
    });
    if (r.ok) sent.push(toSent(r.row));
  }
  return sent;
}

// ------------------------------------------------------------------------------------------------
// timers
// ------------------------------------------------------------------------------------------------

export interface TimerResult {
  reminders: number;
  no_response: number;
  summary_sent: boolean;
  emails_sent: SentEmail[];
}

async function processTimersTx(tx: Db, q: MailQueue, camp: CampaignRow, now: Date): Promise<TimerResult> {
  const result: TimerResult = { reminders: 0, no_response: 0, summary_sent: false, emails_sent: [] };
  if (camp.status !== "active") return result;
  const deadline = deadlineOf(camp);
  const invs = await loadInvitations(tx, camp.id);
  for (const inv of invs) {
    if (isFinal(inv.status) || inv.opted_out) continue;
    const events = dueTimerEvents(toState(inv), now, deadline, timerCfg(camp));
    if (events.length === 0) continue;
    const patch: Partial<InvitationRow> = {};
    let history = [...inv.history];
    for (const e of events) {
      if (e.type === "reminder") {
        const d = await deliver(tx, q, camp, inv, [templates.reminder(toCtx(inv), inv.current_offer)], e.at);
        history = [...history, ...d.history, h(e.at, "reminder_sent")];
        result.emails_sent.push(...d.sent);
        if (d.blocked) {
          patch.status = "ESCALATED";
          patch.agreed_fee = null;
          break;
        }
        patch.reminder_sent = true;
        patch.reminder_at = e.at;
        result.reminders++;
      } else {
        patch.status = "NO_RESPONSE";
        history = [...history, h(e.at, "status_change", { from: inv.status, to: "NO_RESPONSE", reason: e.forced ? "campaign deadline reached" : "no reply after reminder" })];
        result.no_response++;
      }
    }
    await saveInvitation(tx, inv, patch, history);
  }
  const summary = await maybeSendSummary(tx, q, camp, now);
  result.summary_sent = summary.length > 0;
  result.emails_sent.push(...summary);
  return result;
}

/**
 * Apply every timer that is due at `now` (default: the campaign's own clock). Idempotent and safe to call
 * from any request, from /api/cron/tick, and from the test endpoint.
 */
export async function processDueTimers(campaignId: string, now?: Date): Promise<TimerResult> {
  return withCampaignLock(campaignId, (tx, q, camp) => processTimersTx(tx, q, camp, now ?? campaignNow(camp)));
}

/** Cheap unlocked check, so plain GETs only take the lock when there is real work to do. */
function hasWork(camp: CampaignRow, invs: InvitationRow[], now: Date): boolean {
  if (camp.status !== "active") return false;
  if (!camp.summary_sent_at && invs.length > 0 && invs.every((i) => isFinal(i.status))) return true;
  const deadline = deadlineOf(camp);
  return invs.some((i) => dueTimerEvents(toState(i), now, deadline, timerCfg(camp)).length > 0);
}

/** Called at the start of every API request that touches a campaign. */
export async function touchCampaign(campaignId: string): Promise<CampaignRow> {
  const db = await getDb();
  const camp = await requireCampaign(campaignId);
  const invs = await loadInvitations(db, campaignId);
  if (hasWork(camp, invs, campaignNow(camp))) await processDueTimers(campaignId);
  return requireCampaign(campaignId);
}

/** Cron entry point: process every active campaign that is not finished. */
export async function tickAll(): Promise<{ campaigns_checked: number; reminders: number; no_response: number; summaries_sent: number }> {
  const db = await getDb();
  const open = await db.select({ id: campaigns.id }).from(campaigns).where(and(eq(campaigns.status, "active"), sql`${campaigns.summary_sent_at} is null`));
  const out = { campaigns_checked: open.length, reminders: 0, no_response: 0, summaries_sent: 0 };
  for (const { id } of open) {
    try {
      const r = await processDueTimers(id);
      out.reminders += r.reminders;
      out.no_response += r.no_response;
      out.summaries_sent += r.summary_sent ? 1 : 0;
    } catch (e) {
      console.error(`[tick] campaign ${id} failed: ${(e as Error).message}`);
    }
  }
  return out;
}

// ------------------------------------------------------------------------------------------------
// create / reject
// ------------------------------------------------------------------------------------------------

export async function createCampaign(roster: RosterResult, filename: string | null) {
  const db = await getDb();
  const id = randomUUID();
  const created = new Date();
  const q = new MailQueue();
  const creatorByKey = new Map(roster.creators.map((c) => [c.creator_id.toLowerCase(), c]));

  const out = await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db;
    const [camp] = await tx
      .insert(campaigns)
      .values({
        id,
        status: "active",
        filename,
        created_at: created,
        clock_offset_min: 0,
        reminder_after_min: config.reminderAfterMin(),
        no_response_after_min: config.noResponseAfterReminderMin(),
        deadline_min: config.campaignDeadlineMin(),
      })
      .returning();
    if (roster.creators.length) {
      await tx.insert(creatorsTable).values(
        roster.creators.map((c) => ({
          campaign_id: id,
          creator_id: c.creator_id,
          name: c.name,
          email: c.email,
          niche: c.niche || null,
          standard_fee: c.standard_fee,
          max_fee: c.max_fee,
        })),
      );
    }
    const rows: InvitationRow[] = [];
    let order = 0;
    for (const inv of roster.invitations) {
      const c = creatorByKey.get(inv.creator_id.toLowerCase())!;
      const [row] = await tx
        .insert(invitations)
        .values({
          campaign_id: id,
          invite_id: inv.invite_id,
          row_order: order++,
          creator_id: c.creator_id,
          creator_name: c.name || c.email.split("@")[0],
          creator_email: c.email,
          campaign_name: inv.campaign,
          deliverables: inv.deliverables,
          post_deadline: inv.post_deadline,
          manager_email: inv.manager_email,
          standard_fee: c.standard_fee!,
          max_fee: c.max_fee!,
          status: "INVITED",
          current_offer: c.standard_fee!,
          last_outbound_at: created,
          history: [h(created, "created", { current_offer: c.standard_fee })],
        })
        .returning();
      rows.push(row);
    }
    for (const row of rows) {
      // the invitation offers EXACTLY the standard fee
      const d = await deliver(tx, q, camp, row, [templates.invitation(toCtx(row), row.standard_fee)], created);
      const patch: Partial<InvitationRow> = d.blocked ? { status: "ESCALATED", agreed_fee: null } : {};
      await saveInvitation(tx, row, patch, [...row.history, ...d.history]);
    }
    // an upload where every invitation is somehow final already still gets its single summary
    await maybeSendSummary(tx, q, camp, created);
    return loadInvitations(tx, id);
  });
  await flushQueue(q);
  return { campaign_id: id, invitations: out.map((i) => ({ invite_id: i.invite_id, status: i.status })) };
}

/** Failed validation: keep a record (so the outbox can be inspected) and tell the manager(s). Nothing goes to creators. */
export async function recordRejectedUpload(roster: RosterResult, filename: string | null) {
  const db = await getDb();
  const id = randomUUID();
  const now = new Date();
  const q = new MailQueue();
  const body =
    `Your Glowleaf creator roster could not be processed, so NO emails were sent to creators.\n\n` +
    `Please fix the ${roster.errors.length} problem${roster.errors.length === 1 ? "" : "s"} below and upload the file again:\n\n` +
    roster.errors
      .map((e, n) => `${n + 1}. ${e.sheet}${e.row ? `, row ${e.row}` : ""}: ${e.message}`)
      .join("\n");
  const sent = await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db;
    await tx.insert(campaigns).values({
      id,
      status: "rejected",
      filename,
      created_at: now,
      reminder_after_min: config.reminderAfterMin(),
      no_response_after_min: config.noResponseAfterReminderMin(),
      deadline_min: config.campaignDeadlineMin(),
    });
    const out: SentEmail[] = [];
    for (const to of roster.validManagerEmails) {
      const r = await writeEmail(tx, q, {
        campaignId: id,
        inviteId: null,
        spec: { kind: "validation", to: "manager", subject: VALIDATION_SUBJECT, body, fees: [] },
        toEmail: to,
        sentAt: now,
      });
      if (r.ok) out.push(toSent(r.row));
    }
    return out;
  });
  await flushQueue(q);
  return { campaign_id: id, emails_sent: sent };
}

// ------------------------------------------------------------------------------------------------
// replies
// ------------------------------------------------------------------------------------------------

export interface ReplyInput {
  invite_id: string;
  body: string;
  from?: string;
}

export interface ReplyResult {
  invite_id: string;
  status: Status;
  agreed_fee: number | null;
  action_taken: Action | "guardrail_escalated";
  emails_sent: SentEmail[];
  note?: string;
  classification: Classification | null;
  summary_sent: boolean;
}

export async function applyReply(campaignId: string, input: ReplyInput, realNow: Date = new Date()): Promise<ReplyResult> {
  const db = await getDb();
  const camp0 = await requireCampaign(campaignId);
  if (camp0.status !== "active") throw badRequest("This upload was rejected during validation, so it has no invitations.", "campaign_rejected");
  const wanted = input.invite_id.trim().toLowerCase();
  const [peek] = (await loadInvitations(db, campaignId)).filter((i) => i.invite_id.toLowerCase() === wanted);
  if (!peek) throw notFound(`Invitation "${input.invite_id}" was not found in campaign "${campaignId}".`, "invite_not_found");

  // Interpretation happens OUTSIDE the lock (it may take up to 10s). It decides nothing.
  const cls = isFinal(peek.status)
    ? null
    : await classifyReply({ body: input.body, current_offer: peek.current_offer, campaign: peek.campaign_name, deliverables: peek.deliverables });

  return withCampaignLock(campaignId, async (tx, q, camp) => {
    const now = campaignNow(camp, realNow);
    // timers first: a silence deadline may have passed before this reply arrived
    const timers = await processTimersTx(tx, q, camp, now);
    const [inv] = (await loadInvitations(tx, campaignId)).filter((i) => i.invite_id.toLowerCase() === wanted);
    const state = toState(inv);
    const received = h(now, "reply_received", { from: input.from ?? null, body: input.body, classification: cls });
    // emails_sent = emails about THIS invitation (the manager summary is reported via summary_sent instead)
    const sent: SentEmail[] = [...timers.emails_sent.filter((e) => e.invite_id === inv.invite_id)];

    if (isFinal(inv.status)) {
      await saveInvitation(tx, inv, {}, [...inv.history, received, h(now, "reply_ignored", { reason: `invitation already ${inv.status}` })]);
      return {
        invite_id: inv.invite_id,
        status: inv.status as Status,
        agreed_fee: inv.agreed_fee,
        action_taken: "ignored_final",
        emails_sent: [],
        note: `Invitation is already ${inv.status}; the reply was logged and ignored.`,
        classification: cls,
        summary_sent: timers.summary_sent,
      };
    }

    const finalCls =
      cls ?? (await classifyReply({ body: input.body, current_offer: inv.current_offer, campaign: inv.campaign_name, deliverables: inv.deliverables }));
    const decision = decideReply(state, toCtx(inv), finalCls, input.body);
    let history = [...inv.history, received];
    const d = await deliver(tx, q, camp, inv, decision.emails, now);
    history = [...history, ...d.history];
    sent.push(...d.sent);

    let patch: Partial<InvitationRow> = { ...decision.patch };
    let action: ReplyResult["action_taken"] = decision.action;
    if (d.blocked) {
      patch = { status: "ESCALATED", agreed_fee: null, opted_out: inv.opted_out };
      action = "guardrail_escalated";
    }
    if (d.creatorMailSent) patch.last_outbound_at = now;
    const newStatus = (patch.status ?? inv.status) as Status;
    if (newStatus !== inv.status) {
      history = [...history, h(now, "status_change", { from: inv.status, to: newStatus, reason: decision.reason, action })];
    }
    await saveInvitation(tx, inv, patch, history);

    const summary = await maybeSendSummary(tx, q, camp, now);
    return {
      invite_id: inv.invite_id,
      status: newStatus,
      agreed_fee: patch.agreed_fee !== undefined ? patch.agreed_fee : inv.agreed_fee,
      action_taken: action,
      emails_sent: sent,
      classification: finalCls,
      summary_sent: summary.length > 0 || timers.summary_sent,
    };
  });
}

/** Find the campaign for an inbound-email style reply that only carries an [INV-XXX] subject. */
export async function findCampaignForInvite(inviteId: string): Promise<string | null> {
  const db = await getDb();
  const rows = await db
    .select({ campaign_id: invitations.campaign_id, status: invitations.status, created_at: campaigns.created_at })
    .from(invitations)
    .innerJoin(campaigns, eq(campaigns.id, invitations.campaign_id))
    .where(and(sql`lower(${invitations.invite_id}) = ${inviteId.trim().toLowerCase()}`, eq(campaigns.status, "active")))
    .orderBy(desc(campaigns.created_at));
  if (rows.length === 0) return null;
  return (rows.find((r) => !isFinal(r.status)) ?? rows[0]).campaign_id;
}

// ------------------------------------------------------------------------------------------------
// time travel (TEST_MODE)
// ------------------------------------------------------------------------------------------------

export async function advanceTime(campaignId: string, minutes: number) {
  return withCampaignLock(campaignId, async (tx, q, camp) => {
    if (camp.status !== "active") throw badRequest("This upload was rejected during validation, so it has no clock to advance.", "campaign_rejected");
    const offset = camp.clock_offset_min + Math.ceil(minutes);
    await tx.update(campaigns).set({ clock_offset_min: offset }).where(eq(campaigns.id, camp.id));
    const next = { ...camp, clock_offset_min: offset };
    const now = campaignNow(next);
    const t = await processTimersTx(tx, q, next, now);
    const invs = await loadInvitations(tx, camp.id);
    return {
      advanced_minutes: Math.ceil(minutes),
      clock_offset_min: offset,
      now: iso(now),
      reminders_sent: t.reminders,
      moved_to_no_response: t.no_response,
      summary_sent: t.summary_sent || Boolean(camp.summary_sent_at),
      invitations: invs.map((i) => ({ invite_id: i.invite_id, status: i.status })),
      emails_sent: t.emails_sent,
    };
  });
}

// ------------------------------------------------------------------------------------------------
// read models
// ------------------------------------------------------------------------------------------------

export async function getCampaignView(campaignId: string) {
  const camp = await touchCampaign(campaignId);
  const db = await getDb();
  const invs = await loadInvitations(db, campaignId);
  const now = campaignNow(camp);
  return {
    campaign_id: camp.id,
    status: camp.status,
    created_at: iso(camp.created_at),
    now: iso(now),
    deadline_at: iso(deadlineOf(camp)),
    clock_offset_min: camp.clock_offset_min,
    test_mode: config.testMode(),
    complete: invs.length > 0 && invs.every((i) => isFinal(i.status)),
    summary_sent: Boolean(camp.summary_sent_at),
    invitations: invs.map((i) => ({
      invite_id: i.invite_id,
      creator_id: i.creator_id,
      creator_name: i.creator_name,
      creator_email: i.creator_email,
      campaign: i.campaign_name,
      deliverables: i.deliverables,
      post_deadline: i.post_deadline,
      manager_email: i.manager_email,
      standard_fee: i.standard_fee,
      max_fee: i.max_fee,
      status: i.status,
      current_offer: i.current_offer,
      agreed_fee: i.agreed_fee,
      reminder_sent: i.reminder_sent,
      clarification_asked: i.clarification_asked,
      counter_sent: i.counter_sent,
      opted_out: i.opted_out,
      last_outbound_at: iso(i.last_outbound_at),
      history: i.history,
    })),
  };
}

export async function getEmails(campaignId: string) {
  await touchCampaign(campaignId);
  const db = await getDb();
  const rows = await db.select().from(emails).where(eq(emails.campaign_id, campaignId)).orderBy(asc(emails.id));
  return rows.map((r) => ({
    id: r.id,
    invite_id: r.invite_id,
    type: r.type,
    to: r.to_email,
    subject: r.subject,
    body: r.body,
    sent_at: iso(r.sent_at),
    delivery: r.delivery,
    ...(r.error ? { error: r.error } : {}),
  }));
}

export async function getSummary(campaignId: string) {
  const camp = await touchCampaign(campaignId);
  const db = await getDb();
  const invs = await loadInvitations(db, campaignId);
  const complete = invs.length > 0 && invs.every((i) => isFinal(i.status));
  const lines = complete ? invs.map(summaryLine) : [];
  return { complete, lines, text: lines.join("\n"), sent: Boolean(camp.summary_sent_at), sent_at: camp.summary_sent_at ? iso(camp.summary_sent_at) : null };
}

/** Every email in the system, optionally filtered; handy for inspecting rejected uploads. */
export async function getAllEmails(limit = 200) {
  const db = await getDb();
  const rows = await db.select().from(emails).orderBy(desc(emails.id)).limit(limit);
  return rows.map((r) => ({ id: r.id, campaign_id: r.campaign_id, invite_id: r.invite_id, type: r.type, to: r.to_email, subject: r.subject, sent_at: iso(r.sent_at) }));
}
