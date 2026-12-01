import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { parseRoster } from "@/lib/roster/parse";
import { buildXlsx, C001, INV001 } from "./helpers/workbook";

const codes = (r: Awaited<ReturnType<typeof parseRoster>>) => r.errors.map((e) => e.code);
const TODAY = new Date("2026-12-01T00:00:00Z");

describe("roster parser + validator", () => {
  it("accepts the template and normalises values", async () => {
    const r = await parseRoster(await buildXlsx(), { today: TODAY });
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.creators[0]).toMatchObject({ creator_id: "C001", standard_fee: 10000, max_fee: 14000 });
    expect(r.invitations[0]).toMatchObject({ invite_id: "INV-001", post_deadline: "2026-12-15", manager_email: "manager@example.com" });
  });

  it("accepts the real template file", async () => {
    const fs = await import("node:fs");
    const buf = fs.readFileSync(new URL("../public/Glowleaf_Input_Template.xlsx", import.meta.url));
    const r = await parseRoster(buf, { today: TODAY });
    expect(r.errors).toEqual([]);
    expect(r.invitations).toHaveLength(1);
  });

  it("matches sheets/headers case-insensitively, trims, ignores extra columns, skips empty rows", async () => {
    const r = await parseRoster(
      await buildXlsx({
        creatorSheetName: " creators ",
        invitationSheetName: "INVITATIONS",
        creatorHeaders: [" Creator_ID", "NAME", "Email ", "niche", "Standard_Fee", "MAX_FEE", "extra"],
        invitationHeaders: ["INVITE_ID", "Creator_Id", "Campaign", "Deliverables", "Post_Deadline", "Manager_Email", "notes"],
        creators: [C001, {}],
        invitations: [INV001, {}],
      }),
      { today: TODAY },
    );
    expect(r.errors).toEqual([]);
    expect(r.creators).toHaveLength(1);
    expect(r.invitations).toHaveLength(1);
  });

  it('normalises fees like "10,000" and "₹12,000" and dates (string, Date cell, dd/mm/yyyy)', async () => {
    const wb = new ExcelJS.Workbook();
    const c = wb.addWorksheet("Creators");
    c.addRow(["creator_id", "name", "email", "niche", "standard_fee", "max_fee"]);
    c.addRow(["C001", "A", "a@example.com", "x", "10,000", "₹14,000"]);
    const i = wb.addWorksheet("Invitations");
    i.addRow(["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"]);
    i.addRow(["INV-001", "C001", "X", "1 Reel", new Date(Date.UTC(2026, 11, 20)), "m@example.com"]);
    i.addRow(["INV-002", "C001", "X", "1 Reel", "20/12/2026", "m@example.com"]);
    i.addRow(["INV-003", "C001", "X", "1 Reel", "20 Dec 2026", "m@example.com"]);
    const r = await parseRoster(Buffer.from(await wb.xlsx.writeBuffer()), { today: TODAY });
    expect(r.errors).toEqual([]);
    expect(r.creators[0]).toMatchObject({ standard_fee: 10000, max_fee: 14000 });
    expect(r.invitations.map((x) => x.post_deadline)).toEqual(["2026-12-20", "2026-12-20", "2026-12-20"]);
  });

  it("warns (does not block) on past or unparseable deadlines", async () => {
    const r = await parseRoster(
      await buildXlsx({ invitations: [{ ...INV001, post_deadline: "2020-01-01" }, { ...INV001, invite_id: "INV-002", post_deadline: "soon-ish" }] }),
      { today: TODAY },
    );
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.code).sort()).toEqual(["deadline_in_past", "deadline_unparseable"]);
  });

  it("brief error 1: missing sheet", async () => {
    expect(codes(await parseRoster(await buildXlsx({ creators: null })))).toContain("missing_sheet");
    expect(codes(await parseRoster(await buildXlsx({ invitations: null })))).toContain("missing_sheet");
  });

  it("brief error 2: invitation for unknown creator", async () => {
    const r = await parseRoster(await buildXlsx({ invitations: [{ ...INV001, creator_id: "C999" }] }));
    expect(r.errors[0]).toMatchObject({ sheet: "Invitations", row: 2, code: "unknown_creator" });
  });

  it("brief error 3: creator with blank email", async () => {
    const r = await parseRoster(await buildXlsx({ creators: [{ ...C001, email: "" }] }));
    expect(r.errors[0]).toMatchObject({ sheet: "Creators", row: 2, code: "missing_email" });
  });

  it("brief error 4: invitation with blank manager_email", async () => {
    const r = await parseRoster(await buildXlsx({ invitations: [{ ...INV001, manager_email: null }] }));
    expect(r.errors[0]).toMatchObject({ sheet: "Invitations", row: 2, code: "missing_manager_email" });
  });

  it("missing columns, duplicates, max<standard, bad fees, malformed emails, blank ids", async () => {
    expect(codes(await parseRoster(await buildXlsx({ creatorHeaders: ["creator_id", "name", "email", "niche", "standard_fee"] })))).toContain("missing_columns");
    expect(codes(await parseRoster(await buildXlsx({ invitationHeaders: ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline"] })))).toContain("missing_columns");
    expect(codes(await parseRoster(await buildXlsx({ invitations: [INV001, INV001] })))).toContain("duplicate_invite_id");
    expect(codes(await parseRoster(await buildXlsx({ creators: [C001, C001] })))).toContain("duplicate_creator_id");
    expect(codes(await parseRoster(await buildXlsx({ creators: [{ ...C001, max_fee: 9000 }] })))).toContain("max_below_standard");
    expect(codes(await parseRoster(await buildXlsx({ creators: [{ ...C001, standard_fee: "abc" }] })))).toContain("invalid_fee");
    expect(codes(await parseRoster(await buildXlsx({ creators: [{ ...C001, standard_fee: 0 }] })))).toContain("invalid_fee");
    expect(codes(await parseRoster(await buildXlsx({ creators: [{ ...C001, max_fee: null }] })))).toContain("missing_fee");
    expect(codes(await parseRoster(await buildXlsx({ creators: [{ ...C001, email: "not-an-email" }] })))).toContain("malformed_email");
    expect(codes(await parseRoster(await buildXlsx({ invitations: [{ ...INV001, manager_email: "nope" }] })))).toContain("malformed_email");
    expect(codes(await parseRoster(await buildXlsx({ invitations: [{ ...INV001, invite_id: "" }] })))).toContain("blank_invite_id");
    expect(codes(await parseRoster(await buildXlsx({ invitations: [{ ...INV001, creator_id: "" }] })))).toContain("blank_creator_id");
    expect(codes(await parseRoster(await buildXlsx({ invitations: [] })))).toContain("no_invitations");
  });

  it("fee problems on creators who are NOT invited are not blocking", async () => {
    const r = await parseRoster(await buildXlsx({ creators: [C001, { ...C001, creator_id: "C002", email: "b@example.com", standard_fee: null, max_fee: null }] }));
    expect(r.errors).toEqual([]);
  });

  it("returns ALL errors at once", async () => {
    const r = await parseRoster(
      await buildXlsx({
        creators: [{ ...C001, email: "" }, { ...C001, creator_id: "C002", email: "bad", max_fee: 1 }],
        invitations: [{ ...INV001, creator_id: "C404", manager_email: "" }, { ...INV001, invite_id: "INV-002", creator_id: "C002" }],
      }),
    );
    expect(r.errors.length).toBeGreaterThanOrEqual(5);
    for (const e of r.errors) expect(e.message.length).toBeGreaterThan(5);
  });

  it("not xlsx / empty / corrupt -> clear errors, never throws", async () => {
    expect(codes(await parseRoster(Buffer.alloc(0)))).toEqual(["empty_file"]);
    expect(codes(await parseRoster(Buffer.from("a,b,c\n1,2,3")))).toEqual(["not_xlsx"]);
    expect(codes(await parseRoster(Buffer.concat([Buffer.from("PK"), Buffer.from("garbage-not-a-zip")])))).toEqual(["not_xlsx"]);
  });

  it("exposes valid manager emails even when the file has errors", async () => {
    const r = await parseRoster(await buildXlsx({ creators: [{ ...C001, email: "" }] }));
    expect(r.validManagerEmails).toEqual(["manager@example.com"]);
  });
});
