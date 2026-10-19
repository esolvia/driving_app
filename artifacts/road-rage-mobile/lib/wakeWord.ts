/**
 * Pure wake-word logic — no Expo/React imports so it can be unit-tested with
 * plain Node. The hook (`hooks/useWakeWord.ts`) re-exports these so app code
 * keeps importing from one place.
 *
 * Wake phrases:
 * - The name ALONE is enough — "Buddy" or the companion's own name wakes with
 *   or without "hey" ("Buddy!", "hey rex"), and anything may come before it.
 *   (Requested: no mandatory "hey", no pause after the name.)
 * - Karen's name (and her classic mis-transcriptions) only wake when Karen is
 *   the selected character.
 */

export const WAKE_WORD = 'buddy';

/** How many trailing words of a clip's transcript to carry into the next check. */
export const TAIL_WORDS = 4;

/**
 * Karen mis-transcription sets, applied only when "karen" is an active wake
 * name. Close matches wake with or without "hey"; loose ones ("carry",
 * "carey") only wake after "hey" — otherwise someone's name in conversation
 * would accidentally summon her.
 */
const KAREN_CLOSE = ['karen', 'karin', 'karren', 'caren'];
const KAREN_LOOSE = ['karan', 'carry', 'carey', 'caryn'];

/** "Buddy" variants that wake on their own — the bare name is the wake word. */
const BUDDY_CLOSE = ['buddy', 'buddie'];
/** Short mis-transcription — "bud" alone is too common, still needs "hey". */
const BUDDY_LOOSE = ['bud'];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A name as a regex fragment; internal spaces tolerate commas/extra spaces. */
function nameFragment(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map(escapeRegExp)
    .join('[\\s,]+');
}

/**
 * Build the wake regex for the given companion names. "Hey Buddy" is always
 * included. Each supplied name wakes with or without "hey"; passing "karen"
 * additionally enables her mis-transcription variants.
 */
export function buildWakePattern(names: string[] = []): RegExp {
  const close: string[] = [...BUDDY_CLOSE];
  const loose: string[] = [...BUDDY_LOOSE];

  for (const raw of names) {
    const name = raw?.trim().toLowerCase();
    if (!name) continue;
    if (name === 'karen') {
      close.push(...KAREN_CLOSE);
      loose.push(...KAREN_LOOSE);
    } else {
      close.push(nameFragment(name));
      // Cat Ladies duo: accept singular/run-together mishearings too —
      // "cat lady", "catladies" — the recognizer rarely nails the plural.
      if (/^cat\s*lad/.test(name)) {
        close.push('cat[\\s,]+lad(?:y|ies)', 'catlad(?:y|ies)');
      }
    }
  }

  const alternatives: string[] = [];
  if (close.length > 0) {
    alternatives.push(`(?:hey[\\s,]+)?(?:${close.join('|')})`);
  }
  alternatives.push(`hey[\\s,]+(?:${loose.join('|')})`);

  return new RegExp(`\\b(?:${alternatives.join('|')})\\b`, 'i');
}

/**
 * Default pattern used before a companion profile has loaded. With no profile
 * we listen ONLY for the neutral "Buddy" name (bare or with "hey") — never
 * "Karen". Karen's name (and mis-transcriptions) only wake once the loaded
 * profile says Karen is the chosen companion.
 */
export const WAKE_PATTERN = buildWakePattern([]);

/**
 * The last few words of a transcript, used to stitch a wake phrase that was
 * split across a clip boundary ("...hey ra" | "ger where should I eat").
 */
export function transcriptTail(
  transcript: string,
  words: number = TAIL_WORDS,
): string {
  return transcript.trim().split(/\s+/).filter(Boolean).slice(-words).join(' ');
}

/**
 * Detect the wake word in the current clip, optionally stitching it to the
 * tail of the previous clip so a phrase straddling the recording gap still
 * matches. Returns the transcript to hand to onWake/extractCommand, or null.
 *
 * Duplicate-wake safety: if the previous tail already contained a full match
 * on its own, the previous clip fired (or would have) — the stitched text is
 * only trusted when the match needs both halves.
 */
export function detectWake(
  prevTail: string,
  current: string,
  pattern: RegExp = WAKE_PATTERN,
): string | null {
  if (pattern.test(current)) return current;
  const tail = prevTail.trim();
  if (!tail || pattern.test(tail)) return null;
  // word split across the boundary: "hey ra" + "ger, where..." -> glue directly
  const glued = tail + current;
  if (pattern.test(glued)) return glued;
  // words split across the boundary: "hey" + "rager where..." -> join with space
  const spaced = `${tail} ${current}`;
  if (pattern.test(spaced)) return spaced;
  return null;
}

/**
 * Pull the actual command out of a wake utterance:
 * "Hey Buddy, where should I eat?" -> "where should I eat?"
 * Returns '' when the user only said the wake phrase.
 */
export function extractCommand(
  transcript: string,
  pattern: RegExp = WAKE_PATTERN,
): string {
  const m = pattern.exec(transcript);
  if (!m) return transcript.trim();
  return transcript
    .slice((m.index ?? 0) + m[0].length)
    .replace(/^[\s,.!?:;-]+/, '')
    .trim();
}
