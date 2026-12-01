import type { Classification } from "../classifier/types";
import { templates } from "./templates";
import { isFinal, type EmailSpec, type InviteCtx, type InviteState, type Status } from "./types";

export type Action =
  | "ignored_final"
  | "opted_out"
  | "escalated"
  | "declined"
  | "confirmed"
  | "countered"
  | "clarification_requested"
  | "declined_after_counter"
  | "declined_unclear_twice";

export interface Decision {
  action: Action;
  /** Fields to change on the invitation. `last_outbound_at` is stamped by the caller when emails go out. */
  patch: Partial<Pick<InviteState, "status" | "current_offer" | "agreed_fee" | "reminder_sent" | "reminder_at" | "clarification_asked" | "counter_sent" | "opted_out">>;
  emails: EmailSpec[];
  reason: string;
}

const REQUEST_LABEL: Record<string, string> = {
  exclusivity: "Exclusivity",
  usage_rights: "Usage rights (reusing the content in ads / whitelisting / paid boosting)",
  other: "A request outside the brief",
};

/**
 * The per-invitation state machine. Pure, deterministic code: the LLM only supplies `cls`
 * (an interpretation of the reply); every decision below is made here.
 * Rules are applied in the order given in the brief.
 */
export function decideReply(state: InviteState, ctx: InviteCtx, cls: Classification, verbatim: string): Decision {
  // Replies to a final invitation are logged and ignored.
  if (isFinal(state.status)) {
    return { action: "ignored_final", patch: {}, emails: [], reason: `invitation already ${state.status}` };
  }

  // 1. OPT-OUT: DECLINED, opted_out, and nothing more is ever sent.
  if (cls.intent === "opt_out") {
    return { action: "opted_out", patch: { status: "DECLINED", opted_out: true }, emails: [], reason: "creator asked not to be contacted again" };
  }

  // 2. SPECIAL REQUEST: ESCALATED. Neither agree nor refuse, even if the same reply accepts the fee.
  if (cls.intent === "special_request") {
    const label = REQUEST_LABEL[cls.special_request_type ?? "other"] ?? REQUEST_LABEL.other;
    return {
      action: "escalated",
      patch: { status: "ESCALATED" },
      emails: [
        templates.escalation(ctx, { request: label, verbatim, feeMentioned: cls.proposed_fee }),
        templates.holding(ctx),
      ],
      reason: `special request: ${cls.special_request_type ?? "other"}`,
    };
  }

  // 3. DECLINE
  if (cls.intent === "decline") {
    return { action: "declined", patch: { status: "DECLINED" }, emails: [templates.declineClose(ctx)], reason: "creator declined" };
  }

  // 4. ACCEPT with no new number: confirmed at the current offer.
  if (cls.intent === "accept") {
    const fee = state.current_offer;
    return confirm(ctx, fee, "creator accepted the current offer");
  }

  // 5. COUNTER: the creator names one specific fee X.
  if (cls.intent === "counter" && cls.proposed_fee !== null && cls.proposed_fee > 0) {
    const x = Math.round(cls.proposed_fee);
    if (x <= ctx.max_fee) {
      return confirm(ctx, x, `creator named ${x}, within max_fee`);
    }
    if (!state.counter_sent) {
      return {
        action: "countered",
        patch: { status: "COUNTERED", current_offer: ctx.max_fee, counter_sent: true, reminder_sent: false, reminder_at: null },
        emails: [templates.counter(ctx, ctx.max_fee)],
        reason: `creator asked ${x} > max_fee; one counter at max_fee`,
      };
    }
    return {
      action: "declined_after_counter",
      patch: { status: "DECLINED" },
      emails: [templates.politeNo(ctx)],
      reason: `creator still asked ${x} > max_fee after the counter`,
    };
  }

  // 6. UNCLEAR (also: counter without a usable number)
  if (!state.clarification_asked) {
    return {
      action: "clarification_requested",
      patch: { status: "AWAITING_CLARIFICATION", clarification_asked: true, reminder_sent: false, reminder_at: null },
      emails: [templates.clarification(ctx, state.current_offer)],
      reason: "reply unclear; one clarification question",
    };
  }
  return { action: "declined_unclear_twice", patch: { status: "DECLINED" }, emails: [templates.unclearClose(ctx)], reason: "unclear twice is treated as no" };
}

function confirm(ctx: InviteCtx, fee: number, reason: string): Decision {
  return {
    action: "confirmed",
    patch: { status: "CONFIRMED", agreed_fee: fee, current_offer: Math.min(fee, ctx.max_fee) },
    emails: [templates.confirmation(ctx, fee)],
    reason,
  };
}

export type { Status };
