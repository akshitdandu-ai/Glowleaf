export interface RosterIssue {
  sheet: string;
  /** Excel row number (header row = 1). null for whole-file / whole-sheet problems. */
  row: number | null;
  field?: string;
  code: string;
  message: string;
}

export interface ParsedCreator {
  row: number;
  creator_id: string;
  name: string;
  email: string;
  niche: string;
  standard_fee: number | null;
  max_fee: number | null;
}

export interface ParsedInvitation {
  row: number;
  invite_id: string;
  creator_id: string;
  campaign: string;
  deliverables: string;
  /** YYYY-MM-DD when parseable, otherwise the raw text. */
  post_deadline: string;
  manager_email: string;
}

export interface RosterResult {
  ok: boolean;
  errors: RosterIssue[];
  warnings: RosterIssue[];
  creators: ParsedCreator[];
  invitations: ParsedInvitation[];
  /** Syntactically valid manager emails found anywhere in the file (for the failure notice). */
  validManagerEmails: string[];
}
