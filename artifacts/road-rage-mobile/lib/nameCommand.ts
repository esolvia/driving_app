/**
 * nameCommand.ts
 *
 * Pure helpers for the "my name is X" / "call me X" detection block inside
 * runVoiceCommand (app/map.tsx).
 *
 * Extracted so that unit tests can bind directly to the production logic
 * instead of re-implementing it as local copies.
 */
import type { RageTurn } from './rageApi';

/**
 * Matches "my name is <Name>" and "call me <Name>" (case-insensitive).
 *
 * Multi-word support: the capture may contain several space-separated words
 * ("Mary", "Mary Jane", "Mary Jane Watson"). The regex must consume the
 * ENTIRE word run following the trigger — the trailing lookahead accepts only
 * end-of-string or sentence punctuation (.!?,), never bare whitespace — so it
 * cannot backtrack to a valid prefix and silently drop a malformed or
 * over-length trailing word. The parser then validates word count (max 3
 * name words, cut at the first stopword) and total length, REJECTING
 * anything over the limits rather than shortening it. Per-word rules:
 *  - First character of each word must be a letter (A-Z / a-z) — leading
 *    digits are rejected.
 *  - Word body allows letters, hyphens, and apostrophes only.
 *  - Each word is 1–30 characters; up to 10 words are consumed.
 *  - The word run must end at end-of-string, or sentence punctuation
 *    (.!?,) followed by whitespace/end-of-string.  Anything else in the run
 *    (symbols like @, #, a 31st word character, or an 11th word) causes the
 *    whole match to fail — the command falls through to normal chat.
 *
 * Filler words after the name ("please", "and", …) and total-length limits
 * are enforced downstream in parseNameCommand — see NAME_STOP_WORDS and
 * MAX_NAME_LENGTH. The parser NEVER silently truncates a name: trailing
 * stopwords are treated as "not part of the name", but a genuine multi-word
 * name that is too long is rejected outright (null), never shortened.
 */
export const NAME_PATTERN =
  /(?:my name is|call me)\s+([A-Za-z][A-Za-z\-']{0,29}(?:\s+[A-Za-z][A-Za-z\-']{0,29}){0,9})(?=$|[.!?,](?:\s|$))/i;

/** Maximum total length of the saved name (all words + separating spaces). */
export const MAX_NAME_LENGTH = 30;

/** Maximum number of words in a saved name; more words → reject, never trim. */
export const MAX_NAME_WORDS = 3;

/**
 * Words that end the name capture — filler that follows a spoken name
 * ("my name is Steve please slow down") or precedes a non-name object
 * ("call me a cab"). Matching stops at the FIRST stopword; if the first
 * captured word is itself a stopword, the whole command is rejected.
 */
export const NAME_STOP_WORDS = new Set([
  'a', 'an', 'the', 'and', 'but', 'or', 'so', 'now', 'not',
  'please', 'okay', 'ok', 'by', 'for', 'to', 'from', 'if', 'when',
]);

/**
 * Normalise a raw captured name: each space-separated word gets first
 * character upper-case, rest lower-case ("mary jane" → "Mary Jane").
 */
export function normaliseName(raw: string): string {
  return raw
    .trim()
    .split(/\s+/)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Build the sarcastic reply Rager delivers after learning the driver's name.
 * Tests assert against this function directly so template drift is caught.
 */
export function buildNameReply(name: string): string {
  return `Oh great, now I have to remember your name too, ${name.toUpperCase()}. Fine. Don't expect it to make me nicer.`;
}

export interface NameCommandResult {
  /** Normalised, capitalised name extracted from the command. */
  name: string;
  /** The sarcastic reply that should be spoken and stored. */
  reply: string;
  /** Updated history slice (capped at 10 turns). */
  history: RageTurn[];
}

/**
 * Attempt to parse a "my name is / call me" command.
 *
 * Returns a `NameCommandResult` when the command matches the pattern,
 * or `null` when it does not (i.e. the caller should fall through to
 * the normal AI chat path).
 *
 * @param command       Raw transcript from the user.
 * @param priorHistory  Current voice history (the last 10 turns).
 */
/**
 * Single-letter captures that are English words rather than names.
 * "call me a cab" matches NAME_PATTERN with capture "a"; without this guard
 * Rager would silently store "A" as the driver's name. Intentional one-char
 * names (e.g. "call me X") are still allowed — only articles/pronouns that
 * commonly appear after "call me" are rejected.
 */
export const NAME_STOPWORDS = new Set(['a', 'i']);
/**
 * Attempt to parse a "my name is / call me" command.
 *
 * Returns a `NameCommandResult` when the command matches the pattern,
 * or `null` when it does not (i.e. the caller should fall through to
 * the normal AI chat path).
 *
 * @param command       Raw transcript from the user.
 * @param priorHistory  Current voice history (the last 10 turns).
 */
export function parseNameCommand(
  command: string,
  priorHistory: RageTurn[],
): NameCommandResult | null {
  const nameMatch = command.match(NAME_PATTERN);
  if (!nameMatch) return null;

  // Cut the capture at the first stopword — filler like "please" after the
  // name is not part of it. If the FIRST word is a stopword ("call me a cab"),
  // this is not a name command at all.
  const words: string[] = [];
  for (const w of nameMatch[1].trim().split(/\s+/)) {
    const lower = w.toLowerCase();
    // NAME_STOP_WORDS: filler after the name / article objects ("a cab").
    // NAME_STOPWORDS: single-letter article/pronoun false positives ("i").
    if (NAME_STOP_WORDS.has(lower) || NAME_STOPWORDS.has(lower)) break;
    words.push(w);
  }
  if (words.length === 0) return null;
  // Never silently drop trailing name words: too many words → reject outright.
  if (words.length > MAX_NAME_WORDS) return null;

  const rawName = words.join(' ');
  // Never silently truncate: a name that exceeds the cap is rejected outright.
  if (rawName.length > MAX_NAME_LENGTH) return null;

  const name = normaliseName(rawName);
  const reply = buildNameReply(name);

  const history = priorHistory.slice(-10);
  const updatedHistory: RageTurn[] = ([
    ...history,
    { role: 'user' as const, content: command },
    { role: 'assistant' as const, content: reply },
  ] as RageTurn[]).slice(-10);

  return { name, reply, history: updatedHistory };
}
