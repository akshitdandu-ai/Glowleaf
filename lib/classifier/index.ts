import { config } from "../config";
import { analyseFees } from "../money";
import { fallbackClassify } from "./fallback";
import { cleanReplyBody, coveredByDeliverables, detectOptOut, detectSpecialRequest } from "./keywords";
import { callAnthropic, withTimeout } from "./llm";
import { llmOutputSchema, type Classification, type ClassifierInput, type LlmFn } from "./types";

export * from "./types";
export { cleanReplyBody } from "./keywords";

const MIN_CONFIDENCE = 0.6;

let injected: LlmFn | null | undefined;
/** Test hook: override the LLM client (null = behave as if no LLM is configured). */
export function __setLlmClient(fn: LlmFn | null | undefined) {
  injected = fn;
}

function activeLlm(): LlmFn | null {
  if (injected !== undefined) return injected;
  return config.anthropicKey() ? callAnthropic : null;
}

function extractJson(text: string): unknown {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("no JSON object in LLM output");
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * Interpret a creator's reply. Order:
 *   1. hard keyword overrides (opt-out, then exclusivity / usage rights) - always win, no LLM
 *   2. ranges / several candidate fees - always "unclear", no LLM
 *   3. LLM (strict JSON, zod-validated, 10s budget) - on any failure the deterministic classifier is used
 *   4. confidence < 0.6 => unclear
 * The fee that leaves this function comes from deterministic parsing whenever the text contains one.
 */
export async function classifyReply(input: ClassifierInput): Promise<Classification> {
  const text = cleanReplyBody(input.body);
  const covered = coveredByDeliverables(input.deliverables);

  // 1. hard overrides
  if (detectOptOut(text)) {
    return { intent: "opt_out", proposed_fee: null, special_request_type: null, confidence: 1, source: "keyword_override", note: "opt-out phrase" };
  }
  const special = detectSpecialRequest(text, covered);
  if (special) {
    return {
      intent: "special_request",
      proposed_fee: analyseFees(text).value,
      special_request_type: special,
      confidence: 1,
      source: "keyword_override",
      note: `${special} phrase`,
    };
  }

  // 2. deterministic fee analysis
  const det = fallbackClassify(text, covered);
  const fee = analyseFees(text);
  if (fee.range || fee.ambiguous) {
    return { ...det, intent: "unclear", proposed_fee: null, source: "fallback", note: fee.range ? "fee range" : "more than one candidate fee" };
  }

  // 3. LLM
  const llm = activeLlm();
  if (!llm) return finalise({ ...det, note: `${det.note ?? ""} (no LLM configured)`.trim() });

  let out;
  try {
    const raw = await withTimeout(llm)({ ...input, body: text });
    out = llmOutputSchema.parse(extractJson(raw));
  } catch (e) {
    return finalise({ ...det, note: `LLM unavailable/invalid (${(e as Error).message}); keyword fallback used` });
  }

  const base = { confidence: out.confidence, source: "llm" as const };
  if (out.confidence < MIN_CONFIDENCE) {
    return { intent: "unclear", proposed_fee: null, special_request_type: null, ...base, note: "low confidence" };
  }
  switch (out.intent) {
    case "opt_out":
      return { intent: "opt_out", proposed_fee: null, special_request_type: null, ...base };
    case "special_request": {
      const type = out.special_request_type;
      if (type && covered.has(type)) return finalise({ ...det, note: `LLM flagged ${type} but deliverables cover it` });
      return { intent: "special_request", proposed_fee: fee.value ?? validFee(out.proposed_fee), special_request_type: type ?? "other", ...base };
    }
    case "decline":
      return fee.value !== null && fee.strongAsk
        ? { intent: "counter", proposed_fee: fee.value, special_request_type: null, ...base, note: "LLM said decline but a fee was asked" }
        : { intent: "decline", proposed_fee: null, special_request_type: null, ...base };
    case "accept":
    case "counter": {
      const f = fee.value ?? (out.intent === "counter" ? validFee(out.proposed_fee) : null);
      if (f !== null) return { intent: "counter", proposed_fee: f, special_request_type: null, ...base };
      if (out.intent === "accept") return { intent: "accept", proposed_fee: null, special_request_type: null, ...base };
      return { intent: "unclear", proposed_fee: null, special_request_type: null, ...base, note: "counter without a usable fee" };
    }
    default:
      return { intent: "unclear", proposed_fee: null, special_request_type: null, ...base };
  }
}

function validFee(n: number | null): number | null {
  return typeof n === "number" && Number.isFinite(n) && n > 0 && n < 1e9 ? Math.round(n) : null;
}

function finalise(c: Classification): Classification {
  return c.confidence < MIN_CONFIDENCE ? { ...c, intent: "unclear", proposed_fee: null } : c;
}
