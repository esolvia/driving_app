/**
 * Regression tests — locked-screen Android nav admission gate + 700 ms dedupe.
 *
 * Background
 * ----------
 * Build 34 introduced two fixes so turn callouts keep speaking when the phone
 * is locked during a drive:
 *
 *   1. Platform-aware background-fix admission (#bg-nav-android):
 *        • Android: the background handler admits fixes UNCONDITIONALLY.
 *          A locked Android screen keeps AppState === 'active', so the old
 *          'background'-only gate silently dropped every locked-phone fix and
 *          nav went mute.
 *        • iOS: the handler still gates on AppState === 'background' ONLY, so
 *          the foreground watcher's fixes during the lock transition ('inactive')
 *          are not double-counted.
 *
 *   2. 700 ms time-based dedupe gate (#bg-nav-android):
 *        • Shared by both the foreground watcher and the background task.
 *        • Any fix that arrives <700 ms after the last processed one is dropped,
 *          preventing both sources from double-ticking arrival / off-route logic
 *          on Android.
 *
 * Tests
 * -----
 *   A. Source-level wiring — reads app/map.tsx and asserts the exact guard
 *      lines that enforce each invariant. If a refactor removes either gate the
 *      relevant test fails immediately.
 *
 *   B. Pure-logic mirror — implements the admission and dedupe logic locally
 *      and exercises every combination of platform × AppState × timing.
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

// ── A. Source-level wiring assertions ────────────────────────────────────────

test('map.tsx admits Android background fixes unconditionally (no AppState gate)', () => {
  // The guard reads:
  //   if (Platform.OS === 'ios' && AppState.currentState !== 'background') return;
  // meaning Android falls through without ANY AppState check.
  assert.ok(
    mapSrc.includes("Platform.OS === 'ios' && AppState.currentState !== 'background'"),
    "Expected: if (Platform.OS === 'ios' && AppState.currentState !== 'background') return; " +
    "in the background handler — missing means Android is still gated on AppState and locked-phone nav is mute",
  );
});

test('map.tsx iOS background handler returns early unless AppState is background', () => {
  // The guard must contain a `return` that short-circuits for iOS when the
  // state is not 'background' (i.e. 'inactive' or 'active').
  const guardIdx = mapSrc.indexOf(
    "Platform.OS === 'ios' && AppState.currentState !== 'background'",
  );
  assert.ok(guardIdx !== -1, 'iOS AppState guard must be present');

  // The return keyword must follow the guard condition on the same logical line.
  const guardLine = mapSrc.slice(guardIdx, guardIdx + 120);
  assert.ok(
    guardLine.includes('return'),
    'The iOS guard must include a return statement to short-circuit — ' +
    'missing means iOS fixes in inactive/active state are still forwarded and double-counted',
  );
});

test('map.tsx 700 ms dedupe gate is present in the GPS fix handler', () => {
  // The gate reads:
  //   if (fixArrivedMs - lastGpsFixAtRef.current < 700) return;
  assert.ok(
    mapSrc.includes('lastGpsFixAtRef.current < 700'),
    'Expected: if (fixArrivedMs - lastGpsFixAtRef.current < 700) return; ' +
    'in the GPS fix handler — missing means foreground + background sources can double-tick arrival logic',
  );
});

test('map.tsx lastGpsFixAtRef is updated after the dedupe gate passes', () => {
  // After the gate the current timestamp must be stored so the next fix is
  // compared against the right baseline.
  const gateIdx = mapSrc.indexOf('lastGpsFixAtRef.current < 700');
  assert.ok(gateIdx !== -1, '700 ms gate must be present');

  // The assignment must follow the gate.
  const afterGate = mapSrc.slice(gateIdx);
  assert.ok(
    afterGate.includes('lastGpsFixAtRef.current = fixArrivedMs'),
    'Expected: lastGpsFixAtRef.current = fixArrivedMs after the dedupe gate ' +
    '— missing means the baseline is never updated and all subsequent fixes are either always passed or always dropped',
  );
});

test('map.tsx background handler routes fixes through gpsFixHandlerRef', () => {
  // The background task callback must call gpsFixHandlerRef.current so the
  // same GPS processing pipeline that the foreground watcher uses handles the fix.
  // Use lastIndexOf so we land on the nav-setup call-site rather than any
  // earlier definition of setBackgroundLocationHandler.
  const callSiteIdx = mapSrc.lastIndexOf('setBackgroundLocationHandler');
  assert.ok(callSiteIdx !== -1, 'setBackgroundLocationHandler must be called in map.tsx');

  // The body of the registered callback closes with "})" somewhere further in
  // the source.  We read up to 1200 chars to span the comment block + body.
  const handlerBody = mapSrc.slice(callSiteIdx, callSiteIdx + 1200);
  assert.ok(
    handlerBody.includes('gpsFixHandlerRef.current'),
    'Background handler must call gpsFixHandlerRef.current — ' +
    'missing means locked-phone GPS fixes bypass the navigation pipeline entirely',
  );
});

test('map.tsx comment explicitly names the #bg-nav-android fix', () => {
  // A regression guard: the comment anchors the intent so future readers know
  // removing the unconditional Android path is not safe.
  assert.ok(
    mapSrc.includes('#bg-nav-android'),
    'Expected the #bg-nav-android anchor comment in map.tsx — ' +
    'missing means the intentional Android-unconditional path lost its rationale and is at risk of being reverted',
  );
});

// ── B. Pure-logic mirror ──────────────────────────────────────────────────────

type Platform = 'ios' | 'android';
type AppStateStatus = 'active' | 'inactive' | 'background';

/**
 * Mirror of the background handler's platform-aware admission gate:
 *   if (Platform.OS === 'ios' && AppState.currentState !== 'background') return;
 *
 * Returns true when the fix is ADMITTED (i.e. the handler does NOT return early).
 */
