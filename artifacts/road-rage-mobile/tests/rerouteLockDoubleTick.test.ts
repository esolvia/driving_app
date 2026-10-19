/**
 * Tests for the rapid double-tick reroute race (#511).
 *
 * Scenario: the GPS poll fires twice in quick succession — both readings are
 * off-route — before the first reroute fetch has settled.  Without the two
 * protection layers in place the RECALCULATING banner can get permanently stuck.
 *
 * Two independent protection layers are verified:
 *
 *   A. Counter-reset guard — advanceOffRouteCounter resets the counter to 0
 *      at the moment the threshold is crossed, so an immediate second off-route
 *      tick cannot produce shouldReroute=true again (counter starts fresh from 1).
 *
 *   B. Lock guard — even if shouldReroute=true arrives on the second tick,
 *      rerouteLockRef.current is already true (set synchronously before the
 *      fetch await), so the second tick's reroute branch is skipped entirely.
 *
 * After both ticks the banner state must resolve to NOT recalculating:
 *   - setIsRecalculating(false) is called when the fetch succeeds (banner clears)
 *   - setIsRecalculating(false) is called when the fetch fails  (banner clears)
 *
 * The pure state machine is the same model used by rerouteLock.test.ts; it
 * mirrors the GPS-tick handler in app/map.tsx without importing React.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  advanceOffRouteCounter,
  OFF_ROUTE_CONSECUTIVE,
  ON_ROUTE_CONSECUTIVE,
} from '../lib/offRoute';

const ROOT = join(import.meta.dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

// ─── Pure state machine ───────────────────────────────────────────────────────
//
// Mirrors the GPS-tick handler in app/map.tsx.  All state is plain objects so
// tests can exercise every branch without React refs or timers.

const ON_ROUTE_CONSECUTIVE_LOCAL = ON_ROUTE_CONSECUTIVE; // 2

interface LockState {
  rerouteLock: boolean;
  rerouteRouteReady: boolean;
  onRouteCount: number;
  /** Tracks how many times setIsRecalculating(true) was called. */
  recalculatingSetTrue: number;
  /** Tracks how many times setIsRecalculating(false) was called. */
  recalculatingSetFalse: number;
  safetyTimer: ReturnType<typeof setTimeout> | null;
}

function freshState(): LockState {
  return {
    rerouteLock: false,
    rerouteRouteReady: false,
    onRouteCount: 0,
    recalculatingSetTrue: 0,
    recalculatingSetFalse: 0,
    safetyTimer: null,
  };
}

/**
 * Simulate one GPS tick.
 *
 * @param offNow        true when the position is outside the route corridor
 * @param shouldReroute true when advanceOffRouteCounter returns shouldReroute=true
 * @param fetchResult   null = fetch still in-flight; 'success' / 'failure' = outcome
 */
function simulateTick(
  state: LockState,
  offNow: boolean,
  shouldReroute: boolean,
  fetchResult: 'success' | 'failure' | null,
): LockState {
  let {
    rerouteLock,
    rerouteRouteReady,
    onRouteCount,
    recalculatingSetTrue,
    recalculatingSetFalse,
    safetyTimer,
  } = state;

  // ── release path: GPS confirms driver is back on the new route ─────────────
  if (rerouteLock && rerouteRouteReady) {
    if (!offNow) {
      onRouteCount += 1;
      if (onRouteCount >= ON_ROUTE_CONSECUTIVE_LOCAL) {
        rerouteLock = false;
        rerouteRouteReady = false;
        onRouteCount = 0;
        if (safetyTimer !== null) {
          clearTimeout(safetyTimer);
          safetyTimer = null;
        }
      }
    } else {
      onRouteCount = 0;
    }
  } else if (!rerouteLock) {
    onRouteCount = 0;
  }

  // ── acquisition path: threshold crossed and lock is free ───────────────────
  if (shouldReroute && !rerouteLock) {
    // Lock set synchronously before the await — mirrors map.tsx
    rerouteLock = true;
    onRouteCount = 0;
    recalculatingSetTrue += 1; // setIsRecalculating(true)

    if (fetchResult === 'success') {
      recalculatingSetFalse += 1; // setIsRecalculating(false) in try block
      rerouteRouteReady = true;
      safetyTimer = setTimeout(() => {
        /* safety net — cleared in tests */
      }, 60_000);
    } else if (fetchResult === 'failure') {
      recalculatingSetFalse += 1; // setIsRecalculating(false) in catch block
      rerouteLock = false;        // fetch failure releases immediately
    }
    // fetchResult === null → fetch still in-flight; banner stays true
  }

  return {
    rerouteLock,
    rerouteRouteReady,
    onRouteCount,
    recalculatingSetTrue,
    recalculatingSetFalse,
    safetyTimer,
  };
}

