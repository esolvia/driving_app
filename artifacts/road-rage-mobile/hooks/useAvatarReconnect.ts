/**
 * Drives the avatarReconnectReducer state machine with real side-effects.
 *
 *  - While `phase === 'polling'`, polls getAvatarStatus every POLL_INTERVAL_MS.
 *  - Transient network exceptions are tolerated up to POLL_ERROR_TOLERANCE times
 *    in a row before being treated as a dead session (prevents flapping on a
 *    momentary network hiccup).
 *  - An authoritative `alive: false` response fires poll_dead immediately.
 *  - A dead poll transitions to 'reconnecting', which triggers createAvatarSession.
 *    The old sessionId is preserved so the superseded server session can be
 *    stopped once a replacement is ready.
 *  - After MAX_RECONNECT_ATTEMPTS consecutive failures the machine settles to 'dead'
 *    and fires `onOffline` exactly once.
 *  - Calling `close()` immediately resets to 'idle', cancelling any in-flight poll
 *    or reconnect attempt.
 */
import { useReducer, useEffect, useRef, useCallback } from 'react';
import type { MutableRefObject } from 'react';
import {
  avatarReconnectReducer,
  INITIAL_STATE,
  POLL_INTERVAL_MS,
  POLL_ERROR_TOLERANCE,
  type ReconnectPhase,
} from '@/lib/avatarReconnect';
import { getAvatarStatus, createAvatarSession, stopAvatarSession } from '@/lib/avatarApi';

interface UseAvatarReconnectOptions {
  /**
   * Called exactly once when the state machine settles to 'dead' (all
   * reconnect attempts exhausted).  Use it to fire the AVATAR_OFFLINE_QUIP.
   */
  onOffline: () => void;
  /**
   * Called whenever a successful reconnect produces a new session, so the
   * caller can swap the viewerUrl displayed in the AvatarPanel.
   */
  onSessionUpdate: (viewerUrl: string, sessionId: string) => void;
  /**
   * Ref to the concrete avatar id resolved at session-open time.
   * The reconnect loop reads the current value so it always restores the
   * same face — not the server default.
   */
  avatarIdRef: MutableRefObject<string>;
}

interface UseAvatarReconnectReturn {
  /** Current phase of the reconnect state machine. */
  phase: ReconnectPhase;
  /**
   * Active session ID, or null when idle / dead.
   * Preserved through the 'reconnecting' phase so callers can stop
   * the superseded session on close.
   */
  sessionId: string | null;
  /**
   * Call after the initial createAvatarSession succeeds.
   * Starts the poll loop.
   */
  open: (sessionId: string) => void;
  /**
   * Call when the user closes the panel.
   * Immediately stops polling / reconnecting.
   */
  close: () => void;
}

export function useAvatarReconnect({
  onOffline,
  onSessionUpdate,
  avatarIdRef,
}: UseAvatarReconnectOptions): UseAvatarReconnectReturn {
  const [state, dispatch] = useReducer(avatarReconnectReducer, INITIAL_STATE);

  // Keep callbacks in refs so effects don't need them as dependencies.
  const onOfflineRef = useRef(onOffline);
  onOfflineRef.current = onOffline;
  const onSessionUpdateRef = useRef(onSessionUpdate);
  onSessionUpdateRef.current = onSessionUpdate;

  // Guard: fire the offline quip only once per lifecycle (reset on open).
  const offlineFiredRef = useRef(false);

  // Consecutive poll *exception* streak — resets on any successful response.
  // Only dispatches poll_dead once the streak reaches POLL_ERROR_TOLERANCE,
  // so a transient network error doesn't immediately trigger a reconnect.
  const pollErrorStreakRef = useRef(0);

  const open = useCallback((sessionId: string) => {
    offlineFiredRef.current = false;
    pollErrorStreakRef.current = 0;
    dispatch({ type: 'open', sessionId });
  }, []);

  const close = useCallback(() => {
    dispatch({ type: 'close' });
  }, []);

  // ── Poll loop ────────────────────────────────────────────────────────────
  // Runs only while phase === 'polling'. The interval is cleared automatically
  // when the phase changes (close / poll_dead).
  useEffect(() => {
    if (state.phase !== 'polling' || !state.sessionId) return;
    const currentSessionId = state.sessionId;

    const id = setInterval(async () => {
      try {
        const alive = await getAvatarStatus(currentSessionId);
        pollErrorStreakRef.current = 0; // reset streak on any valid response
        dispatch(alive ? { type: 'poll_alive' } : { type: 'poll_dead' });
      } catch {
        pollErrorStreakRef.current += 1;
        // Only treat as dead after POLL_ERROR_TOLERANCE consecutive exceptions.
        if (pollErrorStreakRef.current >= POLL_ERROR_TOLERANCE) {
          pollErrorStreakRef.current = 0;
          dispatch({ type: 'poll_dead' });
        }
      }
    }, POLL_INTERVAL_MS);

    return () => clearInterval(id);
  }, [state.phase, state.sessionId]);

  // ── Reconnect attempt ────────────────────────────────────────────────────
  // Runs every time the machine enters 'reconnecting' (including when
  // reconnect_fail increments `attempt` and stays in 'reconnecting').
  // The old sessionId is preserved in state so we can stop it once a new
  // session is ready, preventing duplicate server-side streams.
  useEffect(() => {
    if (state.phase !== 'reconnecting') return;
    let cancelled = false;
    const oldSessionId = state.sessionId; // preserved by poll_dead transition

    (async () => {
      try {
        const session = await createAvatarSession(avatarIdRef.current);
        if (cancelled) return;
        // Stop the old server session before switching to the new one.
        if (oldSessionId) stopAvatarSession(oldSessionId).catch(() => {});
        onSessionUpdateRef.current(session.viewerUrl, session.sessionId);
        dispatch({ type: 'reconnect_ok', sessionId: session.sessionId });
      } catch {
        if (!cancelled) dispatch({ type: 'reconnect_fail' });
      }
    })();

    return () => {
      cancelled = true;
    };
    // `state.attempt` changes each time reconnect_fail fires, re-triggering
    // this effect for the next attempt while phase stays 'reconnecting'.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.phase, state.attempt]);

  // ── Dead notification ────────────────────────────────────────────────────
  // Fire the offline quip exactly once when the machine settles to 'dead'.
  useEffect(() => {
    if (state.phase === 'dead' && !offlineFiredRef.current) {
      offlineFiredRef.current = true;
      onOfflineRef.current();
    }
  }, [state.phase]);

  return { phase: state.phase, sessionId: state.sessionId, open, close };
}