function isFixAdmitted(platform: Platform, appState: AppStateStatus): boolean {
  if (platform === 'ios' && appState !== 'background') return false;
  return true;
}

/**
 * Mirror of the 700 ms dedupe gate:
 *   if (fixArrivedMs - lastGpsFixAtRef.current < 700) return;
 *   lastGpsFixAtRef.current = fixArrivedMs;
 *
 * Returns true when the fix PASSES the gate (i.e. is processed), and updates
 * lastProcessedMs in-place.
 */
function passesDedupeGate(fixArrivedMs: number, state: { lastProcessedMs: number }): boolean {
  if (fixArrivedMs - state.lastProcessedMs < 700) return false;
  state.lastProcessedMs = fixArrivedMs;
  return true;
}

// ── Platform admission scenarios ──────────────────────────────────────────────

test('admission: Android always admits regardless of AppState', () => {
  assert.ok(isFixAdmitted('android', 'active'),     'Android + active must be admitted');
  assert.ok(isFixAdmitted('android', 'inactive'),   'Android + inactive must be admitted');
  assert.ok(isFixAdmitted('android', 'background'), 'Android + background must be admitted');
});

test('admission: iOS admits only in background state', () => {
  assert.ok(
    isFixAdmitted('ios', 'background'),
    'iOS + background must be admitted',
  );
  assert.ok(
    !isFixAdmitted('ios', 'active'),
    'iOS + active must be REJECTED — prevents double-counting the foreground watcher fix',
  );
  assert.ok(
    !isFixAdmitted('ios', 'inactive'),
    'iOS + inactive must be REJECTED — during the lock transition the foreground watcher still delivers',
  );
});

test('admission: Android locked phone (AppState stays active) — fix is admitted', () => {
  // This is the exact scenario the fix addresses: on Android, locking the
  // phone does not change AppState from 'active'. The old guard returned early
  // here, muting every locked-phone turn callout.
  const platform: Platform = 'android';
  const lockedPhoneAppState: AppStateStatus = 'active'; // Android locked = still 'active'
  assert.ok(
    isFixAdmitted(platform, lockedPhoneAppState),
    'Android locked phone (AppState === active) must be admitted — ' +
    'this was the exact regression: the old gate silently dropped these',
  );
});

test('admission: iOS lock transition (AppState = inactive) — fix is rejected', () => {
  // During the iOS lock animation, AppState briefly becomes 'inactive'.
  // The foreground watcher still delivers at this point, so the background
  // fix must be rejected to avoid double-counting.
  assert.ok(
    !isFixAdmitted('ios', 'inactive'),
    'iOS inactive (lock transition) must be rejected by the background handler',
  );
});

