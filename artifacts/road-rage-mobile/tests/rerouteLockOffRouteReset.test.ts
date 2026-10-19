/**
 * Confirms offRouteCountRef is reset to 0 whenever rerouteLockRef releases,
 * so ticks that accumulated while the lock was held cannot immediately
 * satisfy OFF_ROUTE_CONSECUTIVE and fire a second reroute.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and asserts offRouteCountRef.current = 0
 *      is present at ALL reroute lock release sites:
 *        • back-on-route path  (advanceOnRouteCounter shouldRelease branch)
 *        • safety-net timer    (the 60-second setTimeout callback)
 *        • fetch-failed catch  (the reroute request throws or times out)
 *      The assertions FAIL if any reset is removed.
 *
 *   2. Pure-logic mirror — documents the double-tick / lock-drop contract with
 *      plain variables; catches regressions if the logic moves to a shared helper.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ON_ROUTE_CONSECUTIVE, advanceOnRouteCounter } from '../lib/offRoute';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── helpers ───────────────────────────────────────────────────────────────────

/**
 * Return the index of the Nth occurrence of `needle` in `haystack`, or -1.
 * Useful when a string appears multiple times and we need a specific instance.
 */
function nthIndexOf(haystack: string, needle: string, n: number): number {
  let pos = -1;
  for (let i = 0; i < n; i++) {
    pos = haystack.indexOf(needle, pos + 1);
    if (pos === -1) return -1;
  }
  return pos;
}

// ── source-level wiring: back-on-route release path ──────────────────────────
//
// The back-on-route path is the `if (shouldRelease)` block that fires when
// advanceOnRouteCounter returns shouldRelease=true.  In map.tsx it looks like:
//
//   if (shouldRelease) {
//     rerouteLockRef.current = false;
//     rerouteRouteReadyRef.current = false;
//     offRouteCountRef.current = 0;          ← what we're asserting
//     ...
//   }

test('map.tsx resets offRouteCountRef to 0 in the back-on-route lock-release branch', () => {
  // Locate the shouldRelease branch by finding "if (shouldRelease)"
  const shouldReleaseIdx = mapSrc.indexOf('if (shouldRelease)');
  assert.ok(shouldReleaseIdx !== -1, '"if (shouldRelease)" branch must exist in map.tsx');

  // The safety-net timer appears later; use the next "rerouteLockRef.current = false" after
  // shouldRelease as the anchor for the back-on-route block.
  const lockReleaseIdx = mapSrc.indexOf('rerouteLockRef.current = false', shouldReleaseIdx);
  assert.ok(lockReleaseIdx !== -1, 'rerouteLockRef.current = false must appear after if (shouldRelease)');

  // offRouteCountRef.current = 0 must appear before the next closing brace of this block,
  // which we approximate as the next "rerouteSafetyTimerRef.current = setTimeout" (the safety-net setup).
  const safetyNetSetupIdx = mapSrc.indexOf('rerouteSafetyTimerRef.current = setTimeout', lockReleaseIdx);
  assert.ok(safetyNetSetupIdx !== -1, 'safety-net setTimeout setup must exist after the shouldRelease block');

  const resetIdx = mapSrc.indexOf('offRouteCountRef.current = 0', lockReleaseIdx);
  assert.ok(
    resetIdx !== -1 && resetIdx < safetyNetSetupIdx,
    'offRouteCountRef.current = 0 must appear inside the back-on-route shouldRelease block, ' +
    'before the safety-net setTimeout setup — without it, ticks queued while the lock was held ' +
    'can immediately trigger a second reroute',
  );
});

// ── source-level wiring: safety-net timer release path ───────────────────────
//
// The safety-net timer fires after 60 s and force-releases the lock:
//
//   rerouteSafetyTimerRef.current = setTimeout(() => {
//     rerouteLockRef.current = false;
//     rerouteRouteReadyRef.current = false;
//     offRouteCountRef.current = 0;          ← what we're asserting
//     rerouteSafetyTimerRef.current = null;
//   }, 60_000);

