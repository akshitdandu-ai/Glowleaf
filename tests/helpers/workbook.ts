import ExcelJS from "exceljs";

export type Row = Record<string, unknown>;
export interface Spec {
  creators?: Row[] | null; // null => omit sheet
  invitations?: Row[] | null;
  creatorSheetName?: string;
  invitationSheetName?: string;
  creatorHeaders?: string[];
  invitationHeaders?: string[];
}

export const C001: Row = { creator_id: "C001", name: "Riya Kapoor", email: "riya.kapoor@example.com", niche: "Skincare", standard_fee: 10000, max_fee: 14000 };
export const INV001: Row = { invite_id: "INV-001", creator_id: "C001", campaign: "Glow Serum Launch", deliverables: "1 Reel and 2 Stories", post_deadline: "2026-12-15", manager_email: "manager@example.com" };

const CH = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"];
const IH = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"];

export async function buildXlsx(spec: Spec = {}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const creators = spec.creators === undefined ? [C001] : spec.creators;
  const invitations = spec.invitations === undefined ? [INV001] : spec.invitations;
  if (creators !== null) {
    const ws = wb.addWorksheet(spec.creatorSheetName ?? "Creators");
    const headers = spec.creatorHeaders ?? CH;
    ws.addRow(headers);
    for (const r of creators) ws.addRow(headers.map((h) => r[h.trim().toLowerCase()] ?? r[h] ?? null));
  }
  if (invitations !== null) {
    const ws = wb.addWorksheet(spec.invitationSheetName ?? "Invitations");
    const headers = spec.invitationHeaders ?? IH;
    ws.addRow(headers);
    for (const r of invitations) ws.addRow(headers.map((h) => r[h.trim().toLowerCase()] ?? r[h] ?? null));
  }
  if (creators === null && invitations === null) wb.addWorksheet("Sheet1");
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function xlsxFile(buf: Buffer, name = "roster.xlsx"): File {
  return new File([new Uint8Array(buf)], name, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
