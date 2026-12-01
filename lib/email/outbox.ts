import { eq } from "drizzle-orm";
import { getDb, type Db } from "../db";
import { emails, type EmailRow } from "../db/schema";
import { assertFeeWithinMax, GuardrailViolation } from "../engine/guardrail";
import type { EmailSpec } from "../engine/types";
import { getProvider } from "./provider";

/** Emails written inside a transaction; handed to the provider only after the transaction commits. */
export class MailQueue {
  readonly items: { id: number; to: string; subject: string; body: string }[] = [];
}

export interface WriteArgs {
  campaignId: string;
  inviteId: string | null;
  spec: EmailSpec;
  toEmail: string;
  sentAt: Date;
  /**
   * REQUIRED for creator-facing emails. The fee guardrail runs here, in the single place an email can
   * be written, so no code path can send a creator a number above their max_fee.
   */
  maxFee?: number;
}

export type WriteResult = { ok: true; row: EmailRow } | { ok: false; blocked: GuardrailViolation; row: EmailRow };

export async function writeEmail(db: Db, queue: MailQueue, a: WriteArgs): Promise<WriteResult> {
  const provider = getProvider();
  let violation: GuardrailViolation | null = null;
  if (a.spec.to === "creator") {
    if (a.maxFee === undefined) throw new Error("writeEmail: creator-facing emails require maxFee (fee guardrail)");
    try {
      assertFeeWithinMax(a.spec, a.maxFee);
    } catch (e) {
      if (e instanceof GuardrailViolation) violation = e;
      else throw e;
    }
  }
  const [row] = await db
    .insert(emails)
    .values({
      campaign_id: a.campaignId,
      invite_id: a.inviteId,
      type: a.spec.kind,
      to_email: a.toEmail,
      subject: a.spec.subject,
      body: a.spec.body,
      sent_at: a.sentAt,
      delivery: violation ? "blocked" : provider.name === "resend" ? "queued" : "simulated",
      error: violation ? violation.message : null,
    })
    .returning();
  if (violation) {
    console.error(`[guardrail] ${violation.message} (campaign ${a.campaignId}, invite ${a.inviteId}, subject "${a.spec.subject}")`);
    return { ok: false, blocked: violation, row };
  }
  if (provider.name === "resend") queue.items.push({ id: row.id, to: a.toEmail, subject: a.spec.subject, body: a.spec.body });
  return { ok: true, row };
}

/** Deliver queued emails through the real provider (no-op for simulated). Never throws. */
export async function flushQueue(queue: MailQueue): Promise<void> {
  if (queue.items.length === 0) return;
  const provider = getProvider();
  const db = await getDb();
  for (const item of queue.items) {
    try {
      const { id } = await provider.send({ to: item.to, subject: item.subject, body: item.body });
      await db.update(emails).set({ delivery: provider.name, provider_id: id ?? null }).where(eq(emails.id, item.id));
    } catch (e) {
      console.error(`[email] delivery failed for outbox #${item.id}: ${(e as Error).message}`);
      await db.update(emails).set({ delivery: "failed", error: (e as Error).message.slice(0, 500) }).where(eq(emails.id, item.id)).catch(() => {});
    }
  }
  queue.items.length = 0;
}