test('map.tsx resets offRouteCountRef to 0 inside the safety-net setTimeout callback', () => {
  const safetyNetIdx = mapSrc.indexOf('rerouteSafetyTimerRef.current = setTimeout');
  assert.ok(safetyNetIdx !== -1, 'safety-net setTimeout must exist in map.tsx');

  // The closing of the timer callback is "}, 60_000);"
  const timerCloseIdx = mapSrc.indexOf('}, 60_000);', safetyNetIdx);
  assert.ok(timerCloseIdx !== -1, 'safety-net setTimeout closing "}, 60_000);" must exist');

  const resetIdx = mapSrc.indexOf('offRouteCountRef.current = 0', safetyNetIdx);
  assert.ok(
    resetIdx !== -1 && resetIdx < timerCloseIdx,
    'offRouteCountRef.current = 0 must appear inside the safety-net setTimeout callback — ' +
    'without it, a 60-second stale counter can fire a second reroute the moment the timer releases the lock',
  );
});

// ── source-level wiring: on-route counter resets ──────────────────────────────
//
// The on-route counter accumulates while the lock is held. It must be cleared
// at both release sites so the next reroute cannot inherit a partial
// within-corridor streak and drop its new lock too early.

test('map.tsx resets onRouteCountRef to 0 in the back-on-route lock-release branch', () => {
  const shouldReleaseIdx = mapSrc.indexOf('if (shouldRelease)');
  assert.ok(shouldReleaseIdx !== -1, '"if (shouldRelease)" branch must exist in map.tsx');

  const lockReleaseIdx = mapSrc.indexOf('rerouteLockRef.current = false', shouldReleaseIdx);
  assert.ok(lockReleaseIdx !== -1, 'rerouteLockRef.current = false must appear after if (shouldRelease)');

  const nextRerouteIdx = mapSrc.indexOf('if (shouldReroute && !rerouteLockRef.current)', lockReleaseIdx);
  assert.ok(nextRerouteIdx !== -1, 'next reroute branch must exist after the shouldRelease block');

  const resetIdx = mapSrc.indexOf('onRouteCountRef.current = 0', lockReleaseIdx);
  assert.ok(
    resetIdx !== -1 && resetIdx < nextRerouteIdx,
    'onRouteCountRef.current = 0 must appear inside the back-on-route shouldRelease block — ' +
    'without it, stale within-corridor ticks can release the next reroute lock too early',
  );
});

test('map.tsx resets onRouteCountRef to 0 inside the safety-net setTimeout callback', () => {
  const safetyNetIdx = mapSrc.indexOf('rerouteSafetyTimerRef.current = setTimeout');
  assert.ok(safetyNetIdx !== -1, 'safety-net setTimeout must exist in map.tsx');

  const timerCloseIdx = mapSrc.indexOf('}, 60_000);', safetyNetIdx);
  assert.ok(timerCloseIdx !== -1, 'safety-net setTimeout closing "}, 60_000);" must exist');

  const resetIdx = mapSrc.indexOf('onRouteCountRef.current = 0', safetyNetIdx);
  assert.ok(
    resetIdx !== -1 && resetIdx < timerCloseIdx,
    'onRouteCountRef.current = 0 must appear inside the safety-net setTimeout callback — ' +
    'without it, stale within-corridor ticks can release the next reroute lock too early',
  );
});

// ── source-level wiring: fetch-failed release path ───────────────────────────
//
// A failed request releases the lock immediately so a later, fresh off-route
// streak can retry. The counter must reset in this exact catch block; a global
// occurrence count is not sufficient because the other release paths may still
// contain their resets.

