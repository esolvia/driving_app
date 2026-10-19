/**
 * Pure helpers for the RagingModal rant flow.
 *
 * Extracted so tests can exercise transcript normalisation, SSE parsing,
 * and buffer splitting without mounting a React component or hitting OpenAI.
 */

/** Fallback sent when the driver's clip contained no speech. */
export const EMPTY_RANT_FALLBACK = 'someone just completely ruined my drive';

/**
 * If the raw transcript is blank / whitespace-only, substitute the fallback
 * phrase so the rant endpoint always receives a meaningful prompt.
 */
export function normalizeRantTranscript(raw: string): string {
  return raw.trim() ? raw : EMPTY_RANT_FALLBACK;
}

/** Shape of every JSON message in the rant SSE stream. */
export type RantSseMessage = {
  type?: string;
  data?: string;
  done?: boolean;
  error?: boolean;
};

/**
 * Parse a single SSE `data:` line into a structured message.
 * Returns null for non-data lines or malformed JSON.
 */
export function parseRantSsePart(part: string): RantSseMessage | null {
  if (!part.startsWith('data: ')) return null;
  try {
    return JSON.parse(part.slice(6)) as RantSseMessage;
  } catch {
    return null;
  }
}

/**
 * Split a raw SSE buffer on the `\n\n` double-newline separator.
 * Returns completed parts and the leftover partial chunk.
 */
export function splitSseBuffer(buf: string): { parts: string[]; remainder: string } {
  const chunks = buf.split('\n\n');
  const remainder = chunks.pop() ?? '';
  return { parts: chunks, remainder };
}

/**
 * Await `collector.play()` and, only after it fully resolves, call `onClose`.
 * Any rejection from `play()` is re-thrown so the caller's catch block can
 * transition the UI to the error state.
 *
 * Extracted from RagingModal.processRecording so tests can verify ordering
 * without mounting a React component.
 */
/**
 * Double-play race guard state, keyed on the onClose callback identity.
 *
 * If the driver taps Retry twice quickly, two concurrent finaliseRant calls
 * can both resolve — without a guard each would call onClose, dismissing the
 * modal twice and racing React state. The guard tracks how many calls sharing
 * the same onClose are in flight and whether one of them has already closed;
 * only the first settled call wins.
 *
 * State is scoped to the concurrent batch: once every in-flight call for a
 * given onClose settles, the entry is deleted. A later, separate rant session
 * that reuses a stable (memoized) onClose closure is therefore unaffected.
 */
const inflightByOnClose = new WeakMap<() => void, { pending: number; closed: boolean }>();
export async function finaliseRant(
  collector: { play(): Promise<unknown> },
  onClose: () => void,
  isMounted: () => boolean,
): Promise<void> {
  let entry = inflightByOnClose.get(onClose);
  if (!entry) {
    entry = { pending: 0, closed: false };
    inflightByOnClose.set(onClose, entry);
  }
  entry.pending += 1;

  try {
    await collector.play();      // must finish before we dismiss the modal
    if (isMounted() && !entry.closed) {
      entry.closed = true;
      onClose();
    }
  } finally {
    entry.pending -= 1;
    // Batch fully settled — clear so a future rant session can close again.
    if (entry.pending === 0) inflightByOnClose.delete(onClose);
  }
}


/**
 * Single-flight gate for the rant flow.
 *
 * A second rant must not start while one is still in flight (e.g. the driver
 * taps the rant button again while finaliseRant is still awaiting play()).
 * Two concurrent flows would race on onClose — a double-dismiss or ghost
 * audio playback.
 *
 * Usage (RagingModal):
 *   if (!gate.begin()) return;   // second tap is a no-op
 *   try { ...record/rant/play... } finally { gate.end(); }
 */
export interface RantGate {
  /** Returns true and locks the gate if no rant is in flight; false otherwise. */
  begin(): boolean;
  /** Releases the gate. Safe to call in a finally block. */
  end(): void;
  /** True while a rant flow is in flight. */
  isActive(): boolean;
}

export function createRantGate(): RantGate {
  let active = false;
  return {
    begin() {
      if (active) return false;
      active = true;
      return true;
    },
    end() {
      active = false;
    },
    isActive() {
      return active;
    },
  };
}

/**
 * Consume an array of raw SSE parts and return the audio base64 chunks
 * collected, plus flags for whether a `done`, `error`, or `tts_unavailable`
 * sentinel was seen.
 *
 * `ttsUnavailable` is set when the server emits `{ type: "tts_unavailable" }`,
 * meaning the TTS provider (Murf Falcon 2) failed. No audio chunks will follow.
 */
export function collectRantChunks(parts: string[]): {
  audioChunks: string[];
  done: boolean;
  error: boolean;
  ttsUnavailable: boolean;
} {
  const audioChunks: string[] = [];
  let done = false;
  let error = false;
  let ttsUnavailable = false;

  for (const part of parts) {
    const msg = parseRantSsePart(part);
    if (!msg) continue;
    if (msg.error) { error = true; break; }
    if (msg.type === 'tts_unavailable') { ttsUnavailable = true; done = true; break; }
    if (msg.done) { done = true; break; }
    if (msg.type === 'audio' && msg.data) audioChunks.push(msg.data);
  }

  return { audioChunks, done, error, ttsUnavailable };
}
