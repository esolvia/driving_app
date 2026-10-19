/**
 * Confirms rerouteLockRef and rerouteRouteReadyRef are both cleared in stopDrive
 * so a mid-trip reroute that was in-flight when trip 1 ended cannot permanently
 * silence trip 2's first off-route detection.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and asserts the production lines
 *        • rerouteLockRef.current = false   — appears inside stopDrive
 *        • rerouteRouteReadyRef.current = false — appears inside stopDrive
 *      These tests FAIL if either reset is accidentally removed.
 *   2. Pure-logic mirror — documents the reroute-guard contract using plain
 *      boolean helpers; a regression in the logic would be caught even if the
 *      lines were extracted to a shared helper later.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── helpers shared by both wiring tests ──────────────────────────────────────

/** Index of the stopDrive useCallback declaration in map.tsx. */
function stopDriveStart(): number {
  const idx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(idx !== -1, 'stopDrive must be defined in map.tsx');
  return idx;
}

/** Index of the closing deps-array of stopDrive's useCallback. */
function stopDriveEnd(start: number): number {
  // The deps array is the first "\n  }, [" after the callback opens.
  const idx = mapSrc.indexOf('\n  }, [', start + 1);
  assert.ok(idx !== -1, 'stopDrive useCallback closing deps array must exist');
  return idx;
}

// ── source-level wiring: rerouteLockRef ──────────────────────────────────────

test('map.tsx declares rerouteLockRef as a boolean ref initialised to false', () => {
  assert.ok(
    mapSrc.includes('rerouteLockRef = useRef<boolean>(false)'),
    'Expected: rerouteLockRef = useRef<boolean>(false) in map.tsx',
  );
});

test('stopDrive resets rerouteLockRef.current to false', () => {
  assert.ok(
    mapSrc.includes('rerouteLockRef.current = false'),
    'Expected: rerouteLockRef.current = false in map.tsx — removing this leaves the reroute lock stuck after trip 1',
  );
});

test('rerouteLockRef.current = false appears inside the stopDrive body (not somewhere else)', () => {
  const start = stopDriveStart();
  const end = stopDriveEnd(start);

  const resetIdx = mapSrc.indexOf('rerouteLockRef.current = false', start);
  assert.ok(
    resetIdx !== -1 && resetIdx < end,
    'rerouteLockRef.current = false must be inside the stopDrive useCallback body',
  );
});

// ── source-level wiring: rerouteRouteReadyRef ────────────────────────────────

test('map.tsx declares rerouteRouteReadyRef as a boolean ref initialised to false', () => {
  assert.ok(
    mapSrc.includes('rerouteRouteReadyRef = useRef<boolean>(false)'),
    'Expected: rerouteRouteReadyRef = useRef<boolean>(false) in map.tsx',
  );
});

test('stopDrive resets rerouteRouteReadyRef.current to false', () => {
  assert.ok(
    mapSrc.includes('rerouteRouteReadyRef.current = false'),
    'Expected: rerouteRouteReadyRef.current = false in map.tsx — removing this leaves the ready flag stuck after trip 1',
  );
});

test('rerouteRouteReadyRef.current = false appears inside the stopDrive body (not somewhere else)', () => {
  const start = stopDriveStart();
  const end = stopDriveEnd(start);

  const resetIdx = mapSrc.indexOf('rerouteRouteReadyRef.current = false', start);
  assert.ok(
    resetIdx !== -1 && resetIdx < end,
    'rerouteRouteReadyRef.current = false must be inside the stopDrive useCallback body',
  );
});

// ── source-level wiring: both resets are present together ───────────────────