test('map.tsx resets offRouteCountRef to 0 in the failed-reroute fetch catch block', () => {
  const rerouteFetchIdx = mapSrc.indexOf('const newRoute = usablePrefetch');
  assert.ok(rerouteFetchIdx !== -1, 'reroute fetch must exist in map.tsx');

  const catchIdx = mapSrc.indexOf('} catch {', rerouteFetchIdx);
  assert.ok(catchIdx !== -1, 'reroute fetch must have a catch block');

  const lockReleaseIdx = mapSrc.indexOf('rerouteLockRef.current = false', catchIdx);
  assert.ok(lockReleaseIdx !== -1, 'failed-reroute catch must release rerouteLockRef');

  // Anchor the end of this exact catch body, rather than accepting a reset from
  // some later part of the surrounding GPS handler.
  const catchBodyEndIdx = mapSrc.indexOf(
    'if (!voiceOnRef.current) showMutedRerouteFailure();',
    lockReleaseIdx,
  );
  assert.ok(catchBodyEndIdx !== -1, 'failed-reroute catch must retain its failure notification path');

  const resetIdx = mapSrc.indexOf('offRouteCountRef.current = 0', lockReleaseIdx);
  assert.ok(
    resetIdx !== -1 && resetIdx < catchBodyEndIdx,
    'offRouteCountRef.current = 0 must appear after rerouteLockRef releases inside the failed-reroute ' +
    'catch block — otherwise stale ticks can make the recovered network reroute immediately',
  );
});

// ── source-level wiring: all resets present ──────────────────────────────────