// ─── Layer A: counter-reset guard ─────────────────────────────────────────────
//
// advanceOffRouteCounter resets to 0 when the threshold fires.  An immediate
// second off-route tick cannot produce shouldReroute=true because it starts
// building from 1, not from OFF_ROUTE_CONSECUTIVE-1.

describe('rapid double-tick — counter-reset guard (Layer A)', () => {
  test('threshold tick resets counter to 0; immediate follow-up does NOT produce shouldReroute', () => {
    // Build the counter up to one tick below threshold
    let count = 0;
    for (let i = 0; i < OFF_ROUTE_CONSECUTIVE - 1; i++) {
      const r = advanceOffRouteCounter(true, count);
      count = r.newCount;
      assert.strictEqual(r.shouldReroute, false, `no reroute at count ${i + 1}`);
    }

    // Final tick: crosses threshold — shouldReroute=true, counter resets to 0
    const threshold = advanceOffRouteCounter(true, count);
    assert.strictEqual(threshold.shouldReroute, true, 'threshold tick fires reroute');
    assert.strictEqual(threshold.newCount, 0, 'counter reset to 0 at threshold');

    // Immediate second tick (simulated poll overlap) — starts from 0
    const overlap = advanceOffRouteCounter(true, threshold.newCount);
    assert.strictEqual(
      overlap.shouldReroute,
      false,
      'overlap tick must NOT fire a second reroute — counter was just reset',
    );
    assert.strictEqual(overlap.newCount, 1, 'overlap tick only increments counter to 1');
  });

  test('two rapid off-route ticks at threshold produce exactly one reroute signal', () => {
    // Build to threshold - 1
    let count = 0;
    for (let i = 0; i < OFF_ROUTE_CONSECUTIVE - 1; i++) {
      count = advanceOffRouteCounter(true, count).newCount;
    }

    // Tick 1: fires reroute
    const t1 = advanceOffRouteCounter(true, count);
    // Tick 2: immediate follow-up
    const t2 = advanceOffRouteCounter(true, t1.newCount);

    const totalReroutes = (t1.shouldReroute ? 1 : 0) + (t2.shouldReroute ? 1 : 0);
    assert.strictEqual(totalReroutes, 1, 'exactly one reroute signal from two rapid ticks');
  });

  test('immediate overlap ticks (fewer than a full new streak) do not produce shouldReroute=true', () => {
    // Build to threshold - 1
    let count = 0;
    for (let i = 0; i < OFF_ROUTE_CONSECUTIVE - 1; i++) {
      count = advanceOffRouteCounter(true, count).newCount;
    }
    // Threshold tick — fires and resets counter to 0
    const threshold = advanceOffRouteCounter(true, count);
    assert.ok(threshold.shouldReroute);
    assert.strictEqual(threshold.newCount, 0);

    // Overlap ticks that arrive before a new full streak can form.
    // A new streak would need OFF_ROUTE_CONSECUTIVE - 1 more ticks to be
    // one below threshold, so we verify the ticks that arrive before that.
    let c = threshold.newCount;
    for (let i = 0; i < OFF_ROUTE_CONSECUTIVE - 1; i++) {
      const r = advanceOffRouteCounter(true, c);
      assert.strictEqual(
        r.shouldReroute,
        false,
        `overlap tick ${i + 1} (of ${OFF_ROUTE_CONSECUTIVE - 1} sub-threshold ticks) must not produce a second reroute`,
      );
      c = r.newCount;
    }
  });
});

// ─── Layer B: lock guard ──────────────────────────────────────────────────────
//
// rerouteLockRef is set to true synchronously before the fetch await.  Even if
// shouldReroute=true arrives on the second tick, the lock check blocks it.

describe('rapid double-tick — lock guard (Layer B)', () => {
  test('shouldReroute=true on the second tick is suppressed by the held lock', () => {
    // Tick 1: acquire lock with successful fetch
    let state = simulateTick(freshState(), false, true, 'success');
    assert.ok(state.rerouteLock, 'lock held after first reroute');
    assert.strictEqual(state.recalculatingSetTrue, 1, 'banner shown exactly once');
    assert.strictEqual(state.recalculatingSetFalse, 1, 'banner cleared once (fetch done)');

    // Tick 2: shouldReroute=true (worst-case overlap) — lock must block it
    const before = { ...state };
    state = simulateTick(state, false, true, 'success');
    assert.ok(state.rerouteLock, 'lock still held — second reroute suppressed');
    assert.strictEqual(
      state.recalculatingSetTrue,
      before.recalculatingSetTrue,
      'setIsRecalculating(true) NOT called a second time',
    );
    assert.strictEqual(
      state.recalculatingSetFalse,
      before.recalculatingSetFalse,
      'setIsRecalculating(false) NOT called an extra time',
    );

    if (state.safetyTimer) clearTimeout(state.safetyTimer);
  });

  test('banner call counts stay at 1/1 across any number of locked overlap ticks', () => {
    let state = simulateTick(freshState(), false, true, 'success');

    // offNow=true: driver is still off-route during the overlap, so the on-route
    // counter never advances and the lock is never accidentally released.
    for (let i = 0; i < 10; i++) {
      state = simulateTick(state, true, true, 'success');
    }

    assert.strictEqual(state.recalculatingSetTrue, 1, 'setIsRecalculating(true) called exactly once');
    assert.strictEqual(state.recalculatingSetFalse, 1, 'setIsRecalculating(false) called exactly once');

    if (state.safetyTimer) clearTimeout(state.safetyTimer);
  });
});

