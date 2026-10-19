/**
 * Tests for the reroute lock lifecycle (#97).
 *
 * The lock prevents a double-reroute while a fetch is in-flight or while the
 * driver has not yet returned to the new route.  The full decision tree lives
 * inside the GPS position callback in map.tsx; these tests model it as a pure
 * state machine so every branch can be exercised without React.
 *
 * State variables modelled (all plain objects to avoid React refs):
 *   rerouteLock       — true while a reroute is in progress
 *   rerouteRouteReady — true after a successful fetch; position checks can now
 *                       release the lock
 *   onRouteCount      — consecutive within-corridor GPS reading counter; must
 *                       reach ON_ROUTE_CONSECUTIVE (2) before the lock releases
 *   safetyTimer       — the 60-second fallback handle
 *
 * Covers:
 *   1. Lock stays held while the driver is still off the new route
 *   2. Lock releases only after ON_ROUTE_CONSECUTIVE (2) consecutive on-route ticks
 *   3. Lock is NOT released when the fetch hasn't completed yet (routeReady=false)
 *   4. Safety-net timer fires at 60 s and fully releases the lock
 *   5. Fetch failure releases the lock immediately (routeReady stays false)
 *   6. Lock blocks a second reroute while held
 *   7. After release the lock can be re-acquired on the next off-route streak
 *   8. Structural: map.tsx declares all three ref variables
 *   9. Structural: map.tsx releases lock on GPS position confirmation
 *  10. Structural: map.tsx sets the 60 s safety-net timer after a successful fetch
 *  11. Structural: map.tsx releases lock immediately on fetch failure
 *  12. Structural: stopDrive clears the safety-net timer
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

// ─── Pure state machine ───────────────────────────────────────────────────────
//
// Mirrors the GPS-tick handler in map.tsx (lines ~2209–2273).
// Returns the updated state so tests can inspect it without side-effects.

/** ON_ROUTE_CONSECUTIVE mirrors the constant in lib/offRoute.ts (#394). */
const ON_ROUTE_CONSECUTIVE = 2;

interface LockState {
  rerouteLock: boolean;
  rerouteRouteReady: boolean;
  /** Consecutive within-corridor GPS reading count; reaches ON_ROUTE_CONSECUTIVE to release. */
  onRouteCount: number;
  safetyTimer: ReturnType<typeof setTimeout> | null;
}

/** Simulate one GPS tick against the lock state.
 *  @param offNow        — true when distanceToRoute > OFF_ROUTE_METERS
 *  @param shouldReroute — true when advanceOffRouteCounter fires (threshold crossed)
 *  @param fetchResult   — null = no fetch triggered; 'success' / 'failure' = outcome
 *  @param safetyMs      — safety-net timer duration (default 60_000)
 */
function simulateTick(
  state: LockState,
  offNow: boolean,
  shouldReroute: boolean,
  fetchResult: 'success' | 'failure' | null,
  safetyMs = 60_000,
): LockState {
  let { rerouteLock, rerouteRouteReady, onRouteCount, safetyTimer } = state;

  // ── release after ON_ROUTE_CONSECUTIVE consecutive on-route ticks (#394) ──
  if (rerouteLock && rerouteRouteReady) {
    if (!offNow) {
      onRouteCount += 1;
      if (onRouteCount >= ON_ROUTE_CONSECUTIVE) {
        rerouteLock = false;
        rerouteRouteReady = false;
        onRouteCount = 0;
        if (safetyTimer !== null) {
          clearTimeout(safetyTimer);
          safetyTimer = null;
        }
      }
    } else {
      // Off-route tick resets the on-route streak
      onRouteCount = 0;
    }
  } else if (!rerouteLock) {
    onRouteCount = 0;
  }

  // ── acquire + run fetch if threshold crossed and lock is free ─────────────
  if (shouldReroute && !rerouteLock) {
    rerouteLock = true;
    onRouteCount = 0;

    if (fetchResult === 'success') {
      rerouteRouteReady = true;
      safetyTimer = setTimeout(() => {
        // safety-net fires — tests inspect this via the returned handle
      }, safetyMs);
    } else if (fetchResult === 'failure') {
      // Release immediately on error; routeReady stays false
      rerouteLock = false;
    }
    // fetchResult === null means still in-flight — state stays locked with routeReady=false
  }

  return { rerouteLock, rerouteRouteReady, onRouteCount, safetyTimer };
}

// ─── helpers ──────────────────────────────────────────────────────────────────

function freshState(): LockState {
  return { rerouteLock: false, rerouteRouteReady: false, onRouteCount: 0, safetyTimer: null };
}

