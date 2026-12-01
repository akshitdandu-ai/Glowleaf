import { analyseFees } from "../money";
import {
  ACCEPT_PHRASES,
  DECLINE_PHRASES,
  HEDGE,
  detectOptOut,
  detectSpecialRequest,
  normalizeText,
  type SpecialType,
} from "./keywords";
import type { Classification } from "./types";

/**
 * Deterministic keyword/regex classifier. Used when the LLM is unavailable, slow (>10s), or returns
 * invalid JSON, so the app keeps running. It is also the source of truth for fee extraction.
 */
export function fallbackClassify(body: string, covered: Set<SpecialType> = new Set()): Classification {
  const mk = (
    intent: Classification["intent"],
    proposed_fee: number | null,
    confidence: number,
    note?: string,
    special: Classification["special_request_type"] = null,
  ): Classification => ({ intent, proposed_fee, special_request_type: special, confidence, source: "fallback", note });

  if (detectOptOut(body)) return mk("opt_out", null, 0.95, "opt-out phrase");
  const special = detectSpecialRequest(body, covered);
  if (special) {
    const fee = analyseFees(body);
    return mk("special_request", fee.value, 0.95, `${special} phrase`, special);
  }

  const fee = analyseFees(body);
  if (fee.range) return mk("unclear", null, 0.9, "fee range");
  if (fee.ambiguous) return mk("unclear", null, 0.9, "more than one candidate fee");

  const t = normalizeText(body);
  const hedge = HEDGE.test(t);
  const declined = DECLINE_PHRASES.some((re) => re.test(t));
  let rest = t;
  for (const re of DECLINE_PHRASES) rest = rest.replace(new RegExp(re.source, "g"), " ");
  const accepted = ACCEPT_PHRASES.test(rest);

  if (fee.value !== null) {
    if (hedge) return mk("unclear", null, 0.8, "hedged fee");
    if (declined && !fee.strongAsk) return mk("decline", null, 0.8, "decline phrase with incidental number");
    return mk("counter", fee.value, 0.9, "fee named");
  }
  if (hedge) return mk("unclear", null, 0.85, "hedging language");
  if (declined && !accepted) return mk("decline", null, 0.9, "decline phrase");
  if (accepted && !declined) return mk("accept", null, 0.9, "accept phrase");
  if (accepted && declined) return mk("unclear", null, 0.7, "mixed accept/decline");
  return mk("unclear", null, 0.5, "no recognisable intent");
}