// ─── UI state resolves to not-recalculating ───────────────────────────────────

describe('rapid double-tick — banner resolves to not-recalculating', () => {
  test('after a successful fetch the banner is cleared regardless of overlap ticks', () => {
    // Tick 1 fires reroute; fetch succeeds → banner cleared
    let state = simulateTick(freshState(), false, true, 'success');
    assert.strictEqual(state.recalculatingSetFalse, 1, 'banner cleared right after success');

    // Two on-route ticks release the lock
    state = simulateTick(state, false, false, null); // tick 1: onRouteCount=1, lock held
    assert.ok(state.rerouteLock, 'lock still held after 1 on-route tick');
    state = simulateTick(state, false, false, null); // tick 2: release
    assert.strictEqual(state.rerouteLock, false, 'lock released after 2nd on-route tick');

    // Banner was only ever toggled by the single reroute cycle
    assert.strictEqual(state.recalculatingSetTrue, 1, 'banner set exactly once');
    assert.strictEqual(state.recalculatingSetFalse, 1, 'banner cleared exactly once');
    assert.strictEqual(state.safetyTimer, null, 'safety timer cancelled on GPS confirmation');
  });

  test('double-tick then clean confirmation: banner off, lock off, counts at 1/1', () => {
    // Tick 1: reroute fires, fetch succeeds
    let state = simulateTick(freshState(), false, true, 'success');
    assert.strictEqual(state.recalculatingSetFalse, 1, 'banner cleared right after success');

    // Two on-route ticks release the lock
    state = simulateTick(state, false, false, null); // tick 1: onRouteCount=1, lock held
    assert.ok(state.rerouteLock, 'lock still held after 1 on-route tick');
    state = simulateTick(state, false, false, null); // tick 2: release
    assert.strictEqual(state.rerouteLock, false, 'lock released after 2nd on-route tick');

    // Banner was only ever toggled by the single reroute cycle
    assert.strictEqual(state.recalculatingSetTrue, 1, 'banner set exactly once');
    assert.strictEqual(state.recalculatingSetFalse, 1, 'banner cleared exactly once');
    assert.strictEqual(state.safetyTimer, null, 'safety timer cancelled on GPS confirmation');
  });

  test('double-tick then clean confirmation: banner off, lock off, counts at 1/1', () => {
    // Tick 1: reroute fires, fetch succeeds
    let state = simulateTick(freshState(), false, true, 'success');
    assert.strictEqual(state.recalculatingSetFalse, 1, 'banner cleared right after success');

    // Two on-route ticks release the lock
    state = simulateTick(state, false, false, null); // tick 1: onRouteCount=1, lock held
    assert.ok(state.rerouteLock, 'lock still held after 1 on-route tick');
    state = simulateTick(state, false, false, null); // tick 2: release
    assert.strictEqual(state.rerouteLock, false, 'lock released after 2nd on-route tick');

    // Banner was only ever toggled by the single reroute cycle
    assert.strictEqual(state.recalculatingSetTrue, 1, 'banner set exactly once');
    assert.strictEqual(state.recalculatingSetFalse, 1, 'banner cleared exactly once');
    assert.strictEqual(state.safetyTimer, null, 'safety timer cancelled on GPS confirmation');
  });

  test('double-tick then clean confirmation: banner off, lock off, counts at 1/1', () => {
    // Tick 1: reroute fires, fetch succeeds
    let state = simulateTick(freshState(), false, true, 'success');
    // Tick 2: overlap — both layers block a second reroute
    state = simulateTick(state, false, true, null);
    // Two on-route ticks release the lock
    state = simulateTick(state, false, false, null);
    state = simulateTick(state, false, false, null);

    assert.strictEqual(state.rerouteLock, false, 'lock is off after GPS confirmation');
    assert.strictEqual(state.recalculatingSetTrue, 1, 'banner shown exactly once total');
    assert.strictEqual(state.recalculatingSetFalse, 1, 'banner cleared exactly once total');
  });
});