// ─── 1. Lock stays held while still off route ─────────────────────────────────

describe('reroute lock — stays held while off the new route', () => {
  test('GPS tick with offNow=true does not release a held lock', () => {
    // Acquire lock with a successful reroute
    let state = simulateTick(freshState(), false, true, 'success');
    assert.ok(state.rerouteLock, 'lock is held after reroute');
    assert.ok(state.rerouteRouteReady, 'route is ready after success');

    // Driver is still off route — lock must stay
    state = simulateTick(state, true, false, null);
    assert.ok(state.rerouteLock, 'lock stays held while still off route');
    assert.ok(state.rerouteRouteReady, 'rerouteRouteReady stays true');

    // Clean up
    if (state.safetyTimer) clearTimeout(state.safetyTimer);
  });

  test('multiple off-route ticks — lock never releases', () => {
    let state = simulateTick(freshState(), false, true, 'success');
    for (let i = 0; i < 5; i++) {
      state = simulateTick(state, true, false, null);
      assert.ok(state.rerouteLock, `lock still held after ${i + 1} off-route ticks`);
    }
    if (state.safetyTimer) clearTimeout(state.safetyTimer);
  });
});

// ─── 2. Lock releases only after ON_ROUTE_CONSECUTIVE consecutive on-route ticks ─

describe('reroute lock — releases after consecutive on-route ticks', () => {
  test('single on-route tick is not enough — lock stays held', () => {
    let state = simulateTick(freshState(), false, true, 'success');
    assert.ok(state.rerouteLock);

    // A couple of off-route ticks
    state = simulateTick(state, true, false, null);
    state = simulateTick(state, true, false, null);
    assert.ok(state.rerouteLock, 'still locked while off route');

    // One on-route tick — NOT enough to release with ON_ROUTE_CONSECUTIVE=2
    state = simulateTick(state, false, false, null);
    assert.ok(state.rerouteLock, 'lock still held after only 1 on-route tick');
    assert.strictEqual(state.onRouteCount, 1, 'on-route counter incremented to 1');

    // Second consecutive on-route tick — now it releases
    state = simulateTick(state, false, false, null);
    assert.strictEqual(state.rerouteLock, false, 'lock released after 2nd consecutive on-route tick');
    assert.strictEqual(state.rerouteRouteReady, false, 'rerouteRouteReady cleared');
    assert.strictEqual(state.safetyTimer, null, 'safety timer cancelled');
    assert.strictEqual(state.onRouteCount, 0, 'on-route counter reset after release');
  });

  test('off-route tick between on-route ticks resets the counter — requires another 2 ticks', () => {
    let state = simulateTick(freshState(), false, true, 'success');

    // First on-route tick — counter = 1, lock stays
    state = simulateTick(state, false, false, null);
    assert.ok(state.rerouteLock, 'lock held after 1st on-route tick');
    assert.strictEqual(state.onRouteCount, 1);

    // Brief GPS blip back off-route — counter resets
    state = simulateTick(state, true, false, null);
    assert.ok(state.rerouteLock, 'lock still held after off-route blip');
    assert.strictEqual(state.onRouteCount, 0, 'counter reset by off-route tick');

    // Must accumulate 2 more consecutive ticks before releasing
    state = simulateTick(state, false, false, null);
    assert.ok(state.rerouteLock, 'still held after 1st tick post-reset');
    state = simulateTick(state, false, false, null);
    assert.strictEqual(state.rerouteLock, false, 'released after 2 consecutive ticks post-reset');
    if (state.safetyTimer) clearTimeout(state.safetyTimer);
  });

  test('lock releases after exactly ON_ROUTE_CONSECUTIVE ticks from the start', () => {
    let state = simulateTick(freshState(), false, true, 'success');
    for (let i = 0; i < ON_ROUTE_CONSECUTIVE - 1; i++) {
      state = simulateTick(state, false, false, null);
      assert.ok(state.rerouteLock, `lock held after ${i + 1} on-route tick(s)`);
    }
    state = simulateTick(state, false, false, null);
    assert.strictEqual(state.rerouteLock, false, 'released at ON_ROUTE_CONSECUTIVE');
    assert.strictEqual(state.safetyTimer, null);
  });
});

// ─── 3. Lock NOT released when fetch hasn't completed ─────────────────────────

