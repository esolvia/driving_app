/**
 * Shared sanitization / refusal detection used by both the API server (retry
 * logic) and the frontend (fallback-quip gate).  A single source of truth so
 * adding a new refusal pattern covers both sides automatically.
 *
 * Catches:
 * - empty / whitespace-only output
 * - asterisk-censored words ("f***", "s**t", "****")
 * - apology / refusal boilerplate ("I'm sorry, but I can't...", "As an AI…")
 */
export function isSanitizedQuip(text: string): boolean {
  const t = text.trim();
  if (!t) return true;

  // Asterisk-style censoring: a letter adjacent to a run of asterisks, or a
  // standalone run of 3+ asterisks. (Won't match normal punctuation.)
  if (/[a-z]\*+[a-z*]|\*{3,}/i.test(t)) return true;

  const refusalPatterns: RegExp[] = [
    /\bI(?:'| a)?m sorry\b/i,
    /\bI apologi[sz]e\b/i,
    /\bI (?:can(?:no|')t|won'?t|am (?:not able|unable)|must decline|have to decline)\b/i,
    /\bas an AI\b/i,
    /\blanguage model\b/i,
    /\bI (?:can't|cannot|won't) (?:help|assist|comply|say|use|produce|generate)\b/i,
    /\bagainst (?:my|our) (?:guidelines|policies|policy)\b/i,
    /\bcontent policy\b/i,
    /\blet'?s keep (?:it|things) (?:civil|respectful|clean)\b/i,
  ];
  return refusalPatterns.some((p) => p.test(t));
}
