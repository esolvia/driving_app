/**
 * Barge-in decision logic (#barge-in): while the companion is speaking, the
 * on-device recognizer runs with OS echo cancellation. Whatever it hears is
 * fed through shouldBargeIn() to decide "is this the DRIVER talking over her,
 * or just her own voice leaking into the mic?".
 *
 * Two layers of defense against self-triggering:
 *  1. The recognizer session runs in the platform's voice-chat mode, which
 *     applies acoustic echo cancellation of the device's own output.
 *  2. This text-level filter rejects transcripts that are mostly made of the
 *     words she has spoken so far in the current reply (AEC leakage).
 *
 * Pure, zero-import module so it stays esbuild-test-safe (no @/ aliases).
 */

/** Single words that count as a deliberate interruption on their own. */
export const INTERRUPT_WORDS = new Set([
  'stop', 'wait', 'no', 'okay', 'ok', 'quiet', 'pause', 'enough',
  'shush', 'hush', 'hey', 'actually', 'nevermind',
]);

/** Unambiguous silencing commands accepted even when the word happens to
 *  appear in the companion's own reply ("...never STOP believing..." must not
 *  make the driver's "stop" unusable). These are checked BEFORE the echo
 *  filter; conversational words like "no"/"okay" stay echo-guarded because
 *  she says them constantly. */
export const STRONG_INTERRUPT_WORDS = new Set([
  'stop', 'quiet', 'pause', 'shush', 'hush', 'enough',
  // Fused "shutup" + "silence" (#barge-in field report). Bare 'shut' is
  // deliberately NOT here — her own echoed "shut down"/"shut the door" would
  // cut her off via the ≤2-token strong bypass; the two-word phrase is
  // recognized by hasShutUpPhrase instead.
  'shutup', 'silence',
]);

/** True when the tokens contain the adjacent pair "shut up" (or fused
 *  "shutup") — the most natural silencing phrase drivers reach for. Checked
 *  as a phrase so that a bare echoed 'shut' can never self-silence her. */
export function hasShutUpPhrase(tokens: string[]): boolean {
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i] === 'shutup') return true;
    if (tokens[i] === 'shut' && tokens[i + 1] === 'up') return true;
  }
  return false;
}

/** Reject a transcript as echo when at least this fraction of its tokens
 *  appear in the text she has spoken so far. Garbled AEC leakage rarely
 *  matches every word, so this sits below a full match — but short genuine
 *  driver sentences legitimately share ~half their words with her reply
 *  ("take me home instead"), so it must stay above 0.5. */
export const ECHO_OVERLAP_THRESHOLD = 0.6;

/** Short utterances keep the old, more forgiving bar: a genuine 3-word
 *  correction like "turn left now" can share 2/3 words (0.67) with her
 *  navigation line and must NOT be swallowed as echo. Garbled AEC leakage
 *  characteristically comes back as longer word runs. */
export const SHORT_ECHO_OVERLAP_THRESHOLD = 0.7;

/** Heard transcripts of at most this many words use the forgiving short
 *  threshold; longer ones use the stricter ECHO_OVERLAP_THRESHOLD. */
export const SHORT_ECHO_MAX_TOKENS = 4;

/** Generic (non-command) speech must reach this many words before it counts
 *  as an interruption. Road noise / radio chatter routinely gets transcribed
 *  as stray 1-2 word fragments; a real "hang on, I wanted to ask…" reaches
 *  three words within a single interim-result tick. */
export const MIN_GENERIC_BARGE_TOKENS = 3;

/**
 * Grace window after playback starts during which STRONG_INTERRUPT_WORDS
 * (stop, quiet, pause, shush, hush, enough) are NOT accepted.
 *
 * Short notification chimes (dings, beeps) transcribed as a single word —
 * including words that happen to be in STRONG_INTERRUPT_WORDS — must never
 * cut the companion off at the very beginning of her reply.  After this
 * window expires, genuine driver commands work normally.
 *
 * Only STRONG_INTERRUPT_WORDS (which bypass the echo filter) are gated here.
 * Regular INTERRUPT_WORDS already go through the echo filter and the
 * MIN_GENERIC_BARGE_TOKENS guard, so they are substantially harder to trigger
 * accidentally and do not need an additional time gate.
 */
export const BARGE_GRACE_MS = 500;

/** Lowercase word tokens with punctuation stripped. */
export function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