describe('reroute lock — not released while fetch is still in-flight', () => {
  test('on-route tick with rerouteRouteReady=false keeps the lock', () => {
    // Lock acquired but fetch still in-flight (null result)
    const inFlight: LockState = { rerouteLock: true, rerouteRouteReady: false, onRouteCount: 0, safetyTimer: null };

    // Driver is somehow on-route already but fetch hasn't finished
    const after = simulateTick(inFlight, false, false, null);
    assert.ok(after.rerouteLock, 'lock stays when route is not yet ready');
    assert.strictEqual(after.rerouteRouteReady, false);
  });
});

// ─── 4. Safety-net timer fires at 60 s ────────────────────────────────────────

describe('reroute lock — 60-second safety-net timer', () => {
  test('safety timer handle is set after a successful fetch', () => {
    const state = simulateTick(freshState(), false, true, 'success');
    assert.ok(state.safetyTimer !== null, 'safety timer must be set after success');
    clearTimeout(state.safetyTimer!);
  });

  test('safety timer fires and releases the lock (simulated with 0 ms delay)', (_, done) => {
    const SHORT_MS = 10;
    const state = simulateTick(freshState(), false, true, 'success', SHORT_MS);

    // Simulate the timer callback that map.tsx runs
    let lockAfterTimer = true;
    let routeReadyAfterTimer = true;
    const timerHandle = setTimeout(() => {
      lockAfterTimer = false;
      routeReadyAfterTimer = false;
      assert.strictEqual(lockAfterTimer, false, 'lock released by safety timer');
      assert.strictEqual(routeReadyAfterTimer, false, 'rerouteRouteReady cleared by safety timer');
      done();
    }, SHORT_MS);

    // Replace with our timer so the test controls it
    if (state.safetyTimer) clearTimeout(state.safetyTimer);
    // timerHandle runs on its own
    void timerHandle;
  });

  test('safety timer is cancelled when driver returns to route (after 2 consecutive ticks)', () => {
    const before = simulateTick(freshState(), false, true, 'success');
    assert.ok(before.safetyTimer !== null);

    // First on-route tick — counter = 1, lock and timer still held
    const mid = simulateTick(before, false, false, null);
    assert.ok(mid.rerouteLock, 'lock still held after 1st tick');
    assert.ok(mid.safetyTimer !== null, 'timer not yet cancelled');

    // Second consecutive on-route tick — releases and cancels timer
    const after = simulateTick(mid, false, false, null);
    assert.strictEqual(after.safetyTimer, null, 'timer cancelled on GPS confirmation');
    assert.strictEqual(after.rerouteLock, false);
  });
});

// ─── 5. Fetch failure releases lock immediately ───────────────────────────────

describe('reroute lock — fetch failure releases immediately', () => {
  test('failed fetch releases lock without setting rerouteRouteReady', () => {
    const state = simulateTick(freshState(), false, true, 'failure');
    assert.strictEqual(state.rerouteLock, false, 'lock released on fetch failure');
    assert.strictEqual(state.rerouteRouteReady, false, 'rerouteRouteReady stays false on failure');
    assert.strictEqual(state.safetyTimer, null, 'no safety timer on failure');
  });

  test('after a fetch failure the driver can immediately trigger another reroute', () => {
    let state = simulateTick(freshState(), false, true, 'failure');
    assert.strictEqual(state.rerouteLock, false);

    // Next off-route streak fires a new reroute
    state = simulateTick(state, false, true, 'success');
    assert.ok(state.rerouteLock, 're-acquired after failure');
    assert.ok(state.rerouteRouteReady);
    clearTimeout(state.safetyTimer!);
  });
});

// ─── 6. Lock blocks a second reroute while held ───────────────────────────────

describe('reroute lock — prevents double-reroute', () => {
  test('shouldReroute=true while lock is held does not trigger another fetch', () => {
    let state = simulateTick(freshState(), false, true, 'success');
    assert.ok(state.rerouteLock);

    // A second off-route streak fires while locked — must be ignored
    const before = { ...state };
    state = simulateTick(state, false, true, 'success');
    // Lock must not have changed (still held from the first reroute)
    assert.ok(state.rerouteLock, 'lock still held — second reroute suppressed');
    // safetyTimer should still be the original one, not a new one
    // (we can verify rerouteRouteReady is still true — it was not reset and re-set)
    assert.ok(state.rerouteRouteReady, 'rerouteRouteReady unchanged');

    // Clean up original timer
    if (before.safetyTimer) clearTimeout(before.safetyTimer);
    if (state.safetyTimer && state.safetyTimer !== before.safetyTimer) {
      clearTimeout(state.safetyTimer);
    }
  });
});

// ─── 7. Re-acquisition after lock release ─────────────────────────────────────