// ─── Structural: map.tsx synchronous lock-before-await ───────────────────────
//
// The lock must be set BEFORE the first await so any concurrent GPS tick that
// arrives before the fetch resolves sees the lock already held.

describe('map.tsx — structural: lock set synchronously before fetch await', () => {
  test('rerouteLockRef.current = true appears before the fetchRoute call', () => {
    const lockIdx = mapSrc.indexOf('rerouteLockRef.current = true');
    assert.ok(lockIdx !== -1, 'rerouteLockRef.current = true must exist in map.tsx');
    // Search for the fetchRoute await that appears AFTER the lock assignment in
    // the same reroute block — there are multiple fetchRoute calls in the file.
    const fetchIdx = mapSrc.indexOf('await fetchRouteFast(', lockIdx);
    assert.ok(fetchIdx !== -1, 'await fetchRouteFast must follow the lock assignment');
    assert.ok(
      lockIdx < fetchIdx,
      'lock must be set before the fetchRoute await — prevents race with concurrent GPS ticks',
    );
  });

  test('setIsRecalculating(true) is called before the fetchRoute await', () => {
  const bannerOnIdx = mapSrc.indexOf('setIsRecalculating(true)');
    assert.ok(bannerOnIdx !== -1, 'setIsRecalculating(true) must exist in map.tsx');
    const fetchIdx = mapSrc.indexOf('await fetchRouteFast(', bannerOnIdx);
    assert.ok(fetchIdx !== -1, 'await fetchRouteFast must follow setIsRecalculating(true)');
    assert.ok(
      bannerOnIdx < fetchIdx,
      'setIsRecalculating(true) must be called before the fetch await',
    );
  });
});

// ─── Shared helper: brace-counted block extractor ────────────────────────────
//
// Fixed-size character slices are fragile — the catch block is currently ~1 160
// characters, so a 600-char window silently misses half of it.  This helper
// walks matching braces to return the complete `{ … }` body so every structural
// assertion covers the real block, not an arbitrary prefix.

function extractBraceBlock(src: string, openBraceIdx: number): string {
  // openBraceIdx must point at the '{' that opens the block.
  let depth = 1;
  let i = openBraceIdx + 1;
  while (i < src.length && depth > 0) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') depth--;
    i++;
  }
  return src.slice(openBraceIdx, i);
}

// '} catch {' — the opening '{' of the catch body is the LAST character of
// that 9-char literal, i.e. catchIdx + 8.
const CATCH_OPEN_OFFSET = '} catch '.length; // 8

// ─── Structural: banner cleared in both fetch outcomes ────────────────────────

describe('map.tsx — structural: setIsRecalculating(false) in both try and catch', () => {
  const bannerOnIdx = mapSrc.indexOf('setIsRecalculating(true)');
  const catchIdx    = mapSrc.indexOf('} catch {', bannerOnIdx);
  // Full catch body, brace-counted so no line is silently truncated.
  const catchBody = catchIdx !== -1
    ? extractBraceBlock(mapSrc, catchIdx + CATCH_OPEN_OFFSET)
    : '';

  test('setIsRecalculating(false) appears in the successful-fetch path (try block)', () => {
    // The success call appears between setIsRecalculating(true) and the catch block.
    const successSlice = mapSrc.slice(bannerOnIdx, catchIdx);
    assert.ok(
      successSlice.includes('setIsRecalculating(false)'),
      'setIsRecalculating(false) must appear in the try block (success path)',
    );
  });

  test('setIsRecalculating(false) appears in the fetch-failure path (catch block)', () => {
    assert.ok(catchIdx !== -1, 'catch block must exist after the reroute fetch');
    assert.ok(
      catchBody.includes('setIsRecalculating(false)'),
      'setIsRecalculating(false) must appear in the full catch block (failure path)',
    );
  });

  test('rerouteLockRef.current = false appears in the catch block — prevents stuck lock', () => {
    assert.ok(catchIdx !== -1, 'catch block must exist');
    assert.ok(
      catchBody.includes('rerouteLockRef.current = false'),
      'catch block must release the lock — stuck lock would permanently block future reroutes',
    );
  });
});

// ─── Structural: setRouteFoundFlash(true) must only appear in the success arm ─
//
// The reroute block has four code paths:
//   1. Stale-generation early-return guard — trip ended mid-fetch, calls
//      setIsRecalculating(false) then returns.  Must NOT flash "New route found".
//   2. Destination-changed early-return guard — OLD route arrived after a
//      destination change; calls setIsRecalculating(false) then returns.  Must NOT flash.
//   3. Success arm — setRoute(newRoute) then setRouteFoundFlash(true).  ONLY valid site.
//   4. catch block — fetch failed; calls setIsRecalculating(false) and releases
//      the lock.  Must NOT flash.

