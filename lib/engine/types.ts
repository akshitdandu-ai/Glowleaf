export const NON_FINAL = ["INVITED", "AWAITING_CLARIFICATION", "COUNTERED"] as const;
export const FINAL = ["CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"] as const;
export type Status = (typeof NON_FINAL)[number] | (typeof FINAL)[number];

export const isFinal = (s: string): boolean => (FINAL as readonly string[]).includes(s);

export type EmailKind =
  | "invitation"
  | "reminder"
  | "clarification"
  | "counter"
  | "confirmation"
  | "decline_close"
  | "polite_no"
  | "holding"
  | "escalation"
  | "summary"
  | "validation";

/** What an invitation needs in order to decide / render. */
export interface InviteCtx {
  invite_id: string;
  creator_name: string;
  creator_email: string;
  campaign_name: string;
  deliverables: string;
  post_deadline: string;
  manager_email: string;
  standard_fee: number;
  max_fee: number;
}

export interface InviteState {
  status: Status;
  current_offer: number;
  agreed_fee: number | null;
  reminder_sent: boolean;
  reminder_at: Date | null;
  clarification_asked: boolean;
  counter_sent: boolean;
  opted_out: boolean;
  last_outbound_at: Date;
}

/** An email produced by deterministic code, before delivery. */
export interface EmailSpec {
  kind: EmailKind;
  to: "creator" | "manager";
  subject: string;
  body: string;
  /** Every fee this email states to the creator. The guardrail checks each against max_fee. */
  fees: number[];
}