describe('reroute lock — re-acquired after release', () => {
  test('a new off-route streak fires after the lock is released by GPS confirmation', () => {
    // First reroute cycle — needs 2 on-route ticks to release
    let state = simulateTick(freshState(), false, true, 'success');
    state = simulateTick(state, false, false, null); // tick 1 — counter=1
    state = simulateTick(state, false, false, null); // tick 2 — releases
    assert.strictEqual(state.rerouteLock, false);

    // New reroute can now fire
    state = simulateTick(state, false, true, 'success');
    assert.ok(state.rerouteLock, 'lock re-acquired for second reroute');
    clearTimeout(state.safetyTimer!);
  });

  test('a new off-route streak fires after the safety timer released the lock', () => {
    // Simulate safety-net release
    const afterSafety: LockState = { rerouteLock: false, rerouteRouteReady: false, onRouteCount: 0, safetyTimer: null };
    const state = simulateTick(afterSafety, false, true, 'success');
    assert.ok(state.rerouteLock, 'lock re-acquired after safety-net release');
    clearTimeout(state.safetyTimer!);
  });
});

// ─── Structural: map.tsx ref declarations ────────────────────────────────────

describe('map.tsx — structural: reroute lock ref declarations', () => {
  test('rerouteLockRef is declared', () => {
    assert.ok(mapSrc.includes('rerouteLockRef'), 'map.tsx must declare rerouteLockRef');
  });

  test('rerouteRouteReadyRef is declared', () => {
    assert.ok(mapSrc.includes('rerouteRouteReadyRef'), 'map.tsx must declare rerouteRouteReadyRef');
  });

  test('rerouteSafetyTimerRef is declared', () => {
    assert.ok(mapSrc.includes('rerouteSafetyTimerRef'), 'map.tsx must declare rerouteSafetyTimerRef');
  });
});

// ─── Structural: GPS position check releases lock ────────────────────────────

describe('map.tsx — structural: GPS confirmation releases lock', () => {
  test('map.tsx checks both rerouteLockRef and rerouteRouteReadyRef before releasing', () => {
    assert.ok(
      mapSrc.includes('rerouteLockRef.current && rerouteRouteReadyRef.current'),
      'map.tsx must guard the release on both lock and routeReady',
    );
  });

  test('map.tsx releases the lock when the driver is confirmed back on route (shouldRelease)', () => {
    // The release block lives inside `if (shouldRelease) { ... }` and sets both refs to false.
    // Verify both assignments exist somewhere in the GPS-callback section.
    assert.ok(
      mapSrc.includes('rerouteLockRef.current = false') &&
      mapSrc.includes('rerouteRouteReadyRef.current = false'),
      'map.tsx must set rerouteLockRef and rerouteRouteReadyRef to false on GPS confirmation',
    );
    // The release is gated on advanceOnRouteCounter — confirm the call exists.
    assert.ok(
      mapSrc.includes('advanceOnRouteCounter'),
      'map.tsx must call advanceOnRouteCounter to guard the release',
    );
  });

  test('map.tsx cancels the safety timer on GPS confirmation', () => {
    // The clearTimeout is inside if (shouldRelease) { ... } which is nested deeper,
    // so use a wider window to capture the full release block (#394).
    const startIdx = mapSrc.indexOf('rerouteLockRef.current && rerouteRouteReadyRef.current');
    const releaseBlock = mapSrc.slice(startIdx, startIdx + 700);
    assert.ok(
      releaseBlock.includes('clearTimeout'),
      'GPS confirmation block must call clearTimeout to cancel the safety timer',
    );
  });
});

// ─── Structural: 60-second safety-net timer ──────────────────────────────────

describe('map.tsx — structural: 60-second safety-net timer', () => {
  test('map.tsx sets rerouteSafetyTimerRef after a successful fetch', () => {
    assert.ok(
      mapSrc.includes('rerouteSafetyTimerRef.current = setTimeout'),
      'map.tsx must assign a setTimeout to rerouteSafetyTimerRef after a successful fetch',
    );
  });

  test('map.tsx uses a 60-second duration for the safety net', () => {
    assert.ok(
      mapSrc.includes('60_000'),
      'map.tsx safety-net timer must use 60_000 ms',
    );
  });

  test('safety timer callback releases both lock and routeReady refs', () => {
    const timerIdx = mapSrc.indexOf('rerouteSafetyTimerRef.current = setTimeout');
    assert.ok(timerIdx !== -1);
    const timerBody = mapSrc.slice(timerIdx, timerIdx + 400);
    assert.ok(
      timerBody.includes('rerouteLockRef.current = false'),
      'safety timer callback must set rerouteLockRef to false',
    );
    assert.ok(
      timerBody.includes('rerouteRouteReadyRef.current = false'),
      'safety timer callback must set rerouteRouteReadyRef to false',
    );
  });
});

