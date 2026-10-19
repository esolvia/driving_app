/**
 * Unit tests for the avatar session reconnect state machine.
 *
 * The reducer lives in lib/avatarReconnect.ts; tests cover every transition
 * that the hook in map.tsx / AvatarPanel relies on:
 *
 *   - Reconnects when a poll reports the session as dead.
 *   - Attempts at most MAX_RECONNECT_ATTEMPTS before giving up.
 *   - After giving up, enters 'dead' — the hook should fire the offline quip.
 *   - Closing the panel resets to 'idle' immediately (no further attempts).
 *   - Successful reconnect returns to 'polling'.
 *   - Consecutive failures increment the attempt counter and eventually die.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  avatarReconnectReducer,
  isAvatarDead,
  INITIAL_STATE,
  MAX_RECONNECT_ATTEMPTS,
  POLL_ERROR_TOLERANCE,
  AVATAR_OFFLINE_QUIP,
  type ReconnectState,
  type ReconnectEvent,
} from '../lib/avatarReconnect';

// ─── helpers ──────────────────────────────────────────────────────────────────

/** Drive the reducer through a sequence of events and return the final state. */
function drive(events: ReconnectEvent[], start: ReconnectState = INITIAL_STATE): ReconnectState {
  return events.reduce((s, e) => avatarReconnectReducer(s, e), start);
}

const SESSION_A = 'session-aaa';
const SESSION_B = 'session-bbb';

// ─── initial state ────────────────────────────────────────────────────────────

describe('initial state', () => {
  test('starts idle with no session and zero attempts', () => {
    assert.deepEqual(INITIAL_STATE, { phase: 'idle', sessionId: null, attempt: 0 });
  });
});

// ─── open / start polling ─────────────────────────────────────────────────────

describe('open event', () => {
  test('transitions idle → polling with the given sessionId', () => {
    const s = drive([{ type: 'open', sessionId: SESSION_A }]);
    assert.equal(s.phase, 'polling');
    assert.equal(s.sessionId, SESSION_A);
    assert.equal(s.attempt, 0);
  });

  test('replaces an existing polling session with the new one', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'open', sessionId: SESSION_B },
    ]);
    assert.equal(s.sessionId, SESSION_B);
    assert.equal(s.attempt, 0);
  });
});

// ─── poll_alive ───────────────────────────────────────────────────────────────

describe('poll_alive event', () => {
  test('stays in polling when session is confirmed alive', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_alive' },
    ]);
    assert.equal(s.phase, 'polling');
    assert.equal(s.sessionId, SESSION_A);
  });

  test('resets attempt counter to 0 on confirmed-alive poll', () => {
    // Simulate a partial failure count that was somehow left over, then alive.
    const withAttempts: ReconnectState = { phase: 'polling', sessionId: SESSION_A, attempt: 2 };
    const s = avatarReconnectReducer(withAttempts, { type: 'poll_alive' });
    assert.equal(s.attempt, 0);
  });

  test('is a no-op when not in polling phase', () => {
    // Already idle — poll_alive should not change state.
    const s = avatarReconnectReducer(INITIAL_STATE, { type: 'poll_alive' });
    assert.equal(s.phase, 'idle');
  });
});

// ─── poll_dead → reconnect trigger ───────────────────────────────────────────

describe('poll_dead event', () => {
  test('transitions polling → reconnecting on the first dead poll', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
    ]);
    assert.equal(s.phase, 'reconnecting');
    assert.equal(s.attempt, 1);
    // sessionId is preserved so the hook can stop the old server session once
    // a replacement is created — prevents duplicate / zombie streams.
    assert.equal(s.sessionId, SESSION_A);
  });

  test('is a no-op when not in polling phase (e.g. already reconnecting)', () => {
    const reconnecting: ReconnectState = { phase: 'reconnecting', sessionId: null, attempt: 1 };
    const s = avatarReconnectReducer(reconnecting, { type: 'poll_dead' });
    assert.equal(s.phase, 'reconnecting');
    assert.equal(s.attempt, 1);
  });

  test('is a no-op when idle', () => {
    const s = avatarReconnectReducer(INITIAL_STATE, { type: 'poll_dead' });
    assert.equal(s.phase, 'idle');
  });
});

// ─── reconnect_ok ─────────────────────────────────────────────────────────────

describe('reconnect_ok event', () => {
  test('transitions reconnecting → polling with the new sessionId', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
      { type: 'reconnect_ok', sessionId: SESSION_B },
    ]);
    assert.equal(s.phase, 'polling');
    assert.equal(s.sessionId, SESSION_B);
  });

  test('preserves the attempt counter after reconnect (prevents infinite retries)', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
      { type: 'reconnect_ok', sessionId: SESSION_B },
    ]);
    assert.equal(s.attempt, 1);
  });

  test('is a no-op when not reconnecting', () => {
    const polling: ReconnectState = { phase: 'polling', sessionId: SESSION_A, attempt: 0 };
    const s = avatarReconnectReducer(polling, { type: 'reconnect_ok', sessionId: SESSION_B });
    assert.equal(s.phase, 'polling');
    assert.equal(s.sessionId, SESSION_A); // unchanged
  });
});