// ── 700 ms dedupe gate scenarios ──────────────────────────────────────────────

test('dedupe: first fix always passes (no prior fix)', () => {
  const state = { lastProcessedMs: 0 };
  // First fix at t=1000 ms; gap from 0 is 1000 ms > 700 ms
  assert.ok(passesDedupeGate(1000, state), 'First fix must pass the dedupe gate');
  assert.strictEqual(state.lastProcessedMs, 1000, 'lastProcessedMs must be updated to 1000');
});

test('dedupe: fix arriving exactly at 700 ms passes (gate is strictly < 700)', () => {
  const state = { lastProcessedMs: 1000 };
  // Gate: fixArrivedMs - lastProcessedMs < 700 → drop.
  // At exactly 700 ms: 700 < 700 is false → the fix is NOT dropped.
  assert.ok(
    passesDedupeGate(1700, state),
    'Fix at exactly 700 ms gap must PASS — the gate drops only fixes arriving in strictly less than 700 ms',
  );
  assert.strictEqual(state.lastProcessedMs, 1700, 'Baseline must advance when the fix passes');
});

test('dedupe: fix arriving at 701 ms passes', () => {
  const state = { lastProcessedMs: 1000 };
  assert.ok(passesDedupeGate(1701, state), 'Fix at 701 ms gap must pass');
  assert.strictEqual(state.lastProcessedMs, 1701);
});

test('dedupe: fix arriving at 699 ms is dropped', () => {
  const state = { lastProcessedMs: 1000 };
  assert.ok(!passesDedupeGate(1699, state), 'Fix at 699 ms gap must be DROPPED');
  assert.strictEqual(state.lastProcessedMs, 1000, 'lastProcessedMs must NOT update when dropped');
});

test('dedupe: rapid burst — only first of a cluster passes, then baseline advances', () => {
  const state = { lastProcessedMs: 0 };

  // t=500: first fix — passes (gap from 0 is 500 ms → 500 ≥ 700? No, fails.
  //   Wait — gap from 0 to 500 is 500 < 700, so it should drop.
  //   But state.lastProcessedMs starts at 0, and 500 - 0 = 500 < 700 → dropped.
  //   Re-read the gate: fixArrivedMs - lastGpsFixAtRef.current < 700 → return (drop).
  //   So the very first fix only passes if it's ≥700 ms past the epoch (0).
  //   In practice lastGpsFixAtRef is reset at trip-start; first real-world fix
  //   arrives several seconds in, but the pure logic uses 0 as baseline.
  //   Seed lastProcessedMs so first fix in this test passes.
  state.lastProcessedMs = 0;

  // Fix 1 at t=1000 (gap 1000 ms) → passes
  assert.ok(passesDedupeGate(1000, state), 'Fix 1 must pass');
  assert.strictEqual(state.lastProcessedMs, 1000);

  // Fix 2 at t=1300 (gap 300 ms) → dropped
  assert.ok(!passesDedupeGate(1300, state), 'Fix 2 (300 ms after fix 1) must be dropped');
  assert.strictEqual(state.lastProcessedMs, 1000, 'Baseline unchanged after drop');

  // Fix 3 at t=1600 (gap 600 ms from fix 1) → dropped
  assert.ok(!passesDedupeGate(1600, state), 'Fix 3 (600 ms after fix 1) must be dropped');

  // Fix 4 at t=1800 (gap 800 ms from fix 1) → passes
  assert.ok(passesDedupeGate(1800, state), 'Fix 4 (800 ms after fix 1) must pass');
  assert.strictEqual(state.lastProcessedMs, 1800);

  // Fix 5 at t=1850 (gap 50 ms from fix 4) → dropped
  assert.ok(!passesDedupeGate(1850, state), 'Fix 5 (50 ms after fix 4) must be dropped');
});

test('dedupe: two simultaneous sources — foreground and background — deduped correctly', () => {
  // Simulates Android locked phone: foreground watcher and background task
  // both deliver a fix at nearly the same moment.
  const state = { lastProcessedMs: 5000 };

  // Foreground watcher delivers at t=5800 (gap 800 ms) → passes
  assert.ok(passesDedupeGate(5800, state), 'Foreground fix must pass');
  assert.strictEqual(state.lastProcessedMs, 5800);

  // Background task delivers at t=5810 (gap 10 ms) → dropped
  assert.ok(
    !passesDedupeGate(5810, state),
    'Background fix arriving 10 ms later must be DROPPED — dedupes the double-source race',
  );
  assert.strictEqual(state.lastProcessedMs, 5800, 'Baseline must not move after the drop');
});