describe('map.tsx — structural: setRouteFoundFlash(true) is success-arm-only', () => {
  // Anchor: setIsRecalculating(true) is unique in map.tsx — it marks the start
  // of the reroute sequence, so all slice anchors are relative to it.
  const bannerOnIdx = mapSrc.indexOf('setIsRecalculating(true)');
  const catchIdx    = mapSrc.indexOf('} catch {', bannerOnIdx);
  const setRouteIdx = mapSrc.indexOf('setRoute(newRoute)', bannerOnIdx);
  const flashIdx    = mapSrc.indexOf('setRouteFoundFlash(true)', bannerOnIdx);

  // Full catch body via brace counting — never truncated by a fixed char limit.
  const catchBody = catchIdx !== -1
    ? extractBraceBlock(mapSrc, catchIdx + CATCH_OPEN_OFFSET)
    : '';

  // The whole reroute block: from setIsRecalculating(true) through the end of
  // the catch close-brace.  Used to count total occurrences of the flash call.
  const rerouteBlockEnd = catchIdx !== -1
    ? catchIdx + CATCH_OPEN_OFFSET + catchBody.length
    : -1;
  const rerouteBlock = rerouteBlockEnd !== -1
    ? mapSrc.slice(bannerOnIdx, rerouteBlockEnd)
    : '';

  test('setRouteFoundFlash(true) exists in map.tsx', () => {
    assert.ok(flashIdx !== -1, 'setRouteFoundFlash(true) must exist in map.tsx');
  });

  test('setRouteFoundFlash(true) is NOT in the catch block — failed reroute must never flash "New route found"', () => {
    assert.ok(catchIdx !== -1, 'catch block must exist after setIsRecalculating(true)');
    // catchBody is the complete brace-counted block, not a fixed-size slice.
    assert.ok(
      !catchBody.includes('setRouteFoundFlash(true)'),
      'setRouteFoundFlash(true) must NOT appear anywhere in the full catch block',
    );
  });

  test('setRouteFoundFlash(true) comes AFTER setRoute(newRoute) — confirming it is in the success arm', () => {
    assert.ok(setRouteIdx !== -1, 'setRoute(newRoute) must exist in the success path');
    assert.ok(flashIdx    !== -1, 'setRouteFoundFlash(true) must exist');
    assert.ok(
      flashIdx > setRouteIdx,
      'setRouteFoundFlash(true) must come after setRoute(newRoute) — it is a success-only side-effect',
    );
  });

  test('setRouteFoundFlash(true) is NOT in the stale-generation early-return guard', () => {
    // Guard 1: if (rerouteGen !== reroutePrefetchGenRef.current) { setIsRecalculating(false); return; }
    // It sits inside the try block, BEFORE setRoute(newRoute).
    const guard1Idx = mapSrc.indexOf('rerouteGen !== reroutePrefetchGenRef.current', bannerOnIdx);
    assert.ok(guard1Idx !== -1, 'stale-generation guard must exist in the reroute try block');
    const guard1Slice = mapSrc.slice(guard1Idx, setRouteIdx);
    assert.ok(
      !guard1Slice.includes('setRouteFoundFlash(true)'),
      'stale-generation early-return guard must NOT call setRouteFoundFlash(true)',
    );
  });

  test('setRouteFoundFlash(true) is NOT in the destination-changed early-return guard', () => {
    const guard2Idx = mapSrc.indexOf('destinationRef.current !== rerouteDest', bannerOnIdx);
    assert.ok(guard2Idx !== -1, 'destination-changed guard must exist in the reroute try block');
    const guard2Slice = mapSrc.slice(guard2Idx, setRouteIdx);
    assert.ok(
      !guard2Slice.includes('setRouteFoundFlash(true)'),
      'destination-changed early-return guard must NOT call setRouteFoundFlash(true)',
    );
  });

  test('setRouteFoundFlash(true) appears between setRoute(newRoute) and the catch block — success arm only', () => {
    const successArm = mapSrc.slice(setRouteIdx, catchIdx);
    assert.ok(
      successArm.includes('setRouteFoundFlash(true)'),
      'setRouteFoundFlash(true) must appear between setRoute(newRoute) and the catch block',
    );
  });

  test('exactly one setRouteFoundFlash(true) call exists across the entire reroute block (try + catch)', () => {
    // rerouteBlock spans from setIsRecalculating(true) through the closing brace
    // of the catch block — the complete reroute handler, both outcomes included.
    // Exactly one occurrence means it can only live in the success arm.
    assert.ok(rerouteBlock.length > 0, 'reroute block must be extractable');
    const occurrences = (rerouteBlock.match(/setRouteFoundFlash\(true\)/g) ?? []).length;
    assert.strictEqual(
      occurrences,
      1,
      `expected exactly 1 setRouteFoundFlash(true) in the reroute block, found ${occurrences} — the flash must appear only in the success arm`,
    );
  });
});