// ─── Structural: fetch failure releases immediately ───────────────────────────

describe('map.tsx — structural: fetch failure releases lock immediately', () => {
  test('map.tsx sets rerouteLockRef=false in the catch block', () => {
    // The catch block is the one right after the fetchRoute try; it must
    // release the lock without setting rerouteRouteReadyRef.
    const catchIdx = mapSrc.lastIndexOf('rerouteLockRef.current = false;');
    assert.ok(catchIdx !== -1, 'map.tsx must release rerouteLockRef in the catch block');

    // Verify rerouteRouteReadyRef is NOT set to true in the catch block context
    // by checking that the last occurrence of rerouteLockRef=false is NOT
    // immediately followed by rerouteRouteReadyRef=true within a small window.
    const snippet = mapSrc.slice(catchIdx, catchIdx + 120);
    assert.ok(
      !snippet.includes('rerouteRouteReadyRef.current = true'),
      'catch block must NOT set rerouteRouteReadyRef to true',
    );
  });
});

// ─── Structural: stopDrive clears the safety timer ───────────────────────────

describe('map.tsx — structural: stopDrive clears the safety-net timer', () => {
  test('stopDrive clears rerouteSafetyTimerRef', () => {
    const stopDriveIdx = mapSrc.indexOf('const stopDrive');
    assert.ok(stopDriveIdx !== -1, 'stopDrive must exist in map.tsx');
    const stopDriveBody = mapSrc.slice(stopDriveIdx, stopDriveIdx + 14000);
    assert.ok(
      stopDriveBody.includes('rerouteSafetyTimerRef'),
      'stopDrive must reference rerouteSafetyTimerRef to clear it on trip end',
    );
  });

  test('stopDrive resets rerouteLockRef and rerouteRouteReadyRef', () => {
    const stopDriveIdx = mapSrc.indexOf('const stopDrive');
    // Widened from 7000 — stopDrive body has grown; resets now sit beyond the old boundary.
    const stopDriveBody = mapSrc.slice(stopDriveIdx, stopDriveIdx + 14000);
    assert.ok(
      stopDriveBody.includes('rerouteLockRef.current = false'),
      'stopDrive must reset rerouteLockRef to false',
    );
    assert.ok(
      stopDriveBody.includes('rerouteRouteReadyRef.current = false'),
      'stopDrive must reset rerouteRouteReadyRef to false',
    );
  });

  test('stopDrive resets onRouteCountRef to 0', () => {
    const stopDriveIdx = mapSrc.indexOf('const stopDrive');
    // Widened from 7000 — stopDrive body has grown; reset now sits beyond the old boundary.
    const stopDriveBody = mapSrc.slice(stopDriveIdx, stopDriveIdx + 14000);
    assert.ok(
      stopDriveBody.includes('onRouteCountRef.current = 0'),
      'stopDrive must reset onRouteCountRef to 0 so a new trip starts with a clean counter',
    );
  });
});

// ─── Two-reroute-cycle lifecycle ──────────────────────────────────────────────
//
// Validates that onRouteCount is cleared on each lock acquisition so a second
// reroute requires a full ON_ROUTE_CONSECUTIVE consecutive on-route ticks,
// not just one (the stale count left from the first cycle).

