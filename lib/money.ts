/**
 * Deterministic INR amount parsing. Used for roster fee cells AND for pulling a fee out of a
 * creator's reply. Handles: 12000, 12,000, 1,20,000, ₹12,000, Rs 12000, Rs. 12,000/-, 12k, 12K, 1.2L,
 * 1.2 lakh, 1.5 lakhs, 12 thousand.
 */
const MULT: Record<string, number> = {
  k: 1e3, thousand: 1e3, grand: 1e3,
  l: 1e5, lac: 1e5, lacs: 1e5, lakh: 1e5, lakhs: 1e5,
  cr: 1e7, crore: 1e7, crores: 1e7,
  mn: 1e6, million: 1e6,
};

const NUM = String.raw`\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
const SUF = String.raw`thousand|grand|lakhs?|lacs?|crores?|million|mn|k|l|cr`;
// currency prefix? number (suffix)? currency tail?
const MONEY_SRC = String.raw`(?<cur>₹|rs\.?|inr|rupees?)?\s*(?<![\d.,])(?<num>${NUM})(?:\s*(?<suf>${SUF}))?(?![a-z0-9])(?<tail>\s*(?:\/-|rupees?\b|rs\b\.?|inr\b))?`;

export interface MoneyToken {
  value: number;
  index: number;
  end: number;
  raw: string;
  hasCurrency: boolean;
  hasSuffix: boolean;
}

export function findMoneyTokens(text: string): MoneyToken[] {
  const re = new RegExp(MONEY_SRC, "gi");
  const out: MoneyToken[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const g = m.groups!;
    if (!g.num) continue;
    const base = parseFloat(g.num.replace(/,/g, ""));
    if (!Number.isFinite(base)) continue;
    const mult = g.suf ? MULT[g.suf.toLowerCase()] ?? 1 : 1;
    const value = Math.round(base * mult);
    const hasCurrency = Boolean(g.cur) || Boolean(g.tail);
    // the currency word is part of the token; make `index` point at the number itself for context windows
    const numStart = m.index + m[0].indexOf(g.num);
    out.push({ value, index: numStart, end: m.index + m[0].length, raw: m[0].trim(), hasCurrency, hasSuffix: Boolean(g.suf) });
    if (m[0].length === 0) re.lastIndex++;
  }
  return out;
}

/** Strict: the WHOLE string must be one amount (roster fee cells). Returns a positive-or-zero integer, or null. */
export function parseAmountStrict(input: unknown): number | null {
  if (typeof input === "number") return Number.isFinite(input) ? Math.round(input) : null;
  if (typeof input !== "string") return null;
  const s = input.trim();
  if (!s) return null;
  const neg = /^\(.*\)$|^-/.test(s);
  const cleaned = s.replace(/^[(-]+|\)$/g, "").trim();
  const re = new RegExp(`^${MONEY_SRC}$`, "i");
  const m = re.exec(cleaned);
  if (!m?.groups?.num) return null;
  const base = parseFloat(m.groups.num.replace(/,/g, ""));
  const mult = m.groups.suf ? MULT[m.groups.suf.toLowerCase()] ?? 1 : 1;
  const v = Math.round(base * mult);
  return neg ? -v : v;
}

// ---------------------------------------------------------------------------------------------
// Fee extraction from free-text replies
// ---------------------------------------------------------------------------------------------

export interface FeeAnalysis {
  /** The single fee the creator is asking for, or null. */
  value: number | null;
  /** A range like "10-15k" was found. */
  range: boolean;
  /** More than one plausible, competing fee was found. */
  ambiguous: boolean;
  /** All distinct candidate fees after discarding followers / other-brand numbers etc. */
  candidates: number[];
  /** True when the chosen fee was introduced by an explicit ask ("need 16k", "can we do 12,000"). */
  strongAsk: boolean;
}

const UNIT_AFTER =
  /^\s*(?:days?|weeks?|months?|years?|yrs?|hrs?|hours?|minutes?|mins?|stor(?:y|ies)|reels?|posts?|videos?|shorts?|followers?|subscribers?|subs\b|likes?|views?|comments?|impressions?|%|percent|people|creators?|brands?|times|x\b|photos?|pics?|images?|slides?|ads?\b|campaigns?|deliverables?)/i;
const STATS_BEFORE =
  /(?:followers?|subscribers?|audience|reach|engagement|following|views|likes|impressions|community)\W*(?:of|is|are|at|:|-|=|about|around|over|nearly|almost)?\W*$/i;
const OTHER_OFFER =
  /(?:another|other|different|competing|competitor|rival|someone|somebody|they|already|also|brand|client|company|agency)\b[^.;!?\n]*\b(?:offer(?:ed|ing|s)?|paying|pays|pay|paid|quot(?:e|ed|ing)|giving|gave|bid(?:ding)?|budget)\b[^.;!?\n]*$/i;
const OUR_OFFER = /\b(?:your|ur|the|this|current)\s+(?:offer(?:ed)?|rate|fee|budget|proposal|number)\b[^,.;!?\n]*$/i;
const STRONG_ASK_BEFORE =
  /(?:need|needs|needed|want|wants|ask|asking|expect|expecting|looking\s+for|require|charge|charging|can\s+(?:you|we|u)\s+(?:do|make|go|pay|stretch)|could\s+(?:you|we)\s+(?:do|make|go|pay)|make\s+it|how\s+about|what\s+about|do\s+it\s+for|work\s+for|would\s+do|will\s+do|can\s+do|i\s+can|settle|quote|go\s+(?:for|with)|rate\s+is|fee\s+is|at\s+least|minimum|pay\s+me|ok\s+with|okay\s+with|fine\s+with|only\s+for|for)\W*(?:is|of|at|to|around|about|approximately|approx\.?|up\s+to|rs\.?|inr|₹)?\W*$/i;
const STRONG_ASK_AFTER = /^\s*(?:works|work\b|is\s+(?:fine|ok|okay|good|my)|will\s+do|would\s+work|please|pls|plz|only|minimum|min\b|or\s+nothing|and\s+i'?m\s+in)/i;
const MONTHS = /(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?\s*$/i;

function stripNoise(text: string): string {
  return text
    .replace(/\[?\bINV-\d+\]?/gi, " ")
    .replace(/\bC\d{3,}\b/g, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, " ")
    .replace(/\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g, " ")
    .replace(/\b\d{1,2}(?:st|nd|rd|th)\b/gi, " ")
    .replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, " "); // phone numbers
}

const moneyLike = (t: MoneyToken) => t.hasCurrency || t.hasSuffix || t.value >= 1000;

function detectRange(text: string): boolean {
  const NUMP = String.raw`(?:₹|rs\.?|inr)?\s*\d[\d,]*(?:\.\d+)?\s*(?:thousand|lakhs?|lacs?|k|l)?(?![a-z0-9])`;
  const conn = String.raw`\s*(?:-|–|—|~|\bto\b|\bor\b|\buntil\b|\btill\b)\s*`;
  const res = [
    new RegExp(`(${NUMP})${conn}(${NUMP})`, "gi"),
    new RegExp(String.raw`between\s+(${NUMP})\s+and\s+(${NUMP})`, "gi"),
    new RegExp(String.raw`from\s+(${NUMP})\s+(?:to|till|until)\s+(${NUMP})`, "gi"),
  ];
  for (const re of res) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const a = findMoneyTokens(m[1])[0];
      const b = findMoneyTokens(m[2])[0];
      if (!a || !b) continue;
      const after = text.slice(m.index + m[0].length);
      if (UNIT_AFTER.test(after) && !b.hasCurrency && !b.hasSuffix) continue; // "2-3 stories"
      if (moneyLike(a) && moneyLike(b)) return true;
      if (!moneyLike(a) && b.hasSuffix) return true; // shorthand "10-15k"
    }
  }
  return false;
}

export function analyseFees(rawText: string): FeeAnalysis {
  const text = stripNoise(rawText.replace(/[’‘]/g, "'"));
  const none: FeeAnalysis = { value: null, range: false, ambiguous: false, candidates: [], strongAsk: false };
  if (detectRange(text)) return { ...none, range: true };

  const tokens = findMoneyTokens(text);
  type Cand = { value: number; strong: boolean };
  const cands: Cand[] = [];
  for (const t of tokens) {
    if (t.value <= 0) continue;
    if (!moneyLike(t)) continue; // a bare small number is not a fee ("2 reels")
    const after = text.slice(t.end);
    // clause start = last sentence/clause separator before the token
    const before = text.slice(0, t.index);
    const clauseStart = Math.max(before.lastIndexOf("."), before.lastIndexOf(";"), before.lastIndexOf("!"), before.lastIndexOf("?"), before.lastIndexOf("\n"), before.lastIndexOf(","));
    const clauseBefore = before.slice(clauseStart + 1);
    const nearBefore = clauseBefore.slice(-60);

    if (!t.hasCurrency && UNIT_AFTER.test(after)) continue; // 300k followers, 3 months
    if (STATS_BEFORE.test(nearBefore)) continue; // "audience of 300k"
    if (!t.hasCurrency && !t.hasSuffix && MONTHS.test(clauseBefore) ) continue;
    if (!t.hasCurrency && !t.hasSuffix && t.value >= 1900 && t.value <= 2100 && /(?:\b(?:in|by|since|year|during|of)\s*)$/i.test(clauseBefore)) continue;
    if (OTHER_OFFER.test(clauseBefore)) continue; // "another brand offered 20k"
    const ours = OUR_OFFER.test(clauseBefore);
    const strong = !ours && (STRONG_ASK_BEFORE.test(nearBefore) || STRONG_ASK_AFTER.test(after));
    cands.push({ value: t.value, strong });
  }
  const distinct = [...new Set(cands.map((c) => c.value))];
  if (distinct.length === 0) return none;
  if (distinct.length === 1) {
    return { value: distinct[0], range: false, ambiguous: false, candidates: distinct, strongAsk: cands.some((c) => c.strong) };
  }
  const strongVals = [...new Set(cands.filter((c) => c.strong).map((c) => c.value))];
  if (strongVals.length === 1) {
    return { value: strongVals[0], range: false, ambiguous: false, candidates: distinct, strongAsk: true };
  }
  return { value: null, range: false, ambiguous: true, candidates: distinct, strongAsk: false };
}