// ─── Structural: routeFoundFlash cleared on trip end ─────────────────────────
//
// If the driver ends a trip while the 2-second "New route found" flash is still
// visible, stopDrive must:
//   1. Call setRouteFoundFlash(false) — hides the banner immediately.
//   2. Cancel routeFoundTimerRef — prevents a deferred setRouteFoundFlash(false)
//      from firing on the next trip and bleeding the banner into it.
// Both resets must appear in the same cleanup sequence as setIsRecalculating(false).

describe('map.tsx — structural: routeFoundFlash cleared in stopDrive cleanup', () => {
  test('setRouteFoundFlash(false) appears in the stopDrive cleanup block', () => {
    // The first occurrence of setIsRecalculating(false) is inside the stopDrive
    // cleanup sequence. setRouteFoundFlash(false) must appear within a tight
    // window immediately after it (same logical block).
    const anchorIdx = mapSrc.indexOf('setIsRecalculating(false)');
    assert.ok(anchorIdx !== -1, 'setIsRecalculating(false) must exist in map.tsx');
    const window = mapSrc.slice(anchorIdx, anchorIdx + 400);
    assert.ok(
      window.includes('setRouteFoundFlash(false)'),
      'setRouteFoundFlash(false) must be called in the stopDrive cleanup block alongside setIsRecalculating(false) — otherwise the flash can bleed into the next trip',
    );
  });

  test('clearTimeout(routeFoundTimerRef.current) appears in the stopDrive cleanup block', () => {
    // The timer must also be cancelled so a deferred setRouteFoundFlash(false)
    // that fires after stopDrive cannot corrupt a fresh trip's UI state.
    const anchorIdx = mapSrc.indexOf('setIsRecalculating(false)');
    assert.ok(anchorIdx !== -1, 'setIsRecalculating(false) must exist in map.tsx');
    const window = mapSrc.slice(anchorIdx, anchorIdx + 400);
    assert.ok(
      window.includes('clearTimeout(routeFoundTimerRef.current)'),
      'clearTimeout(routeFoundTimerRef.current) must appear in the stopDrive cleanup block — cancels the deferred flash so it cannot fire on the next trip',
    );
  });

  test('all three — setIsRecalculating(false), setRouteFoundFlash(false), clearTimeout(routeFoundTimerRef) — are co-located in the same cleanup sequence', () => {
    // Verify proximity: the three resets must all fall within a tight character
    // window so a future refactor cannot accidentally split them across branches.
    const recalcIdx = mapSrc.indexOf('setIsRecalculating(false)');
    const flashIdx  = mapSrc.indexOf('setRouteFoundFlash(false)');
    const timerIdx = mapSrc.indexOf('clearTimeout(routeFoundTimerRef.current)');
    assert.ok(recalcIdx !== -1, 'setIsRecalculating(false) must exist');
    assert.ok(flashIdx  !== -1, 'setRouteFoundFlash(false) must exist in map.tsx');
    assert.ok(timerIdx  !== -1, 'clearTimeout(routeFoundTimerRef.current) must exist in map.tsx');
    const span = Math.max(recalcIdx, flashIdx, timerIdx) - Math.min(recalcIdx, flashIdx, timerIdx);
    assert.ok(
      span < 500,
      `setIsRecalculating(false), setRouteFoundFlash(false), and clearTimeout(routeFoundTimerRef) must all appear within the same stopDrive cleanup sequence (span: ${span} chars)`,
    );
  });

  test('routeFoundTimerRef.current is set to null after the clearTimeout in stopDrive', () => {
    // The ref must be nulled out so a later null-check inside the timer callback
    // cannot observe a stale handle and fire redundant state updates.
    const timerIdx = mapSrc.indexOf('clearTimeout(routeFoundTimerRef.current)');
    assert.ok(timerIdx !== -1, 'clearTimeout(routeFoundTimerRef.current) must exist');
    const nearby = mapSrc.slice(timerIdx, timerIdx + 120);
    assert.ok(
      nearby.includes('routeFoundTimerRef.current = null'),
      'routeFoundTimerRef.current must be set to null immediately after clearTimeout in the stopDrive cleanup block',
    );
  });
});

// ─── Structural: RECALCULATING banner tied to isRecalculating state ───────────