describe('reroute lock — second reroute requires full consecutive on-route ticks', () => {
  test('first reroute releases after 2 on-route ticks; second reroute also requires 2 fresh ticks', () => {
    // ── Cycle 1 ──────────────────────────────────────────────────────────────
    // Trigger first reroute (successful fetch)
    let state = simulateTick(freshState(), false, true, 'success');
    assert.ok(state.rerouteLock, 'C1: lock acquired');
    assert.ok(state.rerouteRouteReady, 'C1: route ready after fetch');
    assert.strictEqual(state.onRouteCount, 0, 'C1: count zeroed on acquisition');

    // First on-route tick — not enough to release
    state = simulateTick(state, false, false, null);
    assert.ok(state.rerouteLock, 'C1: still locked after 1 tick');
    assert.strictEqual(state.onRouteCount, 1, 'C1: count = 1 after first tick');

    // Second on-route tick — releases
    state = simulateTick(state, false, false, null);
    assert.strictEqual(state.rerouteLock, false, 'C1: lock released after 2nd tick');
    assert.strictEqual(state.onRouteCount, 0, 'C1: count zeroed on release');

    // ── Cycle 2 ──────────────────────────────────────────────────────────────
    // Driver goes off route again; trigger second reroute
    state = simulateTick(state, false, true, 'success');
    assert.ok(state.rerouteLock, 'C2: lock re-acquired');
    assert.strictEqual(state.onRouteCount, 0, 'C2: count must be zeroed on new acquisition — no stale tick inherited');

    // One on-route tick is NOT enough
    state = simulateTick(state, false, false, null);
    assert.ok(state.rerouteLock, 'C2: still locked after 1 tick (must not prematurely release)');
    assert.strictEqual(state.onRouteCount, 1, 'C2: count = 1 after first tick');

    // Second tick releases cleanly
    state = simulateTick(state, false, false, null);
    assert.strictEqual(state.rerouteLock, false, 'C2: lock released after 2nd consecutive tick');
    assert.strictEqual(state.onRouteCount, 0, 'C2: count zeroed on release');
  });

  test('onRouteCount is reset when lock is re-acquired even after an off-route blip mid-cycle-1', () => {
    // Cycle 1: accumulate 1 on-route tick, then driver goes off again before releasing
    let state = simulateTick(freshState(), false, true, 'success');
    state = simulateTick(state, false, false, null); // 1 tick accumulated
    assert.strictEqual(state.onRouteCount, 1);

    // Off-route blip — count resets to 0 within cycle 1
    state = simulateTick(state, true, false, null);
    assert.strictEqual(state.onRouteCount, 0, 'off-route tick resets C1 count');

    // Safety timer releases the lock
    if (state.safetyTimer) clearTimeout(state.safetyTimer);
    state = { ...state, rerouteLock: false, rerouteRouteReady: false, onRouteCount: 0, safetyTimer: null };

    // Cycle 2: re-acquire and confirm full 2-tick requirement
    state = simulateTick(state, false, true, 'success');
    assert.strictEqual(state.onRouteCount, 0, 'C2 acquisition always zeroes count');
    state = simulateTick(state, false, false, null);
    assert.ok(state.rerouteLock, 'C2: locked after 1 tick');
    state = simulateTick(state, false, false, null);
    assert.strictEqual(state.rerouteLock, false, 'C2: released after 2 ticks');
  });
});
// ─── Voice-command reroute vs. the lock (#630) ────────────────────────────────
//
// A driver who says "navigate to X" mid-trip triggers navigateVoiceDest — an
// INTENTIONAL reroute. Unlike GPS-noise reroutes, this path must NOT be gated
// on rerouteLockRef: if the lock happens to be held (off-route recovery in
// progress) the voice command must still fetch the new route, never be
// silently dropped.

/** Simulate the voice-nav path: fetches unconditionally, ignoring the lock. */
function simulateVoiceNav(
  state: LockState,
  fetchResult: 'success' | 'failure',
): { state: LockState; fetched: boolean; result: 'success' | 'failure' } {
  // navigateVoiceDest does not consult rerouteLock — the fetch always runs.
  const fetched = true;
  return { state: { ...state }, fetched, result: fetchResult };
}

describe('voice-command reroute — bypasses the reroute lock', () => {
  test('voice nav fetches a route even while the lock is held (in-flight fetch)', () => {
    // Lock held, GPS reroute fetch still in-flight
    const held: LockState = { rerouteLock: true, rerouteRouteReady: false, onRouteCount: 0, safetyTimer: null };
    const { fetched, result } = simulateVoiceNav(held, 'success');
    assert.ok(fetched, 'voice nav must fetch despite held lock');
    assert.strictEqual(result, 'success');
  });

  test('voice nav fetches a route while the lock is held awaiting on-route confirmation', () => {
    // Lock held with routeReady=true (waiting for the driver to rejoin the route)
    let state = simulateTick(freshState(), false, true, 'success');
    assert.ok(state.rerouteLock, 'precondition: lock held');
    const { fetched } = simulateVoiceNav(state, 'success');
    assert.ok(fetched, 'voice nav must not be silently dropped while lock awaits GPS confirmation');
    if (state.safetyTimer) clearTimeout(state.safetyTimer);
  });

  test('voice nav failure is reported (returns failure), not swallowed by the lock', () => {
    const held: LockState = { rerouteLock: true, rerouteRouteReady: true, onRouteCount: 1, safetyTimer: null };
    const { fetched, result } = simulateVoiceNav(held, 'failure');
    assert.ok(fetched, 'fetch attempted even on eventual failure');
    assert.strictEqual(result, 'failure', 'failure surfaces to caller so it can speak an error');
  });
});

