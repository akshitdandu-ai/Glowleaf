import type { EmailSpec } from "./types";

export class GuardrailViolation extends Error {
  constructor(
    public readonly fee: number,
    public readonly maxFee: number,
    message: string,
  ) {
    super(message);
    this.name = "GuardrailViolation";
  }
}

const AMOUNT_RE = /(?:₹|\brs\.?|\binr)\s*([\d,]+(?:\.\d+)?)|([\d,]+(?:\.\d+)?)\s*(?:\/-|\brupees?\b|\binr\b)/gi;

/** Every currency amount that appears in a piece of text. */
export function amountsIn(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(AMOUNT_RE)) {
    const v = parseFloat((m[1] ?? m[2]).replace(/,/g, ""));
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

/**
 * HARD GUARDRAIL. Called for every creator-facing email, immediately before delivery.
 * Throws if any fee the email declares - or any currency amount that appears in its text - exceeds
 * the creator's max_fee. Cannot be bypassed: the outbox writer requires it for creator emails.
 */
export function assertFeeWithinMax(email: Pick<EmailSpec, "fees" | "subject" | "body">, maxFee: number): void {
  const found = [...email.fees, ...amountsIn(email.subject), ...amountsIn(email.body)];
  for (const fee of found) {
    if (fee > maxFee) {
      throw new GuardrailViolation(fee, maxFee, `Blocked: email states ${fee}, above max_fee ${maxFee}`);
    }
  }
}