test('offRouteCountRef.current = 0 appears at least four times in map.tsx (three release sites plus stopDrive)', () => {
  // We expect at least 4 occurrences:
  //   1. back-on-route shouldRelease branch
  //   2. safety-net timer callback
  //   3. fetch-failed catch block
  //   4. stopDrive body
  let count = 0;
  let pos = -1;
  while ((pos = mapSrc.indexOf('offRouteCountRef.current = 0', pos + 1)) !== -1) {
    count++;
  }
  assert.ok(
    count >= 4,
    `Expected offRouteCountRef.current = 0 to appear at least 4 times in map.tsx ` +
    `(back-on-route, safety-net, fetch-failed catch, stopDrive) but found ${count}`,
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
//
// Mirror the counter / lock / release contract with plain variables.
// Production equivalents:
//   rerouteLockRef.current   → lock
//   offRouteCountRef.current → offCount
//   OFF_ROUTE_CONSECUTIVE    → THRESHOLD

const THRESHOLD = 3;

interface State {
  lock: boolean;
  offCount: number;
}

function makeState(): State {
  return { lock: false, offCount: 0 };
}

/** Mirror: tick that accumulates while lock is held. */
function tickOffRoute(s: State): void {
  s.offCount += 1;
}

/** Mirror: acquireLock when shouldReroute fires. */
function acquireLock(s: State): void {
  s.lock = true;
}

/** Mirror: back-on-route release (shouldRelease path). */
function releaseViaOnRoute(s: State): void {
  s.lock = false;
  s.offCount = 0; // ← the fix this task verifies
}

/** Mirror: safety-net timer release. */
function releaseViaSafetyNet(s: State): void {
  s.lock = false;
  s.offCount = 0; // ← the fix this task verifies
}

/** Mirror: fetchRoute failure catch releases the lock for a later retry. */
function releaseViaFailedFetch(s: State): void {
  s.lock = false;
  s.offCount = 0; // ← the fix this task verifies
}

/** Mirror: has the current off-route count reached the reroute threshold? */
function wouldReroute(s: State): boolean {
  return !s.lock && s.offCount >= THRESHOLD;
}

// ── back-on-route release tests ───────────────────────────────────────────────

test('offCount is reset when the lock releases via the back-on-route path', () => {
  const s = makeState();
  acquireLock(s);
  // Two ticks arrive while the lock is held
  tickOffRoute(s);
  tickOffRoute(s);
  assert.strictEqual(s.offCount, 2, 'pre-condition: 2 ticks arrived while locked');

  releaseViaOnRoute(s);
  assert.strictEqual(s.offCount, 0, 'offCount must be 0 after back-on-route release');
  assert.strictEqual(s.lock, false, 'lock must be false after back-on-route release');
});

test('a single off-route tick after back-on-route release does NOT immediately reroute', () => {
  const s = makeState();
  acquireLock(s);
  tickOffRoute(s);
  tickOffRoute(s); // count = 2 while locked
  releaseViaOnRoute(s); // resets count to 0

  // One fresh off-route tick post-release
  tickOffRoute(s);
  assert.strictEqual(s.offCount, 1, 'offCount must be 1 after one fresh tick');
  assert.ok(!wouldReroute(s), 'a single tick after release must NOT trigger a reroute');
});

test('back-on-route release requires THRESHOLD fresh ticks before the next reroute', () => {
  const s = makeState();
  acquireLock(s);
  tickOffRoute(s);
  tickOffRoute(s); // stale ticks while locked
  releaseViaOnRoute(s);

  // Fresh streak post-release
  tickOffRoute(s); // 1
  assert.ok(!wouldReroute(s));
  tickOffRoute(s); // 2
  assert.ok(!wouldReroute(s));
  tickOffRoute(s); // 3 — now THRESHOLD is reached
  // At this point offCount+1 would be 4, but the 3rd tick itself triggers
  assert.strictEqual(s.offCount, 3);
  // Simulate the trigger: count >= THRESHOLD
  assert.ok(s.offCount >= THRESHOLD, 'reroute must require THRESHOLD fresh ticks');
});

// ── safety-net release tests ──────────────────────────────────────────────────

test('offCount is reset when the lock releases via the safety-net timer', () => {
  const s = makeState();
  acquireLock(s);
  tickOffRoute(s);
  tickOffRoute(s);
  assert.strictEqual(s.offCount, 2, 'pre-condition: 2 ticks while locked');

  releaseViaSafetyNet(s);
  assert.strictEqual(s.offCount, 0, 'offCount must be 0 after safety-net release');
  assert.strictEqual(s.lock, false, 'lock must be false after safety-net release');
});

test('a single off-route tick after safety-net release does NOT immediately reroute', () => {
  const s = makeState();
  acquireLock(s);
  tickOffRoute(s);
  tickOffRoute(s);
  releaseViaSafetyNet(s);

  tickOffRoute(s);
  assert.strictEqual(s.offCount, 1);
  assert.ok(!wouldReroute(s), 'a single tick after safety-net release must NOT trigger a reroute');
});

test('safety-net release requires THRESHOLD fresh ticks before the next reroute', () => {
  const s = makeState();
  acquireLock(s);
  tickOffRoute(s);
  tickOffRoute(s);
  releaseViaSafetyNet(s);

  tickOffRoute(s); // 1
  assert.ok(!wouldReroute(s));
  tickOffRoute(s); // 2
  assert.ok(!wouldReroute(s));
  tickOffRoute(s); // 3 — threshold reached
  assert.ok(s.offCount >= THRESHOLD);
});

// ── fetch-failed release tests ───────────────────────────────────────────────

test('a failed fetch resets the counter so the next reroute needs THRESHOLD fresh off-route ticks', () => {
  const s = makeState();
  acquireLock(s);
  tickOffRoute(s);
  tickOffRoute(s); // stale ticks accumulated while the failed request was in flight

  releaseViaFailedFetch(s);
  assert.strictEqual(s.lock, false, 'failed fetch must release the reroute lock');
  assert.strictEqual(s.offCount, 0, 'failed fetch must discard the stale off-route streak');

  tickOffRoute(s); // 1 fresh tick after network recovery
  assert.ok(!wouldReroute(s), 'one fresh tick after a failed fetch must not reroute');
  tickOffRoute(s); // 2
  assert.ok(!wouldReroute(s), 'two fresh ticks after a failed fetch must not reroute');
  tickOffRoute(s); // 3
  assert.ok(
    wouldReroute(s),
    'the third fresh off-route tick after a failed fetch must be the next eligible reroute',
  );
});

// ── without the reset — demonstrating the bug ────────────────────────────────

test('WITHOUT the reset, a single tick after lock release would immediately reroute (bug demo)', () => {
  // Reproduce the original bug by NOT calling the reset
  const s = makeState();
  acquireLock(s);
  tickOffRoute(s);
  tickOffRoute(s); // count = 2 while locked

  // Buggy release — no reset
  s.lock = false; // but s.offCount stays at 2

  // One fresh tick
  tickOffRoute(s); // count = 3 → immediately satisfies THRESHOLD
  assert.ok(
    s.offCount >= THRESHOLD,
    'bug confirmed: without the reset, 2 stale ticks + 1 fresh tick = instant reroute',
  );
});

test('WITH the reset, the same scenario requires 3 fresh ticks (bug is fixed)', () => {
  const s = makeState();
  acquireLock(s);
  tickOffRoute(s);
  tickOffRoute(s);

  releaseViaOnRoute(s); // resets count

  // One fresh tick — must NOT trigger
  tickOffRoute(s);
  assert.ok(s.offCount < THRESHOLD, 'fix confirmed: 1 fresh tick after reset is not enough to reroute');
});

// ── rapid double-tick scenario (the motivating bug) ──────────────────────────
//
// Scenario: GPS fires off-route tick 1 → reroute fires → lock=true.
// GPS fires off-route tick 2 while lock is held → offCount=1 (lock blocked the reroute).
// Fetch completes, driver gets back on route → shouldRelease=true → lock drops.
// Without the reset: the next off-route tick sees offCount=1; two more ticks = instant reroute.
// With the reset: offCount=0; needs 3 fresh ticks.

test('rapid double-tick scenario: lock drop resets the counter so the next streak needs 3 ticks', () => {
  const s = makeState();

  // Tick 1: not locked, count hits threshold → reroute fires
  tickOffRoute(s); // 1
  tickOffRoute(s); // 2
  tickOffRoute(s); // 3 — shouldReroute=true
  acquireLock(s);

  // Tick 4 and 5 arrive while lock is held
  tickOffRoute(s); // 4 → offCount=4
  tickOffRoute(s); // 5 → offCount=5

  // Driver gets back on route → lock releases
  releaseViaOnRoute(s);
  assert.strictEqual(s.offCount, 0, 'rapid double-tick: offCount must be 0 after lock drop');

  // Next off-route streak must require full 3 ticks
  tickOffRoute(s); assert.ok(s.offCount < THRESHOLD);
  tickOffRoute(s); assert.ok(s.offCount < THRESHOLD);
  tickOffRoute(s); assert.ok(s.offCount >= THRESHOLD, 'third fresh tick must reach threshold');
});

// ── on-route lock-release mirror ─────────────────────────────────────────────

interface OnRouteState {
  lock: boolean;
  onCount: number;
}

function makeOnRouteState(): OnRouteState {
  return { lock: false, onCount: 0 };
}

function tickOnRoute(s: OnRouteState): boolean {
  const { newCount, shouldRelease } = advanceOnRouteCounter(true, s.onCount);
  s.onCount = newCount;
  if (s.lock && shouldRelease) s.lock = false;
  return shouldRelease;
}

function acquireRerouteLock(s: OnRouteState): void {
  s.lock = true;
}

function releaseOnRouteLockViaBackOnRoute(s: OnRouteState): void {
  s.lock = false;
  s.onCount = 0;
}

function releaseOnRouteLockViaSafetyNet(s: OnRouteState): void {
  s.lock = false;
  s.onCount = 0;
}

test('back-on-route release makes a new reroute require all fresh on-route readings', () => {
  const s = makeOnRouteState();
  acquireRerouteLock(s);
  tickOnRoute(s); // stale tick accumulated during the prior lock
  releaseOnRouteLockViaBackOnRoute(s);

  acquireRerouteLock(s);
  for (let i = 1; i < ON_ROUTE_CONSECUTIVE; i++) {
    assert.ok(!tickOnRoute(s), `fresh reading ${i} must not release the new lock`);
    assert.ok(s.lock, `lock must remain held after only ${i} fresh reading(s)`);
  }
  assert.ok(tickOnRoute(s), `fresh reading ${ON_ROUTE_CONSECUTIVE} may release the new lock`);
});

test('safety-net release makes a new reroute require all fresh on-route readings', () => {
  const s = makeOnRouteState();
  acquireRerouteLock(s);
  tickOnRoute(s); // stale tick accumulated during the prior lock
  releaseOnRouteLockViaSafetyNet(s);

  acquireRerouteLock(s);
  for (let i = 1; i < ON_ROUTE_CONSECUTIVE; i++) {
    assert.ok(!tickOnRoute(s), `fresh reading ${i} must not release the new lock`);
    assert.ok(s.lock, `lock must remain held after only ${i} fresh reading(s)`);
  }
  assert.ok(tickOnRoute(s), `fresh reading ${ON_ROUTE_CONSECUTIVE} may release the new lock`);
});