describe('map.tsx — structural: RECALCULATING banner state binding', () => {
  test('isRecalculating state variable is declared', () => {
    assert.ok(
      mapSrc.includes('isRecalculating'),
      'map.tsx must declare isRecalculating state',
    );
  });

  test('RECALCULATING banner is conditionally rendered on isRecalculating (or routeFoundFlash)', () => {
    // Banner now covers two phases: "recalculating" and "new route found" flash.
    // Either the simple boolean gate or the combined OR expression is acceptable.
    const hasSimpleGate = mapSrc.includes('isRecalculating &&');
    const hasCombinedGate = mapSrc.includes('isRecalculating || routeFoundFlash');
    assert.ok(
      hasSimpleGate || hasCombinedGate,
      'RECALCULATING banner must be gated on isRecalculating (or the combined isRecalculating || routeFoundFlash expression)',
    );
  });

  test('RECALCULATING text is present in the banner component', () => {
    assert.ok(
      mapSrc.includes('RECALCULATING'),
      'map.tsx must render a RECALCULATING text element',
    );
  });
});

// ─── Structural: setRouteFoundFlash(true) guarded by nav generation ───────────
//
// The reroute fetch is async.  If stopDrive runs while the fetch is in-flight,
// the success callback could still call setRouteFoundFlash(true) and show
// "New route found" on the very next trip's UI.
//
// The protection: the reroute block captures `rerouteGen` from
// `reroutePrefetchGenRef.current` before the await.  After the fetch resolves,
// `if (rerouteGen !== reroutePrefetchGenRef.current) { … return; }` exits early
// — nothing gets installed or flashed.
//
// The tests below go beyond ordering: they verify the guard body contains a
// `return` statement (not merely that the guard text precedes the flash call).
// A guard that cleared state and fell through would pass a plain ordering check
// but would still fire the flash on a dead trip.

describe('map.tsx — structural: setRouteFoundFlash(true) guarded by nav generation', () => {
  test('the generation mismatch block body contains an early return', () => {
    // Locate the opening of the guard conditional, then extract a window that
    // covers the block body (the body is ~7 lines including comments, ~350 chars).
    // The window must contain `return;` — proving the guard short-circuits rather
    // than falling through to setRouteFoundFlash(true).
    const GUARD = 'if (rerouteGen !== reroutePrefetchGenRef.current) {';
    const guardIdx = mapSrc.indexOf(GUARD);
    assert.ok(guardIdx !== -1, `guard "${GUARD}" must exist in map.tsx`);
    // 400 chars covers the full body + closing brace without spilling into
    // the next unrelated conditional (verified against current source).
    const guardBody = mapSrc.slice(guardIdx, guardIdx + 400);
    assert.ok(
      guardBody.includes('return;'),
      'the generation mismatch block must contain "return;" — a fall-through guard does not prevent the flash from firing on a dead trip',
    );
  });

  test('setRouteFoundFlash(true) is not inside the generation mismatch block body', () => {
    // Confirm the flash call is outside the guard's body, i.e. it is only
    // reachable when the guard's condition was false (trip still alive).
    const GUARD = 'if (rerouteGen !== reroutePrefetchGenRef.current) {';
    const guardIdx = mapSrc.indexOf(GUARD);
    assert.ok(guardIdx !== -1, `guard "${GUARD}" must exist`);
    const guardBody = mapSrc.slice(guardIdx, guardIdx + 250);
    assert.ok(
      !guardBody.includes('setRouteFoundFlash(true)'),
      'setRouteFoundFlash(true) must not appear inside the generation mismatch block — it must only run when the guard condition is false (live trip)',
    );
  });

  test('the guard return precedes setRouteFoundFlash(true) in the reroute success scope', () => {
    // Belt-and-suspenders: even if the window above is somehow wrong, confirm
    // that the first `return;` after the guard opening comes before the flash.
    const GUARD = 'if (rerouteGen !== reroutePrefetchGenRef.current) {';
    const guardIdx = mapSrc.indexOf(GUARD);
    assert.ok(guardIdx !== -1, `guard "${GUARD}" must exist`);
    const returnIdx = mapSrc.indexOf('return;', guardIdx);
    assert.ok(returnIdx !== -1, 'return; must exist after the guard');
    const flashTrueIdx = mapSrc.indexOf('setRouteFoundFlash(true)', guardIdx);
    assert.ok(flashTrueIdx !== -1, 'setRouteFoundFlash(true) must exist after the guard');
    assert.ok(
      returnIdx < flashTrueIdx,
      'return; in the mismatch block must precede setRouteFoundFlash(true) — confirms control flow exits before the flash can fire',
    );
  });

  test('setRouteFoundFlash(true) is co-located with setNextStepIdx(0) in the generation-safe block', () => {
    // Both state updates must live in the same guarded region so they always
    // move together; a wide span suggests one drifted outside the guard.
    const GUARD = 'if (rerouteGen !== reroutePrefetchGenRef.current) {';
    const guardIdx = mapSrc.indexOf(GUARD);
    assert.ok(guardIdx !== -1, `guard "${GUARD}" must exist`);
    const stepIdx    = mapSrc.indexOf('setNextStepIdx(0)',    guardIdx);
    const flashIdx   = mapSrc.indexOf('setRouteFoundFlash(true)', guardIdx);
    assert.ok(stepIdx  !== -1, 'setNextStepIdx(0) must appear after the guard');
    assert.ok(flashIdx !== -1, 'setRouteFoundFlash(true) must appear after the guard');
    const span = Math.abs(flashIdx - stepIdx);
    assert.ok(
      span < 400,
      `setRouteFoundFlash(true) and setNextStepIdx(0) must be co-located in the generation-safe block (span: ${span} chars — expected < 400)`,
    );
  });
});

