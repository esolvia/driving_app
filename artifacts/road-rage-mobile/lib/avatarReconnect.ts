/**
 * Pure state machine for the avatar session reconnect flow.
 *
 * The hook in map.tsx (or AvatarPanel) drives this reducer:
 *   - Poll POST /api/avatar/status every 30 s while a session is active.
 *   - On a dead/expired status, attempt to re-create the session (max 3 times).
 *   - After MAX_RECONNECT_ATTEMPTS failures, settle into 'dead' and fire
 *     the "Avatar offline" quip so the driver knows she's gone.
 *   - Closing the panel immediately resets to 'idle' — no more polling or
 *     reconnect attempts.
 *
 * Being a plain reducer with no side-effects makes it trivially testable.
 */

export const MAX_RECONNECT_ATTEMPTS = 3;
export const POLL_INTERVAL_MS = 30_000;
/**
 * How many consecutive poll *exceptions* (network failures) must occur before
 * treating them as a dead session.  A single network hiccup should not trigger
 * a full reconnect; an authoritative `alive: false` still fires immediately.
 */
export const POLL_ERROR_TOLERANCE = 2;
export const AVATAR_OFFLINE_QUIP =
  "Voice connection lost — I'll keep trying to reconnect.";

export type ReconnectPhase = 'idle' | 'polling' | 'reconnecting' | 'dead';

export interface ReconnectState {
  /** Current phase of the reconnect state machine. */
  phase: ReconnectPhase;
  /** Active session ID, or null when there is no live session. */
  sessionId: string | null;
  /**
   * How many reconnect attempts have been made since the last confirmed-alive
   * poll.  Resets to 0 on `poll_alive`.
   */
  attempt: number;
}

export type ReconnectEvent =
  /** User opened the avatar panel and a new session was created. */
  | { type: 'open'; sessionId: string }
  /** User closed / dismissed the avatar panel. */
  | { type: 'close' }
  /** Status poll confirmed the session is still alive. */
  | { type: 'poll_alive' }
  /** Status poll reported the session has expired or is unknown. */
  | { type: 'poll_dead' }
  /** A reconnect attempt succeeded and a new session is ready. */
  | { type: 'reconnect_ok'; sessionId: string }
  /** A reconnect attempt failed (network error or server rejected it). */
  | { type: 'reconnect_fail' };

export const INITIAL_STATE: ReconnectState = {
  phase: 'idle',
  sessionId: null,
  attempt: 0,
};

/**
 * Pure reducer.  Always returns a new state object (or the same reference when
 * nothing changed) — never mutates the input.
 */
export function avatarReconnectReducer(
  state: ReconnectState,
  event: ReconnectEvent,
): ReconnectState {
  switch (event.type) {
    case 'open':
      return { phase: 'polling', sessionId: event.sessionId, attempt: 0 };

    case 'close':
      // Panel dismissed — stop everything regardless of current phase.
      return { ...INITIAL_STATE };

    case 'poll_alive':
      if (state.phase !== 'polling') return state;
      // Confirmed alive — reset attempt counter so a future gap doesn't carry
      // over a partial count.
      return { ...state, attempt: 0 };

    case 'poll_dead': {
      if (state.phase !== 'polling') return state;
      const nextAttempt = state.attempt + 1;
      if (nextAttempt > MAX_RECONNECT_ATTEMPTS) {
        // All attempts exhausted before we even started — shouldn't normally
        // happen but guard it anyway.
        return { phase: 'dead', sessionId: null, attempt: state.attempt };
      }
      // Preserve sessionId so the hook can stop the old server session once a
      // replacement is created (prevents duplicate / zombie streams).
      return { phase: 'reconnecting', sessionId: state.sessionId, attempt: nextAttempt };
    }

    case 'reconnect_ok':
      if (state.phase !== 'reconnecting') return state;
      // Reconnected — go back to polling, keeping the attempt counter so a
      // repeated flap doesn't get unlimited retries within one poll window.
      return { phase: 'polling', sessionId: event.sessionId, attempt: state.attempt };

    case 'reconnect_fail': {
      if (state.phase !== 'reconnecting') return state;
      if (state.attempt >= MAX_RECONNECT_ATTEMPTS) {
        return { phase: 'dead', sessionId: null, attempt: state.attempt };
      }
      // Increment and try again (the hook schedules the next attempt).
      return { ...state, attempt: state.attempt + 1 };
    }

    default:
      return state;
  }
}

/** Convenience predicate — true when no further reconnect will be attempted. */
export function isAvatarDead(state: ReconnectState): boolean {
  return state.phase === 'dead';
}
