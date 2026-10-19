/**
 * Pure voice-session state machine — claim / cancel / release.
 *
 * Extracted from map.tsx so it can be driven by behavioural unit tests
 * without a React render context. The machine tracks two boolean flags:
 *
 *   busy      — the mic channel is owned by an active turn
 *   cancelled — a tap-to-hush or screen unmount arrived; all async
 *               steps that check this flag must abort without reopening
 *               the mic
 *
 * Design rules
 * ────────────
 * • claim()       — atomic "check + acquire". Returns true when the
 *                   channel was free and now owned by the caller.
 *                   Returns false (no-op) if another turn already owns it.
 * • release()     — always called from a finally block; frees the channel
 *                   even if the session was cancelled mid-way.
 * • cancel()      — signals tap-to-hush or unmount. Does NOT release the
 *                   channel — the owning turn's finally must still call
 *                   release() so the busy flag is cleared.
 * • resetCancel() — clears the cancel flag at the start of a fresh
 *                   session. Must be called AFTER a successful claim()
 *                   so a hushed-but-still-live session can't have its
 *                   flag cleared by the incoming session.
 *
 * No @/ aliases — safe to import in esbuild test bundles without
 * triggering the react-native Flow syntax crash.
 *
 * See .agents/memory/esbuild-test-alias-bundling.md for the constraint.
 */

export interface VoiceSession {
  /** True while a voice turn owns the channel. */
  busy: boolean;
  /** True after cancel(); cleared by resetCancel() at the next session start. */
  cancelled: boolean;
  /**
   * Attempt to acquire the channel.
   * Returns true and sets busy=true when the channel was free.
   * Returns false without any state change when already busy.
   */
  claim(): boolean;
  /** Release the channel. Always call from a finally block. */
  release(): void;
  /** Signal tap-to-hush or screen unmount. Does NOT release the channel. */
  cancel(): void;
  /**
   * Clear the cancel flag for a fresh session.
   * Must be called AFTER a successful claim() — see design rules above.
   */
  resetCancel(): void;
}

export function createVoiceSession(): VoiceSession {
  const s: VoiceSession = {
    busy: false,
    cancelled: false,
    claim() {
      if (s.busy) return false;
      s.busy = true;
      return true;
    },
    release() {
      s.busy = false;
    },
    cancel() {
      s.cancelled = true;
    },
    resetCancel() {
      s.cancelled = false;
    },
  };
  return s;
}