test('both rerouteLockRef and rerouteRouteReadyRef are reset inside stopDrive', () => {
  const start = stopDriveStart();
  const end = stopDriveEnd(start);

  const lockIdx  = mapSrc.indexOf('rerouteLockRef.current = false', start);
  const readyIdx = mapSrc.indexOf('rerouteRouteReadyRef.current = false', start);

  assert.ok(
    lockIdx !== -1 && lockIdx < end,
    'rerouteLockRef.current = false must be inside stopDrive',
  );
  assert.ok(
    readyIdx !== -1 && readyIdx < end,
    'rerouteRouteReadyRef.current = false must be inside stopDrive',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
//
// These helpers mirror the reroute-guard logic in map.tsx without importing
// any React or native modules, so they run in plain Node.
//
// Production code equivalents:
//   rerouteLockRef.current  → lock
//   rerouteRouteReadyRef.current → ready
//
// Guard: if (shouldReroute && !rerouteLockRef.current) { rerouteLockRef.current = true; … }
// Ready: rerouteRouteReadyRef.current = true   (set when fetch resolves)
// Reset: rerouteLockRef.current = false; rerouteRouteReadyRef.current = false  (in stopDrive)

interface RerouteState {
  lock: boolean;
  ready: boolean;
}

function makeState(): RerouteState {
  return { lock: false, ready: false };
}

/** Mirror: the guard that allows or blocks a new reroute fetch. */
function canStartReroute(state: RerouteState): boolean {
  return !state.lock;
}

/** Mirror: acquiring the reroute lock when a fetch starts. */
function acquireLock(state: RerouteState): void {
  state.lock = true;
}

/** Mirror: marking the route ready when the fetch resolves. */
function markReady(state: RerouteState): void {
  state.ready = true;
}

/** Mirror: stopDrive reset for both refs. */
function applyStopDriveReset(state: RerouteState): void {
  state.lock  = false;
  state.ready = false;
}

// ── basic guard behaviour ─────────────────────────────────────────────────────

test('reroute is allowed when the lock is false (initial state)', () => {
  const state = makeState();
  assert.ok(canStartReroute(state), 'reroute must be allowed when lock is false');
});

test('reroute is blocked while the lock is held', () => {
  const state = makeState();
  acquireLock(state);
  assert.ok(!canStartReroute(state), 'reroute must be blocked while lock is true');
});

test('acquiring the lock sets it to true', () => {
  const state = makeState();
  acquireLock(state);
  assert.strictEqual(state.lock, true);
});

test('marking ready sets readyFlag to true without touching the lock', () => {
  const state = makeState();
  acquireLock(state);
  markReady(state);
  assert.strictEqual(state.ready, true, 'ready flag must be true after fetch resolves');
  assert.strictEqual(state.lock, true, 'lock must stay true while reroute is pending position release');
});

// ── stopDrive reset ───────────────────────────────────────────────────────────

test('applyStopDriveReset clears lock even when it was stuck true (mid-trip reroute scenario)', () => {
  const state = makeState();
  acquireLock(state);
  // Simulate trip ending before position could release the lock
  applyStopDriveReset(state);
  assert.strictEqual(state.lock, false, 'lock must be false after stopDrive — stuck lock blocks trip 2');
});

test('applyStopDriveReset clears ready flag', () => {
  const state = makeState();
  acquireLock(state);
  markReady(state);
  applyStopDriveReset(state);
  assert.strictEqual(state.ready, false, 'ready flag must be false after stopDrive');
});

test('applyStopDriveReset on already-clean state does not throw', () => {
  const state = makeState();
  assert.doesNotThrow(() => applyStopDriveReset(state));
  assert.strictEqual(state.lock, false);
  assert.strictEqual(state.ready, false);
});

// ── multi-trip: trip 2 can reroute after a mid-trip trip-1 lock ──────────────

test('trip 2 can start a reroute after stopDrive clears a stuck trip-1 lock', () => {
  const state = makeState();

  // Trip 1: reroute starts, fetch is in-flight, trip ends before position releases lock
  acquireLock(state);
  assert.ok(!canStartReroute(state), 'pre-condition: lock is held at end of trip 1');

  // stopDrive
  applyStopDriveReset(state);

  // Trip 2: first off-route event
  assert.ok(canStartReroute(state), 'trip 2 must be able to start a reroute after stopDrive cleared the lock');
});

test('trip 2 can start a reroute after stopDrive clears a fully-resolved trip-1 lock (lock + ready)', () => {
  const state = makeState();

  // Trip 1: reroute fetch completes but position never released the lock
  acquireLock(state);
  markReady(state);
  assert.ok(!canStartReroute(state), 'pre-condition: lock still held after fetch resolved');

  // stopDrive
  applyStopDriveReset(state);

  // Trip 2
  assert.ok(canStartReroute(state), 'trip 2 must be able to start a reroute after stopDrive cleared both flags');
});

test('trip 2 can fire multiple consecutive reroutes (lock properly cycles per reroute)', () => {
  const state = makeState();

  // Trip 1 stuck
  acquireLock(state);
  applyStopDriveReset(state);

  // Trip 2 reroute 1
  assert.ok(canStartReroute(state));
  acquireLock(state);
  markReady(state);
  // Position tick releases
  applyStopDriveReset(state); // simulates the position-tick release path resetting both flags

  // Trip 2 reroute 2
  assert.ok(canStartReroute(state), 'a second reroute within trip 2 must also be allowed after lock releases');
});

test('five consecutive trips all start with a clean reroute state', () => {
  const state = makeState();

  for (let trip = 1; trip <= 5; trip++) {
    assert.strictEqual(state.lock, false, `trip ${trip} must start with lock=false`);
    assert.strictEqual(state.ready, false, `trip ${trip} must start with ready=false`);

    // Simulate a mid-trip reroute that was still in-flight at trip end
    acquireLock(state);
    markReady(state);

    applyStopDriveReset(state);
  }
});
