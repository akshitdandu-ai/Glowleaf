import ExcelJS from "exceljs";
import { parseAmountStrict } from "../money";
import { normaliseDate, todayYmd } from "./dates";
import type { ParsedCreator, ParsedInvitation, RosterIssue, RosterResult } from "./types";

const CREATOR_COLS = ["creator_id", "name", "email", "niche", "standard_fee", "max_fee"] as const;
const INVITE_COLS = ["invite_id", "creator_id", "campaign", "deliverables", "post_deadline", "manager_email"] as const;

const EMAIL_RE = /^[^\s@,;<>()[\]"]+@[^\s@,;<>()[\]"]+\.[^\s@,;<>()[\]"]{2,}$/;
export const isValidEmail = (s: string) => EMAIL_RE.test(s);

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");

type Cell = string | number | Date | null;

function cellValue(v: unknown): Cell {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === "number") return v;
  if (typeof v === "string") return v.trim() === "" ? null : v.trim();
  if (typeof v === "boolean") return String(v);
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    if ("richText" in o && Array.isArray(o.richText)) return cellValue((o.richText as { text: string }[]).map((r) => r.text).join(""));
    if ("result" in o) return cellValue(o.result); // formula
    if ("text" in o) return cellValue(o.text); // hyperlink (e.g. mailto: links)
    if ("error" in o) return null;
  }
  return null;
}

const text = (c: Cell): string => {
  if (c === null) return "";
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  return String(c).trim();
};

interface SheetData {
  headerRow: number;
  columns: Map<string, number>;
  rows: { row: number; cells: Map<string, Cell> }[];
}

function readSheet(ws: ExcelJS.Worksheet): SheetData {
  const all: { row: number; values: Cell[] }[] = [];
  ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const values: Cell[] = [];
    row.eachCell({ includeEmpty: true }, (cell, col) => {
      values[col] = cellValue(cell.value);
    });
    all.push({ row: rowNumber, values });
  });
  const isBlank = (vals: Cell[]) => vals.every((v) => v === null || (typeof v === "string" && v.trim() === ""));
  const nonEmpty = all.filter((r) => !isBlank(r.values));
  const header = nonEmpty[0];
  const columns = new Map<string, number>();
  if (header) header.values.forEach((v, i) => { const k = norm(v); if (k && !columns.has(k)) columns.set(k, i); });
  const rows = nonEmpty.slice(1).map((r) => {
    const cells = new Map<string, Cell>();
    for (const [name, idx] of columns) cells.set(name, r.values[idx] ?? null);
    return { row: r.row, cells };
  });
  return { headerRow: header?.row ?? 1, columns, rows };
}

export interface ParseOptions {
  today?: Date;
}