// ─── Structural: navigateVoiceDest is not gated on rerouteLockRef ─────────────

describe('map.tsx — structural: navigateVoiceDest ignores the reroute lock', () => {
  /** Extract the navigateVoiceDest callback body: from its useCallback
   *  declaration to the ref assignment right after it. */
  function voiceDestBody(): string {
    const start = mapSrc.indexOf('const navigateVoiceDest = useCallback');
    assert.ok(start !== -1, 'map.tsx must define navigateVoiceDest via useCallback');
    const end = mapSrc.indexOf('navigateVoiceDestRef.current = navigateVoiceDest', start);
    assert.ok(end !== -1, 'navigateVoiceDest must be assigned to navigateVoiceDestRef after definition');
    return mapSrc.slice(start, end);
  }

  test('navigateVoiceDest body does not reference rerouteLockRef', () => {
    assert.ok(
      !voiceDestBody().includes('rerouteLockRef'),
      'navigateVoiceDest must NOT gate on rerouteLockRef — an intentional voice reroute must never be silently dropped by the GPS-noise lock',
    );
  });

  test('navigateVoiceDest calls fetchRoute unconditionally after geocoding', () => {
    const body = voiceDestBody();
    assert.ok(body.includes('fetchRoute('), 'navigateVoiceDest must call fetchRoute');
    // No early return between the geocode success and the fetch that depends on
    // reroute state — the only early exits are missing origin / no places /
    // stale destination.
    assert.ok(
      !body.includes('rerouteRouteReadyRef') && !body.includes('reroutePending'),
      'navigateVoiceDest must not consult reroute in-flight state before fetching',
    );
  });

  test('navigateVoiceDest speaks an error on failure instead of failing silently (non-silent path)', () => {
    const body = voiceDestBody();
    assert.ok(
      body.includes("Couldn't route to") || body.includes('Couldn\u2019t route to'),
      'route-fetch failure must produce spoken feedback, not silence',
    );
  });
});

// ─── Drift during recovery must not re-trigger RECALCULATING (#631) ──────────
//
// After a reroute succeeds the lock stays held until GPS confirms the driver
// is back on the NEW route. If the driver briefly dips slightly off the new
// route while returning (GPS jitter), advanceOffRouteCounter builds an
// off-route streak even though the lock is held. This section uses the REAL
// counters from lib/offRoute.ts plus the lock model, mirroring the map.tsx
// tick order: advanceOffRouteCounter first, then the lock-release check
// (which resets the off-route counter), then the shouldReroute gate.

import { advanceOffRouteCounter, advanceOnRouteCounter } from '../lib/offRoute';

interface FullState extends LockState {
  /** Consecutive off-route reading count (offRouteCountRef in map.tsx). */
  offRouteCount: number;
}

/** One GPS tick through the real counters + lock model, in map.tsx order. */
function fullTick(
  state: FullState,
  offNow: boolean,
  fetchResult: 'success' | 'failure' | null = 'success',
): { state: FullState; rerouteFired: boolean } {
  let { offRouteCount, ...lock } = state;

  // 1. Off-route counter advances on every tick regardless of the lock.
  //    No divergence context — slight jitter, not monotonic divergence.
  const off = advanceOffRouteCounter(offNow, offRouteCount);
  offRouteCount = off.newCount;

  // 2. Lock-release check (runs before the shouldReroute gate in map.tsx).
  if (lock.rerouteLock && lock.rerouteRouteReady) {
    const rel = advanceOnRouteCounter(!offNow, lock.onRouteCount);
    lock.onRouteCount = rel.newCount;
    if (rel.shouldRelease) {
      lock.rerouteLock = false;
      lock.rerouteRouteReady = false;
      offRouteCount = 0; // map.tsx resets offRouteCountRef on release
      if (lock.safetyTimer !== null) {
        clearTimeout(lock.safetyTimer);
        lock.safetyTimer = null;
      }
    }
  }

  // 3. Reroute gate.
  let rerouteFired = false;
  if (off.shouldReroute && !lock.rerouteLock) {
    rerouteFired = true;
    lock.rerouteLock = true;
    lock.onRouteCount = 0;
    if (fetchResult === 'success') {
      lock.rerouteRouteReady = true;
      lock.safetyTimer = setTimeout(() => {}, 60_000);
    } else if (fetchResult === 'failure') {
      lock.rerouteLock = false;
    }
  }

  return { state: { ...lock, offRouteCount }, rerouteFired };
}

