/**
 * Speech queue — serialises TTS playback so two lines never overlap.
 *
 * Extracted from ChatPanel so the queue logic can be unit-tested
 * independently of React hooks or the audio worklet.
 *
 * Generation counter: each clearSpeech() bumps `generation`. Any in-flight
 * processQueue invocation captures its own generation at entry and skips the
 * drain step in its finally block when the generation has moved on, preventing
 * a stale completion from restarting playback after a clear.
 *
 * TTL: each item carries an `enqueuedAt` timestamp. Items older than the
 * active TTL are silently dropped at dequeue time so a quip triggered by a
 * 3-minute-old event never plays while the driver has moved on.
 *
 * The TTL is rage-level-aware: calmer drivers get gentler, less time-sensitive
 * commentary, so a longer grace period feels natural; at peak rage stale lines
 * go irrelevant fast, so the window is tighter. See SPEECH_TTL_BY_RAGE_LEVEL.
 */

import type { RageLevel } from './insults';

export const MAX_QUEUED = 2;

/**
 * How long a queued item may wait before it is considered stale and dropped,
 * per rage level: calm (1) → 30 s, normal (2) → 15 s, rage (3) → 8 s.
 */
export const SPEECH_TTL_BY_RAGE_LEVEL: Record<RageLevel, number> = {
  1: 30_000, // calm — commentary is gentle and not time-sensitive
  2: 15_000, // normal — the previous fixed default
  3: 8_000,  // rage — stale outbursts feel wrong even a few seconds late
};

/** Default TTL when no rage level is supplied (the old fixed behaviour). */
export const DEFAULT_SPEECH_TTL_MS = SPEECH_TTL_BY_RAGE_LEVEL[2];

export type SpeechQueueItem = { text: string; fallbackText?: string; enqueuedAt: number };

/**
 * Async function that speaks a single line.  Returns true when audio was
 * actually produced, false when it fell back silently.
 */
export type SpeakFn = (text: string, fallbackText?: string) => Promise<boolean>;

export interface SpeechQueueHandle {
  /**
   * Enqueue a line for playback.  Lines play in arrival order; the
   * queue is capped at MAX_QUEUED pending items — the oldest pending item
   * is dropped when the cap is exceeded so stale insults don't pile up.
   */
  speakLine(text: string, fallbackText?: string): void;

  /**
   * Empty the queue and reset the mutex so the next speakLine can play
   * immediately.  Bumps the internal generation counter so any in-flight
   * speak call's finally-block drain is skipped — preventing overlap.
   * Callers are responsible for stopping active hardware playback
   * (e.g. `playback.clear()`) separately. The optional queue cancellation
   * callback runs first, allowing callers to cancel in-flight network work.
   */
  clearSpeech(): void;

  /** Pending items — do not mutate directly; exposed for testing only. */
  readonly queue: SpeechQueueItem[];
  /** True while a line is actively being spoken; for testing only. */
  readonly isSpeaking: boolean;
  /** Monotonically increasing; bumped on every clearSpeech. For testing only. */
  readonly generation: number;
}

/**
 * @param speak - async function that voices a single line
 * @param ttlMs - stale cutoff in ms, or a getter returning the currently
 *   active TTL (e.g. derived from the driver's effective rage level). The
 *   getter is evaluated at dequeue time so mid-drive rage escalation applies
 *   to already-queued items too.
 * @param cancelInFlight - optional synchronous cancellation callback for the
 *   active speak request, such as aborting its HTTP stream.
 */
export function createSpeechQueue(
  speak: SpeakFn,
  ttlMs: number | (() => number) = DEFAULT_SPEECH_TTL_MS,
  cancelInFlight?: () => void,
): SpeechQueueHandle {
  const queue: SpeechQueueItem[] = [];
  let isSpeaking = false;
  let generation = 0;
  const getTtlMs = typeof ttlMs === 'function' ? ttlMs : () => ttlMs;

  async function processQueue(): Promise<void> {
    if (isSpeaking) return;
    // Capture before dequeuing too: a stale-item drain can be invalidated by
    // clearSpeech() before it recurses into the next pending item.
    const myGeneration = generation;
    const item = queue.shift();
    if (!item) return;

    // Drop stale items: if the event that triggered this quip happened more
    // than the active TTL ago the driver has already moved on — skip silently.
    const activeTtlMs = getTtlMs();
    const ageMs = Date.now() - item.enqueuedAt;
    if (ageMs > activeTtlMs) {
      console.debug(`[speech-queue] dropped stale item (age ${ageMs}ms > TTL ${activeTtlMs}ms): "${item.text.slice(0, 40)}…"`);
      // Keep draining — later items might still be fresh.
      if (generation === myGeneration && queue.length > 0) {
        void processQueue();
      }
      return;
    }

    isSpeaking = true;
    try {
      await speak(item.text, item.fallbackText);
    } finally {
      // Only continue draining if clearSpeech hasn't been called since we started.
      // A newer invocation may be speaking after clearSpeech reset the mutex;
      // an older completion must not clear that newer invocation's mutex.
      if (generation === myGeneration) {
        isSpeaking = false;
        if (queue.length > 0) {
          void processQueue();
        }
      }
    }
  }

  return {
    speakLine(text: string, fallbackText?: string): void {
      if (queue.length >= MAX_QUEUED) {
        queue.shift(); // drop the oldest pending item
      }
      queue.push({ text, fallbackText, enqueuedAt: Date.now() });
      void processQueue();
    },

    clearSpeech(): void {
      cancelInFlight?.();
      generation++;          // invalidate any in-flight processQueue drain
      queue.length = 0;
      isSpeaking = false;
    },

    get queue() { return queue; },
    get isSpeaking() { return isSpeaking; },
    get generation() { return generation; },
  };
}