/** Parse + validate a roster workbook. Always returns ALL errors, never throws on bad input. */
export async function parseRoster(buffer: Buffer | Uint8Array | ArrayBuffer, opts: ParseOptions = {}): Promise<RosterResult> {
  const errors: RosterIssue[] = [];
  const warnings: RosterIssue[] = [];
  const empty = (): RosterResult => ({ ok: false, errors, warnings, creators: [], invitations: [], validManagerEmails: [] });
  const err = (sheet: string, row: number | null, code: string, message: string, field?: string) =>
    errors.push({ sheet, row, code, message, field });
  const warn = (sheet: string, row: number | null, code: string, message: string, field?: string) =>
    warnings.push({ sheet, row, code, message, field });

  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer as ArrayBuffer);
  if (buf.length === 0) {
    err("(file)", null, "empty_file", "The uploaded file is empty.");
    return empty();
  }
  // .xlsx is a zip archive: it must start with "PK"
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) {
    err("(file)", null, "not_xlsx", "The file is not a readable .xlsx workbook. Please upload the Glowleaf roster template as an Excel .xlsx file.");
    return empty();
  }
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);
  } catch {
    err("(file)", null, "not_xlsx", "The file is not a readable .xlsx workbook (it looks corrupted). Please re-save it from Excel and upload again.");
    return empty();
  }
  if (wb.worksheets.length === 0) {
    err("(file)", null, "empty_file", "The workbook has no sheets.");
    return empty();
  }

  const findSheet = (name: string) => wb.worksheets.find((w) => norm(w.name) === name);
  const creatorsWs = findSheet("creators");
  const invitesWs = findSheet("invitations");
  if (!creatorsWs) err("Creators", null, "missing_sheet", 'The workbook has no sheet named "Creators".');
  if (!invitesWs) err("Invitations", null, "missing_sheet", 'The workbook has no sheet named "Invitations".');

  const creators: ParsedCreator[] = [];
  const invitations: ParsedInvitation[] = [];
  const validManagers = new Set<string>();

  let cSheet: SheetData | null = null;
  let iSheet: SheetData | null = null;
  if (creatorsWs) {
    cSheet = readSheet(creatorsWs);
    const missing = CREATOR_COLS.filter((c) => !cSheet!.columns.has(c));
    if (missing.length) {
      err("Creators", cSheet.headerRow, "missing_columns", `The Creators sheet is missing required column(s): ${missing.join(", ")}.`);
      cSheet = null;
    }
  }
  if (invitesWs) {
    iSheet = readSheet(invitesWs);
    const missing = INVITE_COLS.filter((c) => !iSheet!.columns.has(c));
    if (missing.length) {
      err("Invitations", iSheet.headerRow, "missing_columns", `The Invitations sheet is missing required column(s): ${missing.join(", ")}.`);
      iSheet = null;
    }
  }

  // ---- Creators sheet --------------------------------------------------------------------
  const creatorById = new Map<string, ParsedCreator>();
  if (cSheet) {
    const seen = new Map<string, number>();
    for (const { row, cells } of cSheet.rows) {
      const c: ParsedCreator = {
        row,
        creator_id: text(cells.get("creator_id") ?? null),
        name: text(cells.get("name") ?? null),
        email: text(cells.get("email") ?? null).replace(/^mailto:/i, ""),
        niche: text(cells.get("niche") ?? null),
        standard_fee: null,
        max_fee: null,
      };
      const stdRaw = cells.get("standard_fee") ?? null;
      const maxRaw = cells.get("max_fee") ?? null;
      c.standard_fee = stdRaw === null ? null : parseAmountStrict(typeof stdRaw === "string" || typeof stdRaw === "number" ? stdRaw : text(stdRaw));
      c.max_fee = maxRaw === null ? null : parseAmountStrict(typeof maxRaw === "string" || typeof maxRaw === "number" ? maxRaw : text(maxRaw));
      (c as ParsedCreator & { _stdRaw?: Cell; _maxRaw?: Cell })._stdRaw = stdRaw;
      (c as ParsedCreator & { _stdRaw?: Cell; _maxRaw?: Cell })._maxRaw = maxRaw;
      creators.push(c);

      if (!c.creator_id) {
        err("Creators", row, "blank_creator_id", "This creator row has no creator_id.", "creator_id");
      } else {
        const key = c.creator_id.toLowerCase();
        if (seen.has(key)) {
          err("Creators", row, "duplicate_creator_id", `creator_id "${c.creator_id}" is duplicated (first used on row ${seen.get(key)}).`, "creator_id");
        } else {
          seen.set(key, row);
          creatorById.set(key, c);
        }
      }
      if (!c.email) {
        err("Creators", row, "missing_email", `Creator ${c.creator_id || "(no id)"}${c.name ? ` (${c.name})` : ""} has no email address.`, "email");
      } else if (!isValidEmail(c.email)) {
        err("Creators", row, "malformed_email", `Creator ${c.creator_id || "(no id)"} has a malformed email address: "${c.email}".`, "email");
      }
    }
  }

  // ---- Invitations sheet -----------------------------------------------------------------
  if (iSheet) {
    if (iSheet.rows.length === 0) err("Invitations", iSheet.headerRow, "no_invitations", "The Invitations sheet has no invitation rows.");
    const seen = new Map<string, number>();
    const today = todayYmd(opts.today);
    const invitedCreators = new Map<string, number>(); // creator key -> first invitation row
    for (const { row, cells } of iSheet.rows) {
      const deadlineRaw = cells.get("post_deadline") ?? null;
      const inv: ParsedInvitation = {
        row,
        invite_id: text(cells.get("invite_id") ?? null),
        creator_id: text(cells.get("creator_id") ?? null),
        campaign: text(cells.get("campaign") ?? null),
        deliverables: text(cells.get("deliverables") ?? null),
        post_deadline: "",
        manager_email: text(cells.get("manager_email") ?? null).replace(/^mailto:/i, ""),
      };
      invitations.push(inv);

      if (!inv.invite_id) {
        err("Invitations", row, "blank_invite_id", "This invitation row has no invite_id.", "invite_id");
      } else {
        const key = inv.invite_id.toLowerCase();
        if (seen.has(key)) err("Invitations", row, "duplicate_invite_id", `invite_id "${inv.invite_id}" is duplicated (first used on row ${seen.get(key)}).`, "invite_id");
        else seen.set(key, row);
      }
      if (!inv.creator_id) {
        err("Invitations", row, "blank_creator_id", `Invitation ${inv.invite_id || "(no id)"} has no creator_id.`, "creator_id");
      } else if (cSheet) {
        // Only meaningful when the Creators sheet itself could be read
        const key = inv.creator_id.toLowerCase();
        if (!creatorById.has(key)) {
          err("Invitations", row, "unknown_creator", `Invitation ${inv.invite_id || "(no id)"} refers to creator_id "${inv.creator_id}", which is not on the Creators sheet.`, "creator_id");
        } else if (!invitedCreators.has(key)) invitedCreators.set(key, row);
      }
      if (!inv.manager_email) {
        err("Invitations", row, "missing_manager_email", `Invitation ${inv.invite_id || "(no id)"} has no manager_email.`, "manager_email");
      } else if (!isValidEmail(inv.manager_email)) {
        err("Invitations", row, "malformed_email", `Invitation ${inv.invite_id || "(no id)"} has a malformed manager_email: "${inv.manager_email}".`, "manager_email");
      } else validManagers.add(inv.manager_email);

      if (!inv.campaign) warn("Invitations", row, "blank_campaign", `Invitation ${inv.invite_id || "(no id)"} has no campaign name.`, "campaign");
      if (!inv.deliverables) warn("Invitations", row, "blank_deliverables", `Invitation ${inv.invite_id || "(no id)"} has no deliverables.`, "deliverables");

      // post_deadline: never blocking
      const norm = normaliseDate(deadlineRaw);
      if (norm) {
        inv.post_deadline = norm;
        if (norm < today) warn("Invitations", row, "deadline_in_past", `Invitation ${inv.invite_id || "(no id)"}: post_deadline ${norm} is in the past.`, "post_deadline");
      } else {
        inv.post_deadline = deadlineRaw === null ? "" : text(deadlineRaw);
        warn("Invitations", row, "deadline_unparseable", deadlineRaw === null
          ? `Invitation ${inv.invite_id || "(no id)"} has no post_deadline.`
          : `Invitation ${inv.invite_id || "(no id)"}: post_deadline "${inv.post_deadline}" could not be read as a date.`, "post_deadline");
      }
    }

    // Fees are validated for every creator who is actually invited.
    if (cSheet) {
      for (const [key, firstInviteRow] of invitedCreators) {
        const c = creatorById.get(key)!;
        const raw = c as ParsedCreator & { _stdRaw?: Cell; _maxRaw?: Cell };
        const check = (field: "standard_fee" | "max_fee", rawVal: Cell | undefined, val: number | null) => {
          if (rawVal === null || rawVal === undefined) {
            err("Creators", c.row, "missing_fee", `Creator ${c.creator_id} is invited (Invitations row ${firstInviteRow}) but ${field} is missing.`, field);
          } else if (val === null) {
            err("Creators", c.row, "invalid_fee", `Creator ${c.creator_id}: ${field} "${text(rawVal)}" is not a valid number.`, field);
          } else if (val <= 0) {
            err("Creators", c.row, "invalid_fee", `Creator ${c.creator_id}: ${field} must be greater than 0 (got ${val}).`, field);
          }
        };
        check("standard_fee", raw._stdRaw, c.standard_fee);
        check("max_fee", raw._maxRaw, c.max_fee);
        if (c.standard_fee !== null && c.max_fee !== null && c.standard_fee > 0 && c.max_fee > 0 && c.max_fee < c.standard_fee) {
          err("Creators", c.row, "max_below_standard", `Creator ${c.creator_id}: max_fee (${c.max_fee}) is lower than standard_fee (${c.standard_fee}).`, "max_fee");
        }
      }
    }
  }

  for (const c of creators) {
    delete (c as { _stdRaw?: Cell })._stdRaw;
    delete (c as { _maxRaw?: Cell })._maxRaw;
  }
  return { ok: errors.length === 0, errors, warnings, creators, invitations, validManagerEmails: [...validManagers] };
}