// ─── reconnect_fail — exhausting the budget ───────────────────────────────────

describe('reconnect_fail event', () => {
  test('increments attempt on each failure', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },       // attempt → 1, phase = reconnecting
      { type: 'reconnect_fail' },  // attempt → 2
    ]);
    assert.equal(s.phase, 'reconnecting');
    assert.equal(s.attempt, 2);
  });

  test(`enters 'dead' after MAX_RECONNECT_ATTEMPTS (${MAX_RECONNECT_ATTEMPTS}) failures`, () => {
    const events: ReconnectEvent[] = [{ type: 'open', sessionId: SESSION_A }, { type: 'poll_dead' }];
    for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i++) {
      events.push({ type: 'reconnect_fail' });
    }
    const s = drive(events);
    assert.equal(s.phase, 'dead');
    assert.equal(s.sessionId, null);
  });

  test('does NOT enter dead before all attempts are used', () => {
    // MAX - 1 failures should still be reconnecting
    const events: ReconnectEvent[] = [{ type: 'open', sessionId: SESSION_A }, { type: 'poll_dead' }];
    for (let i = 0; i < MAX_RECONNECT_ATTEMPTS - 1; i++) {
      events.push({ type: 'reconnect_fail' });
    }
    const s = drive(events);
    assert.equal(s.phase, 'reconnecting');
  });

  test('is a no-op when not in reconnecting phase', () => {
    const s = avatarReconnectReducer(INITIAL_STATE, { type: 'reconnect_fail' });
    assert.equal(s.phase, 'idle');
  });
});

// ─── close — panel dismissed ──────────────────────────────────────────────────

describe('close event', () => {
  test('resets to idle from polling', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'close' },
    ]);
    assert.deepEqual(s, INITIAL_STATE);
  });

  test('resets to idle mid-reconnect (no further attempts)', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
      { type: 'close' },
    ]);
    assert.deepEqual(s, INITIAL_STATE);
  });

  test('events after close are no-ops (machine is idle)', () => {
    const afterClose = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'close' },
    ]);
    // Firing poll_dead after close must NOT trigger a reconnect attempt
    const s = avatarReconnectReducer(afterClose, { type: 'poll_dead' });
    assert.equal(s.phase, 'idle');
  });

  test('resets to idle from dead phase', () => {
    // Fully exhaust attempts, then close — machine should be cleanly idle.
    const events: ReconnectEvent[] = [{ type: 'open', sessionId: SESSION_A }, { type: 'poll_dead' }];
    for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i++) {
      events.push({ type: 'reconnect_fail' });
    }
    events.push({ type: 'close' });
    const s = drive(events);
    assert.deepEqual(s, INITIAL_STATE);
  });
});

// ─── isAvatarDead predicate ───────────────────────────────────────────────────

describe('isAvatarDead()', () => {
  test('returns false for idle', () => {
    assert.equal(isAvatarDead(INITIAL_STATE), false);
  });

  test('returns false for polling', () => {
    const s = drive([{ type: 'open', sessionId: SESSION_A }]);
    assert.equal(isAvatarDead(s), false);
  });

  test('returns false for reconnecting', () => {
    const s = drive([{ type: 'open', sessionId: SESSION_A }, { type: 'poll_dead' }]);
    assert.equal(isAvatarDead(s), false);
  });

  test('returns true only when phase is dead', () => {
    const events: ReconnectEvent[] = [{ type: 'open', sessionId: SESSION_A }, { type: 'poll_dead' }];
    for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i++) {
      events.push({ type: 'reconnect_fail' });
    }
    const s = drive(events);
    assert.equal(isAvatarDead(s), true);
  });
});

// ─── sessionId lifecycle through reconnect ────────────────────────────────────

describe('sessionId preservation through reconnect lifecycle', () => {
  test('sessionId is preserved into reconnecting state (old session can be stopped)', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
    ]);
    assert.equal(s.phase, 'reconnecting');
    assert.equal(s.sessionId, SESSION_A);
  });

  test('sessionId stays on state through consecutive reconnect_fail attempts', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
      { type: 'reconnect_fail' },
    ]);
    // Still reconnecting with attempt incremented; old sessionId still reachable.
    assert.equal(s.phase, 'reconnecting');
    assert.equal(s.sessionId, SESSION_A);
  });

  test('sessionId is null only once the machine reaches dead', () => {
    const events: ReconnectEvent[] = [
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
    ];
    for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i++) {
      events.push({ type: 'reconnect_fail' });
    }
    const s = drive(events);
    assert.equal(s.phase, 'dead');
    assert.equal(s.sessionId, null);
  });

  test('close during reconnecting resets to idle (session cleanup handled by caller)', () => {
    const midReconnect = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },  // → reconnecting, sessionId = SESSION_A
    ]);
    // Caller reads midReconnect.sessionId before closing to stop the old session.
    assert.equal(midReconnect.sessionId, SESSION_A);
    const afterClose = avatarReconnectReducer(midReconnect, { type: 'close' });
    assert.deepEqual(afterClose, INITIAL_STATE);
  });

  test('reconnect_ok replaces sessionId with the new session', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
      { type: 'reconnect_ok', sessionId: SESSION_B },
    ]);
    assert.equal(s.phase, 'polling');
    assert.equal(s.sessionId, SESSION_B);
  });
});

