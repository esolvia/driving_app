/**
 * Tiny in-app voice pipeline debug log. The wake loop and voice-turn code log
 * one-line events here; map.tsx shows the last few lines in an overlay when
 * the driver long-presses the mic chip. Pure TS, no React/Expo imports, so it
 * is unit-testable and safe to import from lib/ and hooks/.
 */

export interface VoiceDebugEvent {
  at: number; // Date.now()
  line: string;
}

// Enough history to cover a whole reply + interruption attempt when the
// driver shares the log for remote diagnosis (#share-voice-log). The overlay
// only renders the last few; the full buffer exists for sharing.
const MAX_EVENTS = 40;

/**
 * Patterns whose matching lines are always retained in a separate pinned slot
 * and guaranteed to appear in every exported snapshot regardless of how many
 * other events have been logged since.  These are the primary barge-in
 * diagnostics that support needs to confirm the recogniser actually started
 * (#barge-in).  Each pattern pins at most one entry (the most recent match);
 * pinned entries are also written into the normal rolling buffer so the
 * chronological context is intact for lines that arrive before the buffer
 * fills.
 */
const PINNED_PATTERNS: RegExp[] = [
  /^barge-in listening/,
  /^barge-in accepted/,
  /^barge-in command/,
];

function matchesPinnedPattern(line: string): RegExp | undefined {
  return PINNED_PATTERNS.find((p) => p.test(line));
}

const events: VoiceDebugEvent[] = [];
// One pinned slot per PINNED_PATTERNS entry (index-aligned).
const pinnedByPattern: (VoiceDebugEvent | undefined)[] = PINNED_PATTERNS.map(
  () => undefined,
);
const listeners = new Set<(events: VoiceDebugEvent[]) => void>();

/**
 * Build the exported snapshot: the rolling buffer, plus any pinned events that
 * were rotated out, merged back in chronological order.
 */
function buildSnapshot(): VoiceDebugEvent[] {
  const eventsSet = new Set<VoiceDebugEvent>(events);
  const extra = pinnedByPattern.filter(
    (e): e is VoiceDebugEvent => e !== undefined && !eventsSet.has(e),
  );
  if (extra.length === 0) return [...events];
  return [...events, ...extra].sort((a, b) => a.at - b.at);
}

/** Append a one-line event ("wake: clip peak=-32dB 1.8s"). */
export function voiceDebugLog(line: string): void {
  const event: VoiceDebugEvent = { at: Date.now(), line };
  events.push(event);
  if (events.length > MAX_EVENTS) events.splice(0, events.length - MAX_EVENTS);

  // Pin barge-in diagnostic lines so they survive buffer rotation.
  const pattern = matchesPinnedPattern(line);
  if (pattern !== undefined) {
    const idx = PINNED_PATTERNS.indexOf(pattern);
    pinnedByPattern[idx] = event;
  }

  const snapshot = buildSnapshot();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch {
      // listener errors must never break the voice pipeline
    }
  }
}

// ── Turn timing (#reply-latency) ─────────────────────────────────────────────
// Stage timestamps for one voice turn, anchored at the moment end-of-speech
// was detected (t0 = driver finished talking). Each mark logs both the total
// elapsed time and the delta since the previous stage, so the overlay (and
// console) prove exactly where reply latency goes:
//   t+0ms end-of-speech → clip-ready → transcript → ai-request →
//   first-text → first-audio → audible
let turnT0 = 0;
let turnLast = 0;

/** Anchor t0 for a new voice turn (call the instant end-of-speech fires). */
export function voiceTurnTimingStart(label = 'end-of-speech'): void {
  turnT0 = turnLast = Date.now();
  voiceDebugLog(`t+0ms ${label}`);
}

/** Log one pipeline stage relative to the current turn's t0. No-op when no
 *  turn is active, so lib code can call it unconditionally. */
export function voiceTurnTimingMark(stage: string): void {
  if (!turnT0) return;
  const now = Date.now();
  voiceDebugLog(`t+${now - turnT0}ms ${stage} (+${now - turnLast}ms)`);
  turnLast = now;
}

/** Subscribe to log updates. Returns an unsubscribe function. */
export function subscribeVoiceDebug(
  fn: (events: VoiceDebugEvent[]) => void,
): () => void {
  listeners.add(fn);
  fn(buildSnapshot());
  return () => {
    listeners.delete(fn);
  };
}

/** Current snapshot (for tests). */
export function getVoiceDebugEvents(): VoiceDebugEvent[] {
  return buildSnapshot();
}

/**
 * Reset all state — for use in tests only.
 * @internal
 */
export function _resetVoiceDebugForTest(): void {
  events.splice(0);
  for (let i = 0; i < pinnedByPattern.length; i++) {
    pinnedByPattern[i] = undefined;
  }
  listeners.clear();
  turnT0 = 0;
  turnLast = 0;
}