/** True when two tokens are close enough to be the same word mis-heard by
 *  the recognizer (#android-false-barge): Android AEC leaks the companion's
 *  own voice back GARBLED — "traffic" → "tragic", "highway" → "high way" —
 *  so exact-token overlap alone under-counts echo and lets her own reply
 *  barge herself. Long tokens match on a shared 4-char prefix or a single
 *  edit; short tokens stay exact-only (fuzzy 3-letter words would eat
 *  genuine driver speech). */
export function tokensRoughlyMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || b.length < 4) return false;
  if (a.slice(0, 4) === b.slice(0, 4)) return true;
  // Single-edit (insert/delete/substitute) check without full DP.
  if (Math.abs(a.length - b.length) > 1) return false;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < short.length && j < long.length) {
    if (short[i] === long[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (short.length === long.length) { i++; j++; } // substitution
    else j++; // deletion from the longer word
  }
  return edits + (long.length - j) + (short.length - i) <= 1;
}

/**
 * True when `heard` looks like the companion's own voice leaking back into
 * the mic: most of its words are present in what she has said so far.
 * Matching is fuzzy for words of 4+ letters (see tokensRoughlyMatch) because
 * Android AEC leakage comes back garbled, not verbatim.
 */
export function isEchoOfSpokenText(heard: string, spokenSoFar: string): boolean {
  const heardTokens = normalizeTokens(heard);
  if (heardTokens.length === 0) return true; // nothing real heard
  const spokenList = normalizeTokens(spokenSoFar);
  const spoken = new Set(spokenList);
  if (spoken.size === 0) return false;
  let overlap = 0;
  for (const t of heardTokens) {
    if (spoken.has(t) || spokenList.some((s) => tokensRoughlyMatch(t, s))) overlap++;
  }
  const threshold = heardTokens.length <= SHORT_ECHO_MAX_TOKENS
    ? SHORT_ECHO_OVERLAP_THRESHOLD
    : ECHO_OVERLAP_THRESHOLD;
  return overlap / heardTokens.length >= threshold;
}

/** How a heard transcript should be treated as a possible interruption. */
export type BargeClass =
  /** Deliberate interrupt command ("stop", "okay stop") — acts instantly. */
  | 'command'
  /** Generic 3+ word driver speech — needs temporal confirmation. */
  | 'generic'
  /** Noise / echo / too weak — never interrupts. */
  | 'reject';

/**
 * Classify a recognizer transcript heard DURING companion playback.
 *
 * - 1 word: only deliberate interrupt words ("stop", "wait"…) count — a
 *   stray recognized syllable must never cut her off.
 * - 2 words: counts only when one of them is a deliberate interrupt word
 *   ("okay stop", "no wait") — random two-word noise fragments do not.
 * - 3+ words: 'generic' unless it's mostly an echo of her own reply so far.
 */
export function classifyBarge(heard: string, spokenSoFar: string): BargeClass {
  const tokens = normalizeTokens(heard);
  if (tokens.length === 0) return 'reject';
  // A bare silencing command always works, even if she used the word herself.
  if (tokens.length <= 2 && tokens.some((t) => STRONG_INTERRUPT_WORDS.has(t))) {
    return 'command';
  }
  // "shut up" as a short standalone phrase ("shut up", "oh shut up",
  // "shut up already") — phrase-matched so an echoed bare 'shut' never
  // triggers; length-capped so the words buried in a long sentence don't
  // bypass the echo filter.
  if (tokens.length <= 3 && hasShutUpPhrase(tokens)) {
    return 'command';
  }
  if (isEchoOfSpokenText(heard, spokenSoFar)) return 'reject';
  if (tokens.length === 1) {
    return INTERRUPT_WORDS.has(tokens[0]!) ? 'command' : 'reject';
  }
  if (tokens.length < MIN_GENERIC_BARGE_TOKENS) {
    return tokens.some((t) => INTERRUPT_WORDS.has(t)) ? 'command' : 'reject';
  }
  return 'generic';
}

/**
 * Decide whether a recognizer transcript heard DURING companion playback is
 * a genuine driver interruption (no temporal confirmation — see
 * createGenericBargeConfirmer for the two-result gate).
 */
export function shouldBargeIn(heard: string, spokenSoFar: string): boolean {
  return classifyBarge(heard, spokenSoFar) !== 'reject';
}

/** A second confirming interim result must land within this window of the
 *  first generic candidate, or the candidate is discarded as a phantom.
 *  On-device recognizers (iOS especially) often deliver interim results
 *  0.5-1s apart, so this must be generous — a 400ms window proved too tight
 *  on real phones: the gate kept expiring and re-arming, making talk-over
 *  effectively impossible (#barge-window). Road-noise phantoms are still
 *  filtered because the follow-up must show a GROWING transcript. */
export const GENERIC_BARGE_CONFIRM_MS = 2000;

/** A single interim this long is accepted immediately — no second-result
 *  confirmation — provided it also opens with a driver sentence-opener (see
 *  DRIVER_SENTENCE_OPENERS / hasDriverSentenceOpener). Without this length
 *  gate, slow interim cadence could delay or drop a genuine interruption
 *  (#barge-window). */
export const INSTANT_GENERIC_BARGE_TOKENS = 5;

/** The confirming interim result must contain at least this many MORE words
 *  than the pending candidate for temporal confirmation to fire.
 *
 *  Why 2? A continuous broadcast-radio stream grows its running transcript by
 *  exactly 1 word per recognizer tick (the recognizer emits the same growing
 *  sentence; each tick appends one word). A value of 1 would trivially let
 *  the radio monologue slip through: {pending=5 words} + {next=6 words} = +1
 *  satisfies growth AND continuity. Requiring ≥2 new words means the
 *  single-word-at-a-time radio stream can never confirm, while genuine driver
 *  speech (which typically arrives 2-4 words at a time at real interim cadence)
 *  still barges in quickly.
 *
 *  Residual risk: a radio stream that grows by ≥2 words per interim (e.g. the
 *  on-device recognizer groups two words per tick) can still confirm. This is
 *  lower probability and lower volume than the +1 case; it is accepted as a
 *  known residual and documented in bargeInAmbient.test.ts.
 *
 *  Mitigations investigated for the ≥2-word residual (task-1193) and REJECTED
 *  — both regress legitimate driver talk-over:
 *
 *  1. Relative-growth cap (require new words ≥ 33% of the pending candidate,
 *     not just ≥2 absolute): the residual radio case is pending=5 words +2
 *     new (40%) — it PASSES a 33% cap. Genuine driver confirmations in the
 *     cadence suites arrive with pending=5-7 words and exactly +2 new words
 *     ("let me ask you something" → "…something real quick", "take me
 *     somewhere else for dinner" → "…dinner tonight please"). Any cap steep
 *     enough to block pending=5 +2 radio necessarily blocks those driver
 *     confirmations too — the growth profiles are textually identical.
 *
 *  2. Tightening CONFIRM_CONTINUITY_THRESHOLD: a cumulative radio stream
 *     keeps 100% of the pending words (continuity = 1.0), so NO threshold
 *     value can ever block it. Raising it only punishes drivers whose
 *     recognizer rewrites earlier words mid-utterance (the exact case the
 *     order-insensitive check exists for).
 *
 *  Conclusion: the ≥2-word-per-tick radio stream is textually
 *  indistinguishable from a driver continuing a sentence at real interim
 *  cadence; further mitigation needs a non-text signal (e.g. speaker
 *  direction / VAD energy), not gate tuning. The residual stands.
 *
 *  Quiet / slow driver fix (task-1196): a driver who speaks one word at a
 *  time is also blocked by this gate — each +1 step re-arms the candidate
 *  without satisfying ≥2. The fix: when the candidate first armed at the
 *  minimum word count (MIN_GENERIC_BARGE_TOKENS = 3, i.e. fewer than
 *  INSTANT_GENERIC_BARGE_TOKENS - 1 = 4 words), lower the effective
 *  threshold to 1 for that candidate's lifetime. A 3-word first arm is
 *  already a substantial utterance past the noise floor; a single new word
 *  is enough to confirm genuine driver speech. Radio streams arm at 5+ words
 *  (well above 4) and therefore keep the full ≥2-word gate. */
export const MIN_TEMPORAL_WORD_GROWTH = 2;

/**
 * Words that are essentially impossible to see at the START of a broadcast
 * radio or podcast sentence, but are very common as the FIRST word of a
 * driver utterance directed at a navigation app.
 *
 * The guard is deliberately narrow — only the first token is checked — so
 * words like "we", "can", "go", "back", "home", "would", etc. that appear
 * freely mid-sentence in radio speech do NOT trigger the instant path.
 *
 * - `i`         — first-person singular; radio almost never opens with "I"
 *                 in third-person narrative (where "we" is common, "I" is not)
 * - `hey`       — direct device address; extremely rare as a broadcast opener
 * - `navigate`  — pure nav-app command; effectively zero probability in radio
 * - `reroute`   — pure nav-app command; effectively zero probability in radio
 * - `cancel`    — pure nav-app command; effectively zero probability in radio
 *
 * Anything NOT starting with one of these falls through to temporal
 * confirmation (≤2 s at real interim cadence), so genuine driver speech like
 * "take me to Starbucks" or "could we go another way" still barges — just
 * slightly later, within the existing GENERIC_BARGE_CONFIRM_MS window.
 */
export const DRIVER_SENTENCE_OPENERS = new Set([
  'i',
  'hey',
  'navigate',
  'reroute',
  'cancel',
]);

/**
 * True when `tokens[0]` is a driver-directed sentence opener — i.e. the
 * transcript begins with a word that is essentially impossible to see at the
 * start of a broadcast radio fragment. Used on the instant-accept path to
 * distinguish "I want to take the highway" from "the reporter said we can
 * expect rain."
 */
export function hasDriverSentenceOpener(tokens: string[]): boolean {
  return tokens.length > 0 && DRIVER_SENTENCE_OPENERS.has(tokens[0]!);
}

/** For a confirming second interim to count, at least this fraction of the
 *  pending candidate's words must reappear in it — the driver kept the same
 *  sentence going, the recognizer merely refined it. Two UNRELATED fragments
 *  (radio scan, passing chatter) must never combine into a confirmation. */
export const CONFIRM_CONTINUITY_THRESHOLD = 0.7;

/** True when `next` looks like a cumulative extension of `pending`: most of
 *  the pending words reappear (order-insensitive — recognizers rewrite
 *  earlier words mid-utterance, so a strict prefix check would re-break real
 *  interruptions). */
export function continuesUtterance(pending: string[], next: string[]): boolean {
  if (pending.length === 0) return false;
  const nextSet = new Set(next);
  let kept = 0;
  for (const t of pending) {
    if (nextSet.has(t)) kept++;
  }
  return kept / pending.length >= CONFIRM_CONTINUITY_THRESHOLD;
}

export interface BargeConfirmer {
  /**
   * Offer an interim transcript. Returns true when playback should stop NOW:
   *  - 'command' class → instantly true (stop/quiet must never be delayed);
   *  - 'generic' class → true only on a SECOND generic result that arrives
   *    within GENERIC_BARGE_CONFIRM_MS of the pending candidate AND shows the
   *    transcript still growing (more words) — i.e. the driver is really
   *    talking, not a single spurious fragment.
   */
  offer(heard: string, spokenSoFar: string): boolean;
  /** Forget any pending candidate (recognizer reset / new utterance). */
  reset(): void;
}

/**
 * Temporal confirmation gate for generic (non-command) barges (#false-barge):
 * a single spurious interim fragment must never stop playback; two
 * consecutive results agreeing the driver is speaking must.
 *
 * @param now           Clock source (injectable for tests).
 * @param playbackStartedAt  Wall-clock ms when playback began.  When provided,
 *   STRONG_INTERRUPT_WORDS are silently rejected during the first BARGE_GRACE_MS
 *   of playback so that a notification chime transcribed as "stop" at the very
 *   start of a reply never cuts the companion off.  After the window expires,
 *   genuine driver commands work exactly as before.
 */
export function createGenericBargeConfirmer(
  now: () => number = Date.now,
  playbackStartedAt?: number,
): BargeConfirmer {
  let pendingAt = 0;
  let pendingTokenList: string[] = [];
  /** Word count recorded at the FIRST arm of the current candidate (never
   *  updated on re-arms). Used to determine the effective growth threshold —
   *  see the MIN_TEMPORAL_WORD_GROWTH doc block for the rationale. */
  let firstArmWordCount = 0;
  const clear = () => {
    pendingAt = 0;
    pendingTokenList = [];
    firstArmWordCount = 0;
  };
  return {
    offer(heard: string, spokenSoFar: string): boolean {
      const cls = classifyBarge(heard, spokenSoFar);
      if (cls === 'command') {
        // Grace window: a notification chime transcribed as a STRONG_INTERRUPT_WORD
        // (stop, quiet, pause…) during the first BARGE_GRACE_MS of playback must
        // not silence the companion.  Only the STRONG path is gated here — those
        // words bypass the echo filter, making them the only realistic false-positive
        // from a short chime.  Regular INTERRUPT_WORDS (wait, no, okay…) already
        // pass through the echo filter and are not affected.
        const tokens = normalizeTokens(heard);
        if (
          playbackStartedAt !== undefined &&
          now() - playbackStartedAt < BARGE_GRACE_MS &&
          tokens.length <= 3 &&
          (tokens.some((t) => STRONG_INTERRUPT_WORDS.has(t)) ||
            hasShutUpPhrase(tokens))
        ) {
          return false;
        }
        return true;
      }
      if (cls === 'reject') return false;
      const t = now();
      const tokens = normalizeTokens(heard);
      // A long coherent run is unambiguous driver speech — act immediately.
      // Two conditions must BOTH hold for instant acceptance:
      //  1. Non-empty echo reference: with an empty spoken-text reference
      //     (e.g. rant collection) the echo filter is blind, so instant
      //     acceptance would fire on any 5-word radio fragment (#barge-window
      //     review) — those fall through to temporal confirmation.
      //  2. Driver sentence-opener at position 0: checking that the FIRST
      //     token is in DRIVER_SENTENCE_OPENERS ('i', 'hey', 'navigate',
      //     'reroute', 'cancel') gates the instant path against ambient radio
      //     speech. Broadcast fragments that contain "we", "can", "go", "back",
      //     "home", etc. mid-sentence still slip past a "contains-any" check
      //     ("the reporter said we can expect rain" contains "we" and "can"),
      //     but radio virtually never OPENS a sentence with "I", "hey", or a
      //     pure nav-app command. Transcripts that fail this opener check fall
      //     through to the 2 s temporal-confirm gate — a genuine driver saying
      //     "take me to Starbucks" or "could we go another way" still barges
      //     within ~800 ms at real interim cadence.
      if (
        tokens.length >= INSTANT_GENERIC_BARGE_TOKENS &&
        normalizeTokens(spokenSoFar).length > 0 &&
        hasDriverSentenceOpener(tokens)
      ) {
        clear();
        return true;
      }
      // Check whether a pending candidate can be confirmed or must be re-armed.
      //
      // Three distinct re-arm causes require different firstArmWordCount handling:
      //
      //  A. CONTINUING WITH INSUFFICIENT GROWTH — same utterance still growing,
      //     but not enough new words yet. Keep firstArmWordCount so the effective
      //     threshold is computed against the original arm throughout the utterance.
      //
      //  B. EXPIRED WINDOW — the candidate timed out; this is a fresh utterance.
      //     Reset firstArmWordCount to the current token count.
      //
      //  C. NON-CONTINUING / FIRST ARM — unrelated fragment, or no prior candidate.
      //     Reset firstArmWordCount to the current token count.
      //
      // The effectiveGrowth threshold:
      //   - firstArmWordCount < INSTANT_GENERIC_BARGE_TOKENS - 1 (i.e. = 3):
      //     threshold = 1. A 3-word first arm is already past the noise floor;
      //     quiet drivers who add one word at a time can now confirm.
      //   - firstArmWordCount ≥ 4: threshold = MIN_TEMPORAL_WORD_GROWTH (2),
      //     preserving the +1-per-tick radio-blocking guarantee for transcripts
      //     that first appear at 5+ words — the typical broadcast cadence.
      //
      // RESIDUAL (task-1196): a radio or ambient fragment whose FIRST appearance
      // is exactly 3 words and which then grows +1 coherently also satisfies
      // effectiveGrowth = 1 — text-only signals cannot distinguish it from a
      // quiet driver at that size. This is accepted, documented, and pinned in
      // bargeInAmbient.test.ts (same pattern as the ≥2-word-per-tick residual).
      const hasPending = pendingAt > 0;
      const withinWindow = hasPending && t - pendingAt <= GENERIC_BARGE_CONFIRM_MS;
      const continues = withinWindow && continuesUtterance(pendingTokenList, tokens);

      if (continues) {
        const effectiveGrowth = firstArmWordCount < INSTANT_GENERIC_BARGE_TOKENS - 1
          ? 1
          : MIN_TEMPORAL_WORD_GROWTH;
        if (tokens.length >= pendingTokenList.length + effectiveGrowth) {
          clear();
          return true;
        }
        // Case A: same utterance, not enough growth yet — re-arm, KEEP firstArmWordCount.
        pendingAt = t;
        pendingTokenList = tokens;
        return false;
      }

      // Cases B & C: expired window, non-continuing fragment, or first arm —
      // treat this as the start of a new candidate and reset firstArmWordCount.
      firstArmWordCount = tokens.length;
      pendingAt = t;
      pendingTokenList = tokens;
      return false;
    },
    reset(): void {
      clear();
    },
  };
}