// ─── POLL_ERROR_TOLERANCE constant ───────────────────────────────────────────

describe('POLL_ERROR_TOLERANCE', () => {
  test('is a positive integer', () => {
    assert.ok(
      Number.isInteger(POLL_ERROR_TOLERANCE) && POLL_ERROR_TOLERANCE > 0,
      `expected a positive integer, got ${POLL_ERROR_TOLERANCE}`,
    );
  });

  test('is less than MAX_RECONNECT_ATTEMPTS (streak < budget)', () => {
    assert.ok(
      POLL_ERROR_TOLERANCE < MAX_RECONNECT_ATTEMPTS,
      `POLL_ERROR_TOLERANCE (${POLL_ERROR_TOLERANCE}) should be < MAX_RECONNECT_ATTEMPTS (${MAX_RECONNECT_ATTEMPTS})`,
    );
  });
});

// ─── offline quip constant ────────────────────────────────────────────────────

describe('AVATAR_OFFLINE_QUIP', () => {
  test('is a non-empty string', () => {
    assert.ok(typeof AVATAR_OFFLINE_QUIP === 'string' && AVATAR_OFFLINE_QUIP.length > 0);
  });
});

// ─── offline quip fires exactly once ─────────────────────────────────────────
//
// The hook that drives this reducer should call the quip callback exactly once
// when — and only when — the state machine transitions INTO 'dead'.  We test
// this by simulating the hook's comparison logic:
//
//   if (prev.phase !== 'dead' && next.phase === 'dead') { onOfflineQuip(); }
//
// and counting how many times that condition is true across the full event
// sequence.

describe('offline quip fires exactly once', () => {
  /**
   * Runs every event through the reducer and counts the number of times the
   * phase transitions INTO 'dead' (prev !== dead, next === dead).  A correct
   * hook implementation would fire the quip exactly once per such transition.
   */
  function countDeadTransitions(
    events: ReconnectEvent[],
    start: ReconnectState = INITIAL_STATE,
  ): number {
    let count = 0;
    let state = start;
    for (const event of events) {
      const next = avatarReconnectReducer(state, event);
      if (state.phase !== 'dead' && next.phase === 'dead') {
        count += 1;
      }
      state = next;
    }
    return count;
  }

  test('quip fires exactly once after all MAX_RECONNECT_ATTEMPTS failures', () => {
    const events: ReconnectEvent[] = [
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
    ];
    for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i++) {
      events.push({ type: 'reconnect_fail' });
    }
    assert.equal(
      countDeadTransitions(events),
      1,
      'Expected the dead transition — and therefore the quip — to occur exactly once',
    );
  });

  test('quip is NOT fired when the driver closes the panel before attempts are exhausted', () => {
    // Close mid-reconnect after just one failure (well before MAX_RECONNECT_ATTEMPTS).
    const events: ReconnectEvent[] = [
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
      { type: 'reconnect_fail' }, // one failure — still has budget left
      { type: 'close' },          // driver dismisses panel → resets to idle
    ];
    assert.equal(
      countDeadTransitions(events),
      0,
      'Close before exhausting attempts must suppress the dead transition and the quip',
    );
  });

  test('quip is NOT fired on a successful reconnect', () => {
    const events: ReconnectEvent[] = [
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
      { type: 'reconnect_ok', sessionId: SESSION_B }, // succeeded on first try
      { type: 'poll_alive' },
      { type: 'close' },
    ];
    assert.equal(
      countDeadTransitions(events),
      0,
      'A successful reconnect must never trigger the dead state or the quip',
    );
  });
});

// ─── full round-trip scenario ─────────────────────────────────────────────────

describe('full round-trip: session dies, reconnects, then driver closes panel', () => {
  test('recovers on first reconnect then idles cleanly on close', () => {
    const s = drive([
      { type: 'open', sessionId: SESSION_A },  // panel opens
      { type: 'poll_alive' },                   // 30 s — still alive
      { type: 'poll_alive' },                   // 60 s — still alive
      { type: 'poll_dead' },                    // 90 s — session expired
      { type: 'reconnect_ok', sessionId: SESSION_B }, // reconnect succeeds
      { type: 'poll_alive' },                   // new session alive
      { type: 'close' },                        // driver dismisses panel
    ]);
    assert.deepEqual(s, INITIAL_STATE);
  });

  test('gives up after MAX_RECONNECT_ATTEMPTS consecutive failures', () => {
    const events: ReconnectEvent[] = [
      { type: 'open', sessionId: SESSION_A },
      { type: 'poll_dead' },
    ];
    for (let i = 0; i < MAX_RECONNECT_ATTEMPTS; i++) {
      events.push({ type: 'reconnect_fail' });
    }
    const s = drive(events);
    assert.equal(s.phase, 'dead');
    assert.equal(isAvatarDead(s), true);
  });
});
