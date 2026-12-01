import { z } from "zod";

export const INTENTS = ["accept", "decline", "counter", "opt_out", "special_request", "unclear"] as const;
export type Intent = (typeof INTENTS)[number];

/** Strict shape the LLM must return (validated with zod). */
export const llmOutputSchema = z.object({
  intent: z.enum(INTENTS),
  proposed_fee: z.number().nullable(),
  special_request_type: z.enum(["exclusivity", "usage_rights"]).nullable(),
  confidence: z.number().min(0).max(1),
});
export type LlmOutput = z.infer<typeof llmOutputSchema>;

export interface ClassifierInput {
  body: string;
  current_offer: number;
  campaign: string;
  deliverables: string;
}

export interface Classification {
  intent: Intent;
  proposed_fee: number | null;
  /** exclusivity | usage_rights, or "other" when the LLM flagged a request we can't name. */
  special_request_type: "exclusivity" | "usage_rights" | "other" | null;
  confidence: number;
  /** keyword_override = hard keyword rule; llm = model output used; fallback = deterministic classifier. */
  source: "keyword_override" | "llm" | "fallback";
  note?: string;
}

/** Raw model call: returns the text of the model's reply. May throw / time out. */
export type LlmFn = (input: ClassifierInput) => Promise<string>;
