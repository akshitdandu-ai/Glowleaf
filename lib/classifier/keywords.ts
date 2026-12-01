export function normalizeText(s: string): string {
  return s.replace(/[’‘`´]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Strip quoted history from an email reply so numbers in OUR earlier message are never mistaken
 * for the creator's words. The verbatim original is still what gets stored and escalated.
 */
export function cleanReplyBody(body: string): string {
  const lines = body.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) continue;
    if (/^\s*(on .{5,200} wrote:?|-{2,}\s*original message\s*-{2,}|_{5,}|from:\s.+|sent from my)/i.test(line)) break;
    out.push(line);
  }
  return out.join("\n").replace(/\[?\bINV-\d+\]?/gi, " ").trim();
}

// ---- hard overrides: these ALWAYS win, before any LLM is consulted -----------------------------

const OPT_OUT_PATTERNS: RegExp[] = [
  /\bun-?subscribe\b/,
  /\bopt(?:ing)?[\s-]*out\b/,
  /\b(?:do not|don't|dont|never|please don't|pls don't)\s+(?:e-?mail|contact|message|write(?:\s+to)?|mail|text|ping|reach(?:\s+out)?(?:\s+to)?|send(?:\s+me)?)\b/,
  /\bstop\s+(?:e-?mail(?:ing)?|contact(?:ing)?|messag(?:e|ing)|mail(?:ing)?|send(?:ing)?|writ(?:e|ing)|ping(?:ing)?|bother(?:ing)?|spamm?(?:ing)?)\b/,
  /\bremove\s+(?:me|my\s+(?:e-?mail|id|address|name|details))\b/,
  /\btake\s+me\s+off\b/,
  /\b(?:no|any)\s+more\s+(?:e-?mails?|messages?|mails?|follow[\s-]?ups?|reminders?)\b/,
  /\bleave\s+me\s+alone\b/,
  /\bdo\s+not\s+(?:want|wish)\s+to\s+(?:hear|be\s+contacted)\b/,
  /\bdon't\s+(?:want|wish)\s+to\s+(?:hear|be\s+contacted)\b/,
  /\bfrom\s+(?:your|the)\s+(?:mailing\s+)?list\b.*\b(?:remove|off|out)\b/,
];

export function detectOptOut(text: string): boolean {
  const t = normalizeText(text);
  return OPT_OUT_PATTERNS.some((re) => re.test(t));
}

const EXCLUSIVITY = [
  /exclusiv\w*/,
  /\bnon[\s-]?compete\b/,
  /\bcompeting\s+brands?\b/,
  /\bcompetitor\s+brands?\b/,
  /\b(?:not|won't|wont|can't|cannot|shouldn't)\s+(?:work|collaborate|partner|post)\s+(?:with\s+)?(?:any\s+)?(?:other|competing|competitor|similar)\b/,
  /\bsole\s+(?:brand|partner)\b/,
];

const USAGE_RIGHTS = [
  /\busage[\s-]*rights?\b/,
  /\b(?:content|ad|ads|media|image|likeness)[\s-]*rights?\b/,
  /\blicen[sc](?:e|ing|ed)\b/,
  /\bwhite[\s-]?list(?:ing|ed)?\b/,
  /\bpaid\s+(?:boost\w*|ads?|advert\w*|promo\w*|partnerships?|media|amplif\w*|social|campaigns?)\b/,
  /\bspark\s*ads?\b/,
  /\bpartnership\s+ads?\b/,
  /\bdark\s*post\w*\b/,
  /\bboost\w*\b[^.?!]{0,40}\b(?:post|reel|content|video|story|stories)\b/,
  /\b(?:post|reel|content|video|story|stories)\b[^.?!]{0,40}\bboost\w*\b/,
  /\bre-?us(?:e|ing|ed)\b/,
  /\brepurpos\w*/,
  /\bperpetu\w*/,
  /\bbuy[\s-]?out\b/,
  /\bcopyright\b/,
  /\b(?:use|using|used|run|running|post|posting|share|sharing|feature|featuring|repost|reposting|promote|promoting|put|putting|publish|publishing|include|including)\b[^.?!]{0,50}\b(?:ads?|advertis\w+|advertisements?|ad\s+campaigns?|commercials?|billboards?|your\s+(?:website|site|socials?|channels?|pages?|handles?|app))\b/,
  /\b(?:my|the|this)\s+(?:content|reel|video|post|footage|photos?|creative)\b[^.?!]{0,50}\b(?:in|for|as|on)\s+(?:your\s+|the\s+)?(?:ads?|advertis\w+)\b/,
];

export type SpecialType = "exclusivity" | "usage_rights";

/** Special request types the invitation's deliverables text already explicitly covers. */
export function coveredByDeliverables(deliverables: string): Set<SpecialType> {
  const d = normalizeText(deliverables);
  const covered = new Set<SpecialType>();
  if (/exclusiv/.test(d)) covered.add("exclusivity");
  if (/usage|white[\s-]?list|paid\s+(?:boost|ads?|promo|partnership|media)|\bads?\b|advertis|licen[sc]|content\s+rights|re-?us|repurpos|boost/.test(d)) {
    covered.add("usage_rights");
  }
  return covered;
}

export function detectSpecialRequest(text: string, covered: Set<SpecialType> = new Set()): SpecialType | null {
  const t = normalizeText(text);
  if (!covered.has("exclusivity") && EXCLUSIVITY.some((re) => re.test(t))) return "exclusivity";
  if (!covered.has("usage_rights") && USAGE_RIGHTS.some((re) => re.test(t))) return "usage_rights";
  return null;
}

// ---- intent phrases for the deterministic fallback --------------------------------------------

export const HEDGE =
  /\b(?:maybe|perhaps|possibly|probably|not\s+sure|unsure|not\s+certain|undecided|i'?ll\s+think|let\s+me\s+(?:see|think|check|get\s+back|confirm|discuss|ask)|think\s+(?:about|it\s+over)|thinking\s+about|will\s+let\s+you\s+know|get\s+back\s+to\s+you|it\s+depends|depends|might|hmm+|umm+|uhh*|hm+|dunno|not\s+yet|need\s+(?:some\s+)?time|bit\s+busy)\b/;

export const DECLINE_PHRASES: RegExp[] = [
  /\bno\s+thanks?\b/,
  /\bno\s+thank\s+you\b/,
  /\bnot\s+interested\b/,
  /\bnot\s+for\s+me\b/,
  /\bnot\s+keen\b/,
  /\b(?:i|we)\s+(?:decline|declined|reject|rejected)\b/,
  /\bdeclin(?:e|ing)\b/,
  /\b(?:i'?ll|i\s+will|i\s+have\s+to|i\s+must|i\s+need\s+to|going\s+to|gonna|have\s+to|must|will)\s+pass\b/,
  /\bpass\s+on\s+(?:this|it)\b/,
  /\bcan'?t\s+(?:do|make|commit|take|accept)\b/,
  /\bcannot\s+(?:do|make|commit|take|accept)\b/,
  /\bunable\s+to\b/,
  /\bwon'?t\s+be\s+able\b/,
  /\bnot\s+able\s+to\b/,
  /\bnot\s+available\b/,
  /\bnot\s+(?:this\s+time|right\s+now|possible)\b/,
  /\bnope\b/,
  /^\s*no[\s.!,]*$/,
  /^\s*no[,.!]\s/,
  /^\s*no\s+(?!problem|worries|issue|worry)/,
];

export const ACCEPT_PHRASES =
  /\b(?:yes|yep|yeah|yup|yea|sure|ok(?:ay)?|okey|deal|agreed?|accept(?:ed)?|confirm(?:ed)?|sounds\s+(?:good|great|fine|perfect|like\s+a\s+deal)|works\s+for\s+me|happy\s+to|glad\s+to|count\s+me\s+in|i'?m\s+in|let'?s\s+(?:do|go)|go\s+ahead|absolutely|definitely|certainly|fine\s+by\s+me|(?:i|we)\s+(?:can|will)\s+do\s+(?:it|that)|i'?d\s+love\s+to|would\s+love\s+to|interested|excited|no\s+(?:problem|worries)|great|perfect|cool)\b/;