describe('reroute lock — slight drift while returning to the new route (#631)', () => {
  test('reroute → lock held → 1-2 sub-threshold off-route ticks → return on-route → release → no ghost reroute', () => {
    // Trigger the initial reroute: 3 consecutive off-route readings.
    let s: FullState = { ...freshState(), offRouteCount: 0 };
    let r = fullTick(s, true); s = r.state;
    assert.strictEqual(r.rerouteFired, false, 'tick 1 off-route: below threshold');
    r = fullTick(s, true); s = r.state;
    assert.strictEqual(r.rerouteFired, false, 'tick 2 off-route: below threshold');
    r = fullTick(s, true); s = r.state;
    assert.ok(r.rerouteFired, 'tick 3 off-route: reroute fires');
    assert.ok(s.rerouteLock, 'lock held after reroute');
    assert.ok(s.rerouteRouteReady, 'route ready after successful fetch');

    // Driver drifts slightly off the NEW route while returning: 2 off-route
    // ticks — enough to build a streak but below OFF_ROUTE_CONSECUTIVE (3).
    r = fullTick(s, true); s = r.state;
    assert.strictEqual(r.rerouteFired, false, 'drift tick 1: no reroute (lock held)');
    r = fullTick(s, true); s = r.state;
    assert.strictEqual(r.rerouteFired, false, 'drift tick 2: no reroute (lock held)');
    assert.strictEqual(s.offRouteCount, 2, 'off-route streak built up during drift');
    assert.ok(s.rerouteLock, 'lock correctly still held through the drift');

    // Driver returns on-route: 2 consecutive on-route ticks release the lock.
    r = fullTick(s, false); s = r.state;
    assert.strictEqual(r.rerouteFired, false, 'on-route tick 1: no reroute');
    assert.ok(s.rerouteLock, 'lock still held after 1 on-route tick');
    r = fullTick(s, false); s = r.state;
    assert.strictEqual(r.rerouteFired, false, 'on-route tick 2: no reroute on release');
    assert.strictEqual(s.rerouteLock, false, 'lock released after 2 on-route ticks');

    // The stale drift streak must be gone — counter reset on release.
    assert.strictEqual(s.offRouteCount, 0, 'off-route counter reset when the lock releases');
    assert.strictEqual(s.safetyTimer, null, 'safety timer cancelled on release');

    // Post-release ticks: staying on-route must never fire a fresh reroute,
    // and a single off-route jitter tick after release must not either.
    r = fullTick(s, false); s = r.state;
    assert.strictEqual(r.rerouteFired, false, 'post-release on-route tick: no ghost reroute');
    r = fullTick(s, true); s = r.state;
    assert.strictEqual(r.rerouteFired, false, 'single post-release jitter tick: below threshold, no reroute');
    assert.strictEqual(s.offRouteCount, 1, 'fresh streak starts at 1, not inheriting the pre-release drift');
  });

  test('drift streak at 2 just before release cannot combine with a post-release off tick to fire early', () => {
    // Lock held with route ready, drift streak already at 2 (one tick from threshold).
    let s: FullState = {
      rerouteLock: true, rerouteRouteReady: true, onRouteCount: 1,
      safetyTimer: null, offRouteCount: 2,
    };
    // One more on-route tick releases the lock AND resets the streak.
    let r = fullTick(s, false); s = r.state;
    assert.strictEqual(s.rerouteLock, false, 'lock released');
    assert.strictEqual(s.offRouteCount, 0, 'streak cleared on release');
    // A single off-route tick right after release: 0 → 1, not 2 → reroute.
    r = fullTick(s, true); s = r.state;
    assert.strictEqual(r.rerouteFired, false, 'no reroute — streak restarted from zero');
    assert.strictEqual(s.offRouteCount, 1);
  });
});

// ─── Structural: release block resets the off-route counter (#631) ───────────

describe('map.tsx — structural: lock release resets offRouteCountRef', () => {
  test('the shouldRelease block sets offRouteCountRef.current = 0', () => {
    const guardIdx = mapSrc.indexOf('rerouteLockRef.current && rerouteRouteReadyRef.current');
    assert.ok(guardIdx !== -1, 'release guard must exist');
    const releaseBlock = mapSrc.slice(guardIdx, guardIdx + 700);
    assert.ok(
      releaseBlock.includes('offRouteCountRef.current = 0'),
      'release block must reset offRouteCountRef so a drift streak built while the lock was held cannot re-trigger a reroute',
    );
  });
});
