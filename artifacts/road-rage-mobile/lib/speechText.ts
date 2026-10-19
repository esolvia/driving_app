/**
 * Speech-text normalization — expand street-suffix abbreviations so TTS says
 * "English Oaks Drive", not "English Oaks D-R".
 *
 * Pure module with ZERO imports (esbuild test rule: keep alias-free).
 *
 * Rules (conservative — never mangle non-address text):
 *  - Only expands a known suffix token when it FOLLOWS another word
 *    (so a sentence can't start with an expansion).
 *  - "St" and "Dr" are ambiguous prefixes (Saint Louis, Dr Smith): they are
 *    only expanded when the NEXT word does not start with an uppercase letter
 *    (end of string, punctuation, or a lowercase word like "toward" are fine).
 *  - Case-preserving: lowercase input (sim callouts lowercase instructions)
 *    yields a lowercase expansion.
 */

const SUFFIXES: Record<string, string> = {
  st: 'Street',
  dr: 'Drive',
  ln: 'Lane',
  rd: 'Road',
  ave: 'Avenue',
  blvd: 'Boulevard',
  ct: 'Court',
  hwy: 'Highway',
  pkwy: 'Parkway',
  cir: 'Circle',
  ter: 'Terrace',
  trl: 'Trail',
  sq: 'Square',
  expy: 'Expressway',
  fwy: 'Freeway',
  jct: 'Junction',
  pl: 'Place',
};

/**
 * Compass prefixes in street names ("W Main St", "N 1st Ave") — TTS reads
 * "W" as "double-u". Nav callouts lowercase instructions before speaking, so
 * matching is case-insensitive; to avoid mangling free prose ("plan e"), a
 * direction token is expanded ONLY when a street-suffix word appears within
 * the next three words ("w main st" yes, "head w for a bit" no).
 */
const DIRECTIONS: Record<string, string> = {
  n: 'North', s: 'South', e: 'East', w: 'West',
  ne: 'Northeast', nw: 'Northwest', se: 'Southeast', sw: 'Southwest',
};

const DIRECTION_RE = /\b(ne|nw|se|sw|[nsew])(\.?)(?=\s+\S)/gi;

/** Words that mark the token before them as part of a street name. */
const SUFFIX_WORDS = new Set([
  ...Object.keys(SUFFIXES),
  ...Object.values(SUFFIXES).map((s) => s.toLowerCase()),
]);

/** Suffixes that are also common PREFIX abbreviations (Saint, Doctor). */
const AMBIGUOUS = new Set(['st', 'dr']);

const TOKEN_RE =
  /\b(st|dr|ln|rd|ave|blvd|ct|hwy|pkwy|cir|ter|trl|sq|expy|fwy|jct|pl)(\.?)(?=$|[\s,.!?;:)])/gi;

export function expandStreetAbbreviations(text: string): string {
  // Compass prefixes first ("W Main St" → "West Main St"), then suffixes.
  text = text.replace(DIRECTION_RE, (match, token: string, dot: string, offset: number) => {
    const lower = token.toLowerCase();
    const expansion = DIRECTIONS[lower];
    if (!expansion) return match;
    // Only inside a street name: one of the next 3 words must be a suffix
    // ("w main st", "n 1st avenue") — never free prose ("head w for a bit").
    const after = text.slice(offset + token.length + dot.length);
    const nextWords = after.trimStart().split(/\s+/, 3)
      .map((wd) => wd.replace(/[^A-Za-z]/g, '').toLowerCase());
    if (!nextWords.some((wd) => SUFFIX_WORDS.has(wd))) return match;
    const isLower = token === lower;
    return (isLower ? expansion.toLowerCase() : expansion) + dot;
  });
  return text.replace(TOKEN_RE, (match, token: string, dot: string, offset: number) => {
    const lower = token.toLowerCase();
    const expansion = SUFFIXES[lower];
    if (!expansion) return match;

    // Must follow another word: previous non-space char is a letter or digit.
    const before = text.slice(0, offset).replace(/[\s]+$/, '');
    if (!before || !/[A-Za-z0-9]$/.test(before)) return match;

    // Ambiguous prefixes: skip when the next word starts uppercase
    // ("St Louis", "Dr Smith"). A suffix is followed by end/punct/lowercase.
    if (AMBIGUOUS.has(lower)) {
      const after = text.slice(offset + token.length + dot.length);
      const nextWord = after.match(/^\s+([A-Za-z])/);
      if (nextWord && /[A-Z]/.test(nextWord[1])) return match;
    }

    // Preserve case: all-lowercase input gets a lowercase expansion.
    // Keep any trailing dot — it may be a sentence period ("...oaks dr.").
    const isLower = token === lower;
    return (isLower ? expansion.toLowerCase() : expansion) + dot;
  });
}