// ─── Structural: setRouteFoundFlash(true) guarded by destination-changed check ─
//
// The reroute fetch is async.  If the driver changes their destination while the
// fetch is in-flight, the result targets the OLD place.  Without the guard the
// success callback would still call setRouteFoundFlash(true) and flash "New route
// found" — silently installing a route to the wrong destination.
//
// The protection: after the fetch resolves, the reroute block checks
//   `if (destinationRef.current !== rerouteDest) { setIsRecalculating(false); rerouteLockRef.current = false; return; }`
// before reaching setRoute(newRoute) or setRouteFoundFlash(true).
//
// These tests verify the guard:
//   1. Exists in the source.
//   2. Contains a `return` statement — a fall-through guard would still flash.
//   3. Precedes setRouteFoundFlash(true) in file order.
//   4. The guard body does NOT itself call setRouteFoundFlash(true).

describe('map.tsx — structural: setRouteFoundFlash(true) guarded by destination-changed check', () => {
  // Anchor on setIsRecalculating(true) — unique reroute start marker — so all
  // slice offsets are relative to the reroute block rather than the whole file.
  const bannerOnIdx = mapSrc.indexOf('setIsRecalculating(true)');
  const DEST_GUARD  = 'destinationRef.current !== rerouteDest';

  test('destination-changed guard exists in the reroute try block', () => {
    const guardIdx = mapSrc.indexOf(DEST_GUARD, bannerOnIdx);
    assert.ok(
      guardIdx !== -1,
      `"${DEST_GUARD}" must exist in map.tsx after setIsRecalculating(true) — guard protects against a stale-destination reroute flashing "New route found"`,
    );
  });

  test('destination-changed guard block contains an early return', () => {
    // The guard must short-circuit execution, not merely inspect the value.
    // A guard that falls through would still reach setRouteFoundFlash(true).
    const guardIdx = mapSrc.indexOf(DEST_GUARD, bannerOnIdx);
    assert.ok(guardIdx !== -1, `guard "${DEST_GUARD}" must exist`);
    // 500 chars covers the full guard body (condition + multi-line comment +
    // cleanup statements + return;) without spilling into the success arm.
    const guardBody = mapSrc.slice(guardIdx, guardIdx + 500);
    assert.ok(
      guardBody.includes('return;'),
      'destination-changed guard block must contain "return;" — a fall-through guard does not prevent the flash from firing for a stale destination',
    );
  });

  test('destination-changed guard precedes setRouteFoundFlash(true) in file order', () => {
    // Ordering check: the guard index must be strictly less than the flash index,
    // so any code path that satisfied the guard condition exits before reaching
    // the flash call.
    const guardIdx = mapSrc.indexOf(DEST_GUARD, bannerOnIdx);
    assert.ok(guardIdx !== -1, `guard "${DEST_GUARD}" must exist`);
    const flashIdx = mapSrc.indexOf('setRouteFoundFlash(true)', bannerOnIdx);
    assert.ok(flashIdx !== -1, 'setRouteFoundFlash(true) must exist in the reroute block');
    assert.ok(
      guardIdx < flashIdx,
      'destination-changed guard must appear before setRouteFoundFlash(true) — confirms the guard can intercept mid-flight destination changes before the flash fires',
    );
  });

  test('setRouteFoundFlash(true) is not inside the destination-changed guard body', () => {
    // Belt-and-suspenders: even if file ordering looks right, verify the guard
    // body itself does not contain the flash (which would be unreachable anyway
    // after the return, but signals a structural problem if present).
    const guardIdx = mapSrc.indexOf(DEST_GUARD, bannerOnIdx);
    assert.ok(guardIdx !== -1, `guard "${DEST_GUARD}" must exist`);
    const guardBody = mapSrc.slice(guardIdx, guardIdx + 300);
    assert.ok(
      !guardBody.includes('setRouteFoundFlash(true)'),
      'setRouteFoundFlash(true) must not appear inside the destination-changed guard body — it must only run when the guard condition is false (destination unchanged)',
    );
  });
});