// ── Combined admission + dedupe scenarios ─────────────────────────────────────

test('combined: Android locked phone — fix is admitted and passes the dedupe gate', () => {
  const platform: Platform = 'android';
  const appState: AppStateStatus = 'active'; // locked Android

  const dedupeState = { lastProcessedMs: 0 };
  const fixTime = 2000; // well past any prior fix

  const admitted = isFixAdmitted(platform, appState);
  const passed = admitted && passesDedupeGate(fixTime, dedupeState);

  assert.ok(passed, 'Android locked-phone fix must be admitted AND pass the dedupe gate');
});

test('combined: iOS inactive (lock transition) — fix is rejected before dedupe runs', () => {
  const platform: Platform = 'ios';
  const appState: AppStateStatus = 'inactive';

  const dedupeState = { lastProcessedMs: 0 };
  const fixTime = 2000;

  const admitted = isFixAdmitted(platform, appState);
  // Dedupe gate must not even run when not admitted
  if (!admitted) {
    assert.ok(true, 'iOS inactive fix correctly rejected at the admission gate');
  } else {
    // If somehow admitted, run dedupe — but this path must not be reached
    passesDedupeGate(fixTime, dedupeState);
    assert.fail('iOS inactive fix must NOT be admitted — test reached the dedupe gate unexpectedly');
  }
});

test('combined: iOS background — fix is admitted then deduped if too rapid', () => {
  const platform: Platform = 'ios';
  const appState: AppStateStatus = 'background';

  const dedupeState = { lastProcessedMs: 5000 };

  // First fix at t=5800 (gap 800 ms) → admitted and passes
  assert.ok(isFixAdmitted(platform, appState), 'iOS background fix must be admitted');
  assert.ok(passesDedupeGate(5800, dedupeState), 'iOS background fix must pass dedupe gate');

  // Second fix at t=5900 (gap 100 ms) → admitted but dropped by dedupe
  assert.ok(isFixAdmitted(platform, appState), 'Second iOS background fix is admitted (platform check)');
  assert.ok(
    !passesDedupeGate(5900, dedupeState),
    'Second iOS background fix 100 ms later must be dropped by the dedupe gate',
  );
});

test('combined: full drive simulation — multiple turn callouts across a lock event', () => {
  // Simulates an Android drive where the phone is locked mid-drive.
  // All fixes arrive from the background task (AppState stays 'active').
  // Each turn-point fix is ≥700 ms apart; rapid jitter in-between is dropped.

  const platform: Platform = 'android';
  const appState: AppStateStatus = 'active'; // locked Android stays 'active'
  const dedupeState = { lastProcessedMs: 0 };

  // Drive start — first fix admitted
  const fixes = [
    { t: 1000, expectAdmit: true,  expectPass: true  },  // turn 1 callout
    { t: 1200, expectAdmit: true,  expectPass: false },   // rapid jitter — dropped
    { t: 1400, expectAdmit: true,  expectPass: false },   // rapid jitter — dropped
    { t: 2000, expectAdmit: true,  expectPass: true  },   // turn 2 callout (1000 ms gap)
    { t: 2100, expectAdmit: true,  expectPass: false },   // jitter after turn 2
    { t: 3200, expectAdmit: true,  expectPass: true  },   // turn 3 callout
    { t: 4500, expectAdmit: true,  expectPass: true  },   // arrival check
  ];

  for (const fix of fixes) {
    const admitted = isFixAdmitted(platform, appState);
    assert.strictEqual(
      admitted,
      fix.expectAdmit,
      `t=${fix.t}: Android fix admission expected=${fix.expectAdmit}`,
    );
    if (admitted) {
      const passed = passesDedupeGate(fix.t, dedupeState);
      assert.strictEqual(
        passed,
        fix.expectPass,
        `t=${fix.t}: dedupe gate result expected=${fix.expectPass} (lastProcessed=${dedupeState.lastProcessedMs})`,
      );
    }
  }
});
