/**
 * companionFreqSignal.ts
 *
 * Lightweight single-listener signal: any screen that persists a new
 * frequency_dial value (interview.tsx, interview-review.tsx) broadcasts it
 * here so the mounted map component can immediately cancel a pending idle
 * timer and update its local state — without a full profile reload.
 *
 * Only one subscriber at a time is supported (the active map). Callers may
 * safely emit when no map is mounted; the call is a no-op.
 */

let _listener: ((freq: number) => void) | null = null;

/**
 * Register `cb` as the active frequency-change listener.
 * Returns an unsubscribe function — call it in a useEffect cleanup so the
 * subscription is removed when the component unmounts.
 */
export function onCompanionFreqChange(cb: (freq: number) => void): () => void {
  _listener = cb;
  return () => {
    if (_listener === cb) _listener = null;
  };
}

/**
 * Broadcast a new frequency_dial value to the active map (if any).
 * Safe to call when no map is mounted.
 */
export function emitCompanionFreqChange(freq: number): void {
  _listener?.(freq);
}
