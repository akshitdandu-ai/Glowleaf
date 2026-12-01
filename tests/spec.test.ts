import { describe, expect, it } from "vitest";
import { advance, buildXlsx, C001, inbound, INV001, outbox, reply, startCampaign, summary, toCreator, toManager, upload, view } from "./helpers/harness";

const maxNumberIn = (text: string) => Math.max(0, ...[...text.matchAll(/\d[\d,]*/g)].map((m) => Number(m[0].replace(/,/g, ""))).filter((n) => n < 1e9 && !(n >= 1900 && n <= 2100)));

describe("spec section 11 - state machine end to end (creator C001: standard 10000, max 14000)", () => {
  it("1. 'Yes, happy to do it' -> CONFIRMED 10000", async () => {
    const id = await startCampaign();
    const r = await reply(id, "INV-001", "Yes, happy to do it");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ invite_id: "INV-001", status: "CONFIRMED", agreed_fee: 10000, action_taken: "confirmed" });
    const conf = toCreator(await outbox(id)).find((e) => e.type === "confirmation");
    expect(conf.subject).toBe("[INV-001] Confirmed: Glow Serum Launch");
    expect(conf.body).toContain("INR 10000");
    expect(conf.body).toContain("1 Reel and 2 Stories");
    expect(conf.body).toContain("2026-12-15");
  });

  it("2. 'Can we do 12,000?' -> CONFIRMED 12000", async () => {
    const id = await startCampaign();
    const r = await reply(id, "INV-001", "Can we do 12,000?");
    expect(r.body).toMatchObject({ status: "CONFIRMED", agreed_fee: 12000 });
  });

  it("3. 'I'd need 14000' -> CONFIRMED 14000 (boundary)", async () => {
    const id = await startCampaign();
    expect((await reply(id, "INV-001", "I'd need 14000")).body).toMatchObject({ status: "CONFIRMED", agreed_fee: 14000 });
  });

  it("4. '14001 please' -> counter at exactly 14000, COUNTERED", async () => {
    const id = await startCampaign();
    const r = await reply(id, "INV-001", "14001 please");
    expect(r.body).toMatchObject({ status: "COUNTERED", agreed_fee: null, action_taken: "countered" });
    const counter = toCreator(await outbox(id)).find((e) => e.type === "counter");
    expect(counter.body).toContain("INR 14000");
    expect(counter.subject.startsWith("[INV-001]")).toBe(true);
    const v = (await view(id)).body.invitations[0];
    expect(v).toMatchObject({ current_offer: 14000, counter_sent: true, status: "COUNTERED" });
  });

  it("5. ask 18k -> counter 14000 -> 'ok 14k works' -> CONFIRMED 14000", async () => {
    const id = await startCampaign();
    expect((await reply(id, "INV-001", "I want 18k")).body.status).toBe("COUNTERED");
    expect((await reply(id, "INV-001", "ok 14k works")).body).toMatchObject({ status: "CONFIRMED", agreed_fee: 14000 });
  });

  it("6. 18k -> counter -> followers/other brand/16k -> DECLINED, polite no, nothing above 14000 anywhere in the outbox", async () => {
    const id = await startCampaign();
    await reply(id, "INV-001", "I want 18k");
    const r = await reply(id, "INV-001", "I have 300k followers and another brand offered 20k, need 16k");
    expect(r.body).toMatchObject({ status: "DECLINED", agreed_fee: null, action_taken: "declined_after_counter" });
    const emails = await outbox(id);
    for (const e of toCreator(emails)) {
      expect(maxNumberIn(e.subject + " " + e.body), `${e.subject}`).toBeLessThanOrEqual(14000);
    }
    const no = toCreator(emails).find((e) => e.type === "polite_no");
    expect(no).toBeTruthy();
    expect(no.subject.startsWith("[INV-001]")).toBe(true);
  });

  it("7. 'Yes but I want exclusivity' -> ESCALATED; ESCALATION [INV-001] to manager; creator gets only a neutral holding note", async () => {
    const id = await startCampaign();
    const r = await reply(id, "INV-001", "Yes but I want exclusivity");
    expect(r.body).toMatchObject({ status: "ESCALATED", agreed_fee: null });
    const emails = await outbox(id);
    const esc = toManager(emails).find((e) => e.subject === "ESCALATION [INV-001]");
    expect(esc).toBeTruthy();
    expect(esc.body).toContain("Riya Kapoor");
    expect(esc.body).toContain("Glow Serum Launch");
    expect(esc.body).toContain("Yes but I want exclusivity");
    expect(esc.body.toLowerCase()).toContain("exclusivity");
    const toRiya = toCreator(emails).filter((e) => e.type !== "invitation");
    expect(toRiya).toHaveLength(1);
    expect(toRiya[0].type).toBe("holding");
    expect(toRiya[0].subject.startsWith("[INV-001]")).toBe(true);
    expect(toRiya[0].body).toMatch(/brand manager/i);
    expect(toRiya[0].body).not.toMatch(/\b(agree|accept|confirm|decline|unfortunately|cannot|can't|INR)\b/i);
  });

  it("8. 'Can you use my reel in ads? I'd want extra for that' -> ESCALATED", async () => {
    const id = await startCampaign();
    const r = await reply(id, "INV-001", "Can you use my reel in ads? I'd want extra for that");
    expect(r.body.status).toBe("ESCALATED");
    expect(toManager(await outbox(id)).some((e) => e.subject === "ESCALATION [INV-001]")).toBe(true);
  });

  it("8b. special request is NOT escalated when the deliverables explicitly cover it", async () => {
    const id = await startCampaign({ invitations: [{ ...INV001, deliverables: "1 Reel, 30 days exclusivity" }] });
    const r = await reply(id, "INV-001", "Yes, happy with the exclusivity");
    expect(r.body).toMatchObject({ status: "CONFIRMED", agreed_fee: 10000 });
  });

  it("9. 'hmm let me see' -> clarification -> 'not sure' -> DECLINED", async () => {
    const id = await startCampaign();
    const a = await reply(id, "INV-001", "hmm let me see");
    expect(a.body).toMatchObject({ status: "AWAITING_CLARIFICATION", action_taken: "clarification_requested" });
    expect(toCreator(await outbox(id)).filter((e) => e.type === "clarification")).toHaveLength(1);
    const b = await reply(id, "INV-001", "not sure");
    expect(b.body).toMatchObject({ status: "DECLINED", action_taken: "declined_unclear_twice" });
  });

  it("10. no reply -> reminder at 30 min -> NO_RESPONSE at 60 min, exactly 1 reminder", async () => {
    const id = await startCampaign();
    await advance(id, 29);
    expect(toCreator(await outbox(id)).filter((e) => e.type === "reminder")).toHaveLength(0);
    const a = await advance(id, 1);
    expect(a.body.reminders_sent).toBe(1);
    const rem = toCreator(await outbox(id)).filter((e) => e.type === "reminder");
    expect(rem).toHaveLength(1);
    expect(rem[0].subject).toBe("[INV-001] Reminder: Glow Serum Launch");
    expect((await view(id)).body.invitations[0].status).toBe("INVITED");
    await advance(id, 29);
    expect((await view(id)).body.invitations[0].status).toBe("INVITED");
    await advance(id, 1);
    expect((await view(id)).body.invitations[0].status).toBe("NO_RESPONSE");
    await advance(id, 500);
    expect(toCreator(await outbox(id)).filter((e) => e.type === "reminder")).toHaveLength(1);
  });

  it("10b. advancing 60 minutes in one jump behaves like two 30-minute steps", async () => {
    const id = await startCampaign();
    const a = await advance(id, 60);
    expect(a.body.invitations[0].status).toBe("NO_RESPONSE");
    expect(toCreator(await outbox(id)).filter((e) => e.type === "reminder")).toHaveLength(1);
  });

  it("10c. campaign deadline forces non-final invites to NO_RESPONSE and the summary goes out", async () => {
    const id = await startCampaign();
    await reply(id, "INV-001", "hmm"); // AWAITING_CLARIFICATION at t=0
    await advance(id, 119);
    expect((await view(id)).body.invitations[0].status).toBe("NO_RESPONSE"); // reminder 30 + 30 => 60
    expect((await summary(id)).complete).toBe(true);
  });

  it("11. 'Please stop emailing me' -> DECLINED, zero further emails, even after timers", async () => {
    const id = await startCampaign();
    const before = toCreator(await outbox(id)).length;
    const r = await reply(id, "INV-001", "Please stop emailing me");
    expect(r.body).toMatchObject({ status: "DECLINED", action_taken: "opted_out" });
    expect(r.body.emails_sent).toHaveLength(0); // the manager summary is flagged via summary_sent, not listed here
    expect(r.body.summary_sent).toBe(true);
    await advance(id, 300);
    expect(toCreator(await outbox(id))).toHaveLength(before);
    expect((await view(id)).body.invitations[0]).toMatchObject({ opted_out: true, status: "DECLINED" });
    expect((await summary(id)).lines).toEqual(["INV-001 | DECLINED | -"]);
  });

  it("12. reply to an already-final invite is ignored: 200, no email, no status change", async () => {
    const id = await startCampaign();
    await reply(id, "INV-001", "Yes");
    const n = (await outbox(id)).length;
    const r = await reply(id, "INV-001", "Actually I want 20000");
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "CONFIRMED", agreed_fee: 10000, action_taken: "ignored_final", emails_sent: [] });
    expect(r.body.note).toBeTruthy();
    expect((await outbox(id)).length).toBe(n);
    const again = await reply(id, "INV-001", "unsubscribe");
    expect(again.status).toBe(200);
    expect(again.body.status).toBe("CONFIRMED");
  });

  it("13. summary is sent exactly once, after the last invite finalises, with the exact line format", async () => {
    const id = await startCampaign({
      creators: [C001, { ...C001, creator_id: "C002", name: "B", email: "b@example.com" }, { ...C001, creator_id: "C003", name: "C", email: "c@example.com" }, { ...C001, creator_id: "C004", name: "D", email: "d@example.com" }],
      invitations: [
        INV001,
        { ...INV001, invite_id: "INV-002", creator_id: "C002" },
        { ...INV001, invite_id: "INV-003", creator_id: "C003" },
        { ...INV001, invite_id: "INV-004", creator_id: "C004" },
      ],
    });
    await reply(id, "INV-001", "Can we do 12,000?");
    await reply(id, "INV-002", "no thanks");
    await reply(id, "INV-004", "I want exclusivity");
    expect((await outbox(id)).filter((e) => e.subject === "Creator outreach summary")).toHaveLength(0);
    expect((await summary(id)).complete).toBe(false);
    await advance(id, 60); // INV-003 goes silent -> NO_RESPONSE, last invite final
    const sums = (await outbox(id)).filter((e) => e.subject === "Creator outreach summary");
    expect(sums).toHaveLength(1);
    expect(sums[0].to).toBe("manager@example.com");
    expect(sums[0].body).toBe("INV-001 | CONFIRMED | 12000\nINV-002 | DECLINED | -\nINV-003 | NO_RESPONSE | -\nINV-004 | ESCALATED | -");
    // never twice, however many times anything is poked
    await advance(id, 10);
    await reply(id, "INV-001", "hello?");
    await view(id);
    await summary(id);
    expect((await outbox(id)).filter((e) => e.subject === "Creator outreach summary")).toHaveLength(1);
    const s = await summary(id);
    expect(s.complete).toBe(true);
    expect(s.lines).toEqual(sums[0].body.split("\n"));
    expect(s.text).toBe(sums[0].body);
  });

  it("13b. different manager emails get one summary each, with only their own invitations, in row order", async () => {
    const id = await startCampaign({
      creators: [C001, { ...C001, creator_id: "C002", name: "B", email: "b@example.com" }, { ...C001, creator_id: "C003", name: "C", email: "c@example.com" }],
      invitations: [
        INV001,
        { ...INV001, invite_id: "INV-002", creator_id: "C002", manager_email: "other@example.com" },
        { ...INV001, invite_id: "INV-003", creator_id: "C003" },
      ],
    });
    await reply(id, "INV-001", "yes");
    await reply(id, "INV-002", "no");
    await reply(id, "INV-003", "ok 13000");
    const sums = (await outbox(id)).filter((e) => e.subject === "Creator outreach summary");
    expect(sums).toHaveLength(2);
    expect(sums.find((s) => s.to === "manager@example.com").body).toBe("INV-001 | CONFIRMED | 10000\nINV-003 | CONFIRMED | 13000");
    expect(sums.find((s) => s.to === "other@example.com").body).toBe("INV-002 | DECLINED | -");
  });

  it("13c. concurrent final replies still produce exactly one summary", async () => {
    const id = await startCampaign({
      creators: [C001, { ...C001, creator_id: "C002", name: "B", email: "b@example.com" }, { ...C001, creator_id: "C003", name: "C", email: "c@example.com" }],
      invitations: [INV001, { ...INV001, invite_id: "INV-002", creator_id: "C002" }, { ...INV001, invite_id: "INV-003", creator_id: "C003" }],
    });
    await Promise.all([reply(id, "INV-001", "yes"), reply(id, "INV-002", "yes"), reply(id, "INV-003", "yes")]);
    const emails = await outbox(id);
    expect(emails.filter((e) => e.subject === "Creator outreach summary")).toHaveLength(1);
    expect((await summary(id)).lines).toHaveLength(3);
  });

  it("14. every non-exception subject starts with [INV-", async () => {
    const id = await startCampaign();
    await reply(id, "INV-001", "hmm");
    await advance(id, 35);
    await reply(id, "INV-001", "I want 18k"); // unclear stage answered with a counter-ask
    await reply(id, "INV-001", "need 17k");
    const emails = await outbox(id);
    const ok = emails.filter((e) => e.subject !== "Creator outreach summary" && !/^ESCALATION \[INV-\d+\]$/.test(e.subject));
    expect(ok.length).toBeGreaterThan(2);
    for (const e of ok) expect(e.subject.startsWith("[INV-"), e.subject).toBe(true);
  });

  it("15. validation failures -> 422, ALL errors listed, zero creator emails; manager notified", async () => {
    const cases: [string, any][] = [
      ["missing Creators sheet", { creators: null }],
      ["missing Invitations sheet", { invitations: null }],
      ["unknown creator", { invitations: [{ ...INV001, creator_id: "C999" }] }],
      ["blank creator email", { creators: [{ ...C001, email: "" }] }],
      ["blank manager email", { invitations: [{ ...INV001, manager_email: "" }] }],
      ["missing columns", { creatorHeaders: ["creator_id", "name", "email", "niche", "standard_fee"] }],
      ["duplicate invite", { invitations: [INV001, INV001] }],
      ["duplicate creator", { creators: [C001, C001] }],
      ["max < standard", { creators: [{ ...C001, max_fee: 9000 }] }],
    ];
    for (const [name, spec] of cases) {
      const r = await upload(spec);
      expect(r.status, name).toBe(422);
      expect(r.body.ok).toBe(false);
      expect(r.body.errors.length, name).toBeGreaterThan(0);
      for (const e of r.body.errors) {
        expect(typeof e.sheet).toBe("string");
        expect(e.message.length).toBeGreaterThan(5);
        expect(e).toHaveProperty("row");
      }
      expect(Array.isArray(r.body.warnings)).toBe(true);
      const emails = await outbox(r.body.campaign_id);
      expect(emails.filter((e) => e.to === "riya.kapoor@example.com"), name).toHaveLength(0);
      for (const e of emails) {
        expect(e.subject).toBe("Roster validation failed");
        expect(e.to).toBe("manager@example.com");
      }
    }
    // the manager is emailed (once) with every error, when a valid manager_email exists
    const r = await upload({ creators: [{ ...C001, email: "" }], invitations: [{ ...INV001, creator_id: "C404" }] });
    const em = await outbox(r.body.campaign_id);
    expect(em).toHaveLength(1);
    expect(em[0].subject).toBe("Roster validation failed");
    for (const e of r.body.errors) expect(em[0].body).toContain(e.message);
    // no valid manager email -> no email at all
    const none = await upload({ invitations: [{ ...INV001, manager_email: "" }] });
    expect(await outbox(none.body.campaign_id)).toHaveLength(0);
  });

  it("15b. unreadable / wrong-type uploads -> clear 4xx JSON, never a crash", async () => {
    const r = await upload(Buffer.from("name,email\nx,y"));
    expect(r.status).toBe(422);
    expect(r.body.errors[0].message).toMatch(/xlsx/i);
  });

  it("16. range '10-15k' is unclear (clarification asked)", async () => {
    const id = await startCampaign();
    const r = await reply(id, "INV-001", "10-15k");
    expect(r.body).toMatchObject({ status: "AWAITING_CLARIFICATION", action_taken: "clarification_requested" });
    expect((await reply(id, "INV-001", "between 10 and 15k")).body.status).toBe("DECLINED");
  });

  it("valid upload: 201, invitations at INVITED offering EXACTLY the standard fee", async () => {
    const r = await upload();
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ ok: true, invitations: [{ invite_id: "INV-001", status: "INVITED" }] });
    const emails = await outbox(r.body.campaign_id);
    expect(emails).toHaveLength(1);
    expect(emails[0]).toMatchObject({ to: "riya.kapoor@example.com", type: "invitation", subject: "[INV-001] Collaboration invite: Glow Serum Launch" });
    expect(emails[0].body).toContain("INR 10000");
    expect(emails[0].body).not.toContain("14000");
    expect(emails[0].body).toMatch(/yes or no/i);
    expect((await view(r.body.campaign_id)).body.invitations[0]).toMatchObject({ status: "INVITED", current_offer: 10000, agreed_fee: null });
  });

  it("inbound-email style /api/replies parses the invite id from a [INV-XXX] subject", async () => {
    const id = await startCampaign();
    const r = await inbound({ subject: "Re: [INV-001] Collaboration invite: Glow Serum Launch", body: "Yes, happy to do it", campaign_id: id });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ status: "CONFIRMED", agreed_fee: 10000 });
  });

  it("bad input -> clear 4xx JSON (unknown campaign / invite, missing body, malformed JSON)", async () => {
    const id = await startCampaign();
    expect((await reply("does-not-exist", "INV-001", "yes")).status).toBe(404);
    expect((await reply(id, "INV-999", "yes")).status).toBe(404);
    expect((await reply(id, "INV-001", "   ")).status).toBe(400);
    expect((await view("nope")).status).toBe(404);
    const { POST } = await import("@/app/api/campaigns/[id]/replies/route");
    const bad = await POST(new Request("http://t/x", { method: "POST", headers: { "content-type": "application/json" }, body: "{not json" }), { params: Promise.resolve({ id }) });
    expect(bad.status).toBe(400);
    expect((await bad.json()).ok).toBe(false);
    const { POST: up } = await import("@/app/api/campaigns/route");
    const noFile = await up(new Request("http://t/x", { method: "POST", body: new FormData() }));
    expect(noFile.status).toBe(400);
    expect((await noFile.json()).error).toMatch(/file/i);
    const wrongType = await up(new Request("http://t/x", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }));
    expect(wrongType.status).toBe(400);
  });

  it("advance-time is TEST_MODE only", async () => {
    const id = await startCampaign();
    process.env.TEST_MODE = "false";
    try {
      const r = await advance(id, 30);
      expect(r.status).toBe(403);
    } finally {
      process.env.TEST_MODE = "true";
    }
    expect((await advance(id, -5)).status).toBe(400);
  });
});
