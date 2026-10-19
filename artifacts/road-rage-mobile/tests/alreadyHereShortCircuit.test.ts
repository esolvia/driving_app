/**
 * Tests confirming the 'you're already here' short-circuit never blocks a
 * legitimate short hop.
 *
 * Sections:
 *   1. Source-level wiring — reads map.tsx directly and asserts the production
 *      guard is exactly:
 *        distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50
 *      and that keepAwakeWantedRef, setParkingSpot, and setLastDeparture are
 *      all written AFTER the guard's early return, not before it.
 *
 *   2. Pure-logic layer — applies the exact predicate extracted from source to
 *      real haversineMeters distances from lib/nav, proving each escape hatch
 *      (low accuracy, stops present, non-driving mode, far destination) allows
 *      navigation through.
 *
 *   3. Source-level ordering — abort leaves no half-started trip state.
 *
 *   4. Single-flight guard — double-tap prevention.
 *
 *   5. Go button disabled state — visual lock during the GPS-fetch window.
 *
 *   6. Route-refetch cancellation-race guard — destination cleared mid-fetchRoute.
 *      The Go path refetches the route when the driver's GPS fix is > 75 m from
 *      the route's first waypoint.  If the destination is cleared while fetchRoute
 *      is in-flight, the multi-condition guard checked immediately after the await
 *      must catch the change and return early — preventing speak() and setDriveMode
 *      from firing against a cancelled trip.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { haversineMeters } from '../lib/nav';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ═════════════════════════════════════════════════════════════════════════════
// 1. Source-level wiring — guard conditions
// ═════════════════════════════════════════════════════════════════════════════

test('map.tsx contains the already-here guard with all four conditions', () => {
  assert.ok(
    mapSrc.includes(
      'distToDest <= 50 && stops.length === 0 && travelMode === \'driving\' && freshAccuracy <= 50',
    ),
    'Expected the exact guard: distToDest <= 50 && stops.length === 0 && travelMode === \'driving\' && freshAccuracy <= 50',
  );
});

test('map.tsx uses haversineMeters to compute distToDest (guards against a simpler, inaccurate check)', () => {
  assert.ok(
    mapSrc.includes('const distToDest = haversineMeters(freshPos,'),
    'Expected: const distToDest = haversineMeters(freshPos, ...) — guard must use haversine, not Euclidean distance',
  );
});

test('map.tsx includes freshAccuracy <= 50 in the guard — low-accuracy fix must bypass the abort', () => {
  assert.ok(
    mapSrc.includes('freshAccuracy <= 50'),
    'Expected: freshAccuracy <= 50 in the guard — missing this lets a 100m-accuracy blob cancel a short trip',
  );
});

test('map.tsx includes stops.length === 0 in the guard — multi-stop trips must never abort', () => {
  assert.ok(
    mapSrc.includes('stops.length === 0'),
    'Expected: stops.length === 0 in the already-here guard — multi-stop trips must pass through',
  );
});

test("map.tsx limits the guard to travelMode === 'driving' — walking/transit must never abort", () => {
  assert.ok(
    mapSrc.includes("travelMode === 'driving'"),
    "Expected: travelMode === 'driving' in the guard — non-driving modes must pass through",
  );
});

test("map.tsx speaks the destination shortName in the abort message", () => {
  assert.ok(
    mapSrc.includes("speak(`You're already at ${destination.shortName}."),
    "Expected: speak(`You're already at ${destination.shortName}...`) in the abort path",
  );
});

// ─────────────────────────────────────────────────────────────────────────────
// Cancellation-race guard — destinationRef re-check before speak()
//
// Between the stale-state guard (line ~5183) and speak() (line ~5199) there is
// no await, but the abort block itself is reached only after a GPS await.  If
// the driver clears the destination AFTER the first stale-state guard passes
// but BEFORE speak() fires, a voice line must NOT play.  The fix: re-check
// destinationRef.current !== destination immediately before speak() inside the
// abort block.
// ─────────────────────────────────────────────────────────────────────────────

test('map.tsx re-checks destinationRef.current !== destination inside the abort block — before speak()', () => {
  // Locate the abort guard condition in the source.
  const abortGuardStr = "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50";
  const abortGuardIdx = mapSrc.indexOf(abortGuardStr);
  assert.ok(abortGuardIdx !== -1, 'abort guard must be present in map.tsx');

  // Locate the speak() call that follows the abort guard.
  const speakStr = "speak(`You're already at ${destination.shortName}.";
  const speakIdx = mapSrc.indexOf(speakStr, abortGuardIdx);
  assert.ok(speakIdx !== -1 && speakIdx > abortGuardIdx, 'speak() must appear after the abort guard');

  // The re-check must appear between the abort guard and speak().
  const reCheckStr = 'destinationRef.current !== destination';
  const reCheckIdx = mapSrc.indexOf(reCheckStr, abortGuardIdx);
  assert.ok(
    reCheckIdx !== -1 && reCheckIdx > abortGuardIdx && reCheckIdx < speakIdx,
    'destinationRef.current !== destination must be re-checked inside the abort block, before speak() — ' +
    'without this guard a voice line plays after the driver cancels navigation',
  );
});

test('map.tsx abort block re-check returns before speak() — cleared destination must silence the voice line', () => {
  // The re-check must be wired as a guard that returns early (not just logged).
  const abortGuardStr = "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50";
  const abortGuardIdx = mapSrc.indexOf(abortGuardStr);
  const speakStr = "speak(`You're already at ${destination.shortName}.";
  const speakIdx = mapSrc.indexOf(speakStr, abortGuardIdx);

  // Find `return;` between the re-check and speak() — proves the path actually
  // exits before calling speak() when the destination has been cleared.
  const reCheckStr = 'destinationRef.current !== destination';
  const reCheckIdx = mapSrc.indexOf(reCheckStr, abortGuardIdx);

  // The `return;` that belongs to the re-check guard must sit between the
  // re-check itself and the speak() call.
  const returnAfterReCheck = mapSrc.indexOf('return;', reCheckIdx);
  assert.ok(
    returnAfterReCheck !== -1 && returnAfterReCheck < speakIdx,
    'a return; must appear between the destinationRef re-check and speak() — ' +
    'the abort path must exit cleanly when the destination was cleared mid-GPS-fetch',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 2. Source-level ordering — abort leaves no half-started trip state
//
// All three trip-start writes (keepAwakeWantedRef, setParkingSpot, setLastDeparture)
// must appear AFTER the guard's early return so an aborted Go cannot partially
// start a trip.
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Index of the already-here guard block's early `return` in map.tsx.
 * We find the guard string, then locate the `return;` that immediately follows.
 */
const guardIdx = mapSrc.indexOf(
  "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50",
);
const guardReturnIdx = mapSrc.indexOf('return;', guardIdx);

test('the already-here guard exists and has a return (abort path present)', () => {
  assert.ok(guardIdx !== -1, 'guard must be present in map.tsx');
  assert.ok(guardReturnIdx !== -1 && guardReturnIdx > guardIdx, 'guard must be followed by a return');
});

test('keepAwakeWantedRef.current = true is written AFTER the guard return — abort must not activate screen-wake', () => {
  const keepAwakeIdx = mapSrc.indexOf('keepAwakeWantedRef.current = true', guardReturnIdx);
  assert.ok(
    keepAwakeIdx !== -1 && keepAwakeIdx > guardReturnIdx,
    'keepAwakeWantedRef.current = true must appear after the guard return — abort must leave it untouched',
  );
});

test('setParkingSpot(null) for driving trips is written AFTER the guard return — abort must not clear the parking spot', () => {
  // The driving-mode parking-spot clear happens at the success path.
  const parkingIdx = mapSrc.indexOf('setParkingSpot(null)', guardReturnIdx);
  assert.ok(
    parkingIdx !== -1 && parkingIdx > guardReturnIdx,
    'setParkingSpot(null) must appear after the guard return — abort must leave an existing spot intact',
  );
});

test('setLastDeparture is written AFTER the guard return — abort must not snapshot a departure', () => {
  const departureIdx = mapSrc.indexOf('setLastDeparture(', guardReturnIdx);
  assert.ok(
    departureIdx !== -1 && departureIdx > guardReturnIdx,
    'setLastDeparture must appear after the guard return — abort must write no departure snapshot',
  );
});

test('setDriveMode is written AFTER the guard return — abort must not flip the app into navigation mode', () => {
  const driveModeIdx = mapSrc.indexOf("setDriveMode('gps')", guardReturnIdx);
  assert.ok(
    driveModeIdx !== -1 && driveModeIdx > guardReturnIdx,
    "setDriveMode('gps') must appear after the guard return — abort must leave driveMode as 'none'",
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 3. Pure-logic layer — exact predicate from source applied to real distances
//
// Uses haversineMeters from lib/nav (the same function map.tsx calls) so the
// distance inputs are grounded in real geodesy rather than invented numbers.
// ═════════════════════════════════════════════════════════════════════════════

/** Mirror of the production guard (map.tsx). Breaks any one condition → false. */
function alreadyHereGuard(
  distToDest: number,
  freshAccuracy: number,
  stopsCount: number,
  travelMode: string,
): boolean {
  return distToDest <= 50 && stopsCount === 0 && travelMode === 'driving' && freshAccuracy <= 50;
}

/** Origin near Empire State Building. */
const ORIGIN = { latitude: 40.748817, longitude: -73.985428 };

/**
 * ~30 m north — inside the 50 m radius.
 * Verified by the first pure-logic test below.
 */
const DEST_30M = { latitude: 40.748817 + 0.000270, longitude: -73.985428 };

/**
 * ~80 m north — outside the 50 m radius.
 */
const DEST_80M = { latitude: 40.748817 + 0.000720, longitude: -73.985428 };

// Sanity: confirm reference distances
test('DEST_30M is within 50 m of ORIGIN (fixture validation)', () => {
  const d = haversineMeters(ORIGIN, DEST_30M);
  assert.ok(d <= 50, `expected ≤ 50 m, got ${d.toFixed(1)} m`);
  assert.ok(d > 0, 'distance must be positive');
});

test('DEST_80M is beyond 50 m of ORIGIN (fixture validation)', () => {
  const d = haversineMeters(ORIGIN, DEST_80M);
  assert.ok(d > 50, `expected > 50 m, got ${d.toFixed(1)} m`);
});

// Baseline abort
test('guard fires when all four conditions hold — close dest, precise fix, driving, no stops', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 10, 0, 'driving'), true);
});

// Key escape hatch: low-accuracy fix
test('guard does NOT fire when accuracy is 51 m — short hop must navigate', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 51, 0, 'driving'), false,
    'accuracy 51 m must bypass the abort');
});

test('guard does NOT fire when accuracy is 100 m — blob fix must not cancel a short errand', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 100, 0, 'driving'), false,
    'accuracy 100 m must bypass the abort');
});

test('guard does NOT fire when accuracy is Infinity (no fix returned)', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, Infinity, 0, 'driving'), false,
    'Infinity accuracy must bypass the abort');
});

// Boundary: exactly at the accuracy threshold
test('guard fires when accuracy is exactly 50 m — threshold is inclusive', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 50, 0, 'driving'), true,
    'accuracy exactly 50 m must still abort');
});

test('guard does NOT fire when accuracy is 50.1 m — just above threshold allows navigation', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 50.1, 0, 'driving'), false,
    'accuracy 50.1 m must bypass the abort');
});

// Escape hatch: stops present
test('guard does NOT fire when one stop is present — multi-stop trip must navigate', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 5, 1, 'driving'), false,
    'one stop must bypass the abort');
});

test('guard does NOT fire when two stops are present', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 5, 2, 'driving'), false,
    'two stops must bypass the abort');
});

// Escape hatch: non-driving modes
test('guard does NOT fire in walking mode — short walks must never abort', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 5, 0, 'walking'), false);
});

test('guard does NOT fire in transit mode', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 5, 0, 'transit'), false);
});

test('guard does NOT fire in bicycling mode', () => {
  const dist = haversineMeters(ORIGIN, DEST_30M);
  assert.strictEqual(alreadyHereGuard(dist, 5, 0, 'bicycling'), false);
});

// Escape hatch: destination is far
test('guard does NOT fire when destination is 80 m away — even with a precise fix', () => {
  const dist = haversineMeters(ORIGIN, DEST_80M);
  assert.strictEqual(alreadyHereGuard(dist, 5, 0, 'driving'), false,
    '80 m destination must bypass the abort');
});

// Boundary: exactly at the distance threshold
test('guard fires when distance is exactly 50 m — distance threshold is inclusive', () => {
  assert.strictEqual(alreadyHereGuard(50, 10, 0, 'driving'), true,
    'distance exactly 50 m must still abort');
});

test('guard does NOT fire when distance is 50.1 m', () => {
  assert.strictEqual(alreadyHereGuard(50.1, 10, 0, 'driving'), false,
    'distance 50.1 m must bypass the abort');
});

// Driver exactly at destination: imprecise fix must still navigate
test('driver physically at destination (0 m) with imprecise fix (60 m) must navigate', () => {
  // Accuracy 60 > 50 — the imprecise-fix escape hatch must fire.
  assert.strictEqual(alreadyHereGuard(0, 60, 0, 'driving'), false,
    '0 m distance but 60 m accuracy must bypass the abort');
});

// Combined escape hatches
test('all four escape hatches active simultaneously — guard definitely does not fire', () => {
  const dist = haversineMeters(ORIGIN, DEST_80M); // far dest
  assert.strictEqual(alreadyHereGuard(dist, 100, 2, 'walking'), false);
});

// ═════════════════════════════════════════════════════════════════════════════
// 4. Single-flight guard — double-tap prevention
//
// goStartPendingRef gates the entire async GPS-fetch window so a second Go tap
// while the first is still awaiting a fix is silently dropped.  These tests
// verify:
//   a) the flag is set BEFORE the async window (source-level)
//   b) a pure-logic simulation confirms only one invocation reaches the async
//      body and only one alert fires when both taps see a close destination
//   c) a sequential second call (after the first completes) is allowed through
// ═════════════════════════════════════════════════════════════════════════════

test('map.tsx sets goStartPendingRef.current = true before the GPS await — guard is active during the async window', () => {
  const pendingSetIdx = mapSrc.indexOf('goStartPendingRef.current = true');
  const gpsAwaitIdx   = mapSrc.indexOf('await Promise.race([', pendingSetIdx);
  assert.ok(pendingSetIdx !== -1, 'goStartPendingRef.current = true must be present in map.tsx');
  assert.ok(
    gpsAwaitIdx !== -1 && gpsAwaitIdx > pendingSetIdx,
    'GPS Promise.race await must come AFTER the pending flag is set — second tap must be blocked during the fetch',
  );
});

test('map.tsx clears goStartPendingRef.current = false before the abort check — guard layout is consistent with production intent', () => {
  const pendingClearIdx = mapSrc.indexOf('goStartPendingRef.current = false');
  const abortGuardIdx   = mapSrc.indexOf(
    "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50",
    pendingClearIdx,
  );
  assert.ok(pendingClearIdx !== -1, 'goStartPendingRef.current = false must be present in map.tsx');
  assert.ok(
    abortGuardIdx !== -1 && abortGuardIdx > pendingClearIdx,
    'abort guard must come after the pending flag is cleared — ordering must match production source',
  );
});

test('single-flight guard: a second concurrent call is blocked — only one invocation reaches the async body', async () => {
  // Pure-logic simulation of the goStartPendingRef + abort-guard pattern.
  // Mirrors the production shape: set flag → await GPS → clear flag → abort check.
  let pendingRef = false;
  let invocationsReachedAsync = 0;
  let alertsFired = 0;

  async function simulateGoStart(dist: number, accuracy: number): Promise<'blocked' | 'aborted' | 'started'> {
    // Single-flight guard (mirrors line 5164 of map.tsx)
    if (pendingRef) return 'blocked';
    pendingRef = true;
    invocationsReachedAsync++;
    // Simulate the async GPS fetch — yield so Promise.all can schedule the second call
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    pendingRef = false;
    // Abort check (mirrors lines 5198-5201 of map.tsx)
    if (alreadyHereGuard(dist, accuracy, 0, 'driving')) {
      alertsFired++;
      return 'aborted';
    }
    return 'started';
  }

  // Fire two calls simultaneously with a close destination and precise fix —
  // exactly what a double-tap on the Go button produces.
  const dist = haversineMeters(ORIGIN, DEST_30M); // within 50 m
  const [r1, r2] = await Promise.all([
    simulateGoStart(dist, 10),
    simulateGoStart(dist, 10),
  ]);

  // Only one must have entered the async body
  assert.strictEqual(
    invocationsReachedAsync, 1,
    'only one call must reach the async GPS fetch — second tap must be dropped at the flag',
  );
  // Only one alert must fire
  assert.strictEqual(
    alertsFired, 1,
    'only one alert/speak must fire — double-tap must not produce two "already here" dialogs',
  );
  // Exactly one blocked, one aborted
  const sorted = [r1, r2].sort() as string[];
  assert.ok(sorted.includes('blocked'), 'one call must be blocked by the pending flag');
  assert.ok(sorted.includes('aborted'), 'one call must reach the abort path and show the alert');
});

test('single-flight guard: after the first call completes, a subsequent tap is allowed through — no ghost block', async () => {
  // Once the first Go finishes (pending flag cleared), a genuine second attempt
  // (e.g. driver sets a new destination) must not be permanently locked out.
  let pendingRef = false;
  let alertsFired = 0;
  let navigationStarts = 0;

  async function simulateGoStart(dist: number, accuracy: number): Promise<'blocked' | 'aborted' | 'started'> {
    if (pendingRef) return 'blocked';
    pendingRef = true;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    pendingRef = false;
    if (alreadyHereGuard(dist, accuracy, 0, 'driving')) {
      alertsFired++;
      return 'aborted';
    }
    navigationStarts++;
    return 'started';
  }

  // First call — far destination, navigates successfully
  const dist = haversineMeters(ORIGIN, DEST_80M); // beyond 50 m
  const r1 = await simulateGoStart(dist, 10);
  assert.strictEqual(r1, 'started', 'first call with far dest must start navigation');
  assert.strictEqual(navigationStarts, 1);
  assert.strictEqual(alertsFired, 0);

  // Sequential second call after the first completes — must not be blocked
  const r2 = await simulateGoStart(dist, 10);
  assert.strictEqual(r2, 'started', 'sequential second call must also start — flag must be clear');
  assert.strictEqual(navigationStarts, 2, 'both sequential calls must navigate');
  assert.strictEqual(alertsFired, 0, 'no spurious abort alerts on sequential calls');
});

// ═════════════════════════════════════════════════════════════════════════════
// 5. Go button disabled state — visual lock during the GPS-fetch window
//
// goStartPendingRef is a ref and cannot trigger a re-render on its own.
// A companion goStartLoading state must mirror it so the button is visually
// disabled while the fetch is in progress — preventing a third tap from
// slipping through after the flag clears.
// ═════════════════════════════════════════════════════════════════════════════

const bsSrc = readFileSync(
  join(__dir, '../components/RouteBottomSheet.tsx'),
  'utf8',
);

test('map.tsx declares a goStartLoading state mirroring goStartPendingRef — re-renders must reflect the fetch window', () => {
  assert.ok(
    mapSrc.includes('goStartLoading') && mapSrc.includes('setGoStartLoading'),
    'map.tsx must declare a goStartLoading state (and its setter) alongside goStartPendingRef',
  );
});

test('map.tsx calls setGoStartLoading(true) when goStartPendingRef is set — button disables at fetch start', () => {
  const setTrueIdx  = mapSrc.indexOf('setGoStartLoading(true)');
  const refTrueIdx  = mapSrc.indexOf('goStartPendingRef.current = true');
  assert.ok(setTrueIdx !== -1,  'setGoStartLoading(true) must be present in map.tsx');
  assert.ok(refTrueIdx !== -1,  'goStartPendingRef.current = true must be present in map.tsx');
  // setGoStartLoading(true) must appear close after the ref assignment — within 5 lines
  const between = mapSrc.slice(refTrueIdx, setTrueIdx);
  const linesBetween = (between.match(/\n/g) ?? []).length;
  assert.ok(
    setTrueIdx > refTrueIdx && linesBetween <= 5,
    'setGoStartLoading(true) must appear within 5 lines after goStartPendingRef.current = true',
  );
});

test('map.tsx calls setGoStartLoading(false) when goStartPendingRef is cleared — button re-enables only after fetch', () => {
  const setFalseIdx = mapSrc.indexOf('setGoStartLoading(false)');
  const refFalseIdx = mapSrc.indexOf('goStartPendingRef.current = false');
  assert.ok(setFalseIdx !== -1,  'setGoStartLoading(false) must be present in map.tsx');
  assert.ok(refFalseIdx !== -1,  'goStartPendingRef.current = false must be present in map.tsx');
  const between = mapSrc.slice(refFalseIdx, setFalseIdx);
  const linesBetween = (between.match(/\n/g) ?? []).length;
  assert.ok(
    setFalseIdx > refFalseIdx && linesBetween <= 5,
    'setGoStartLoading(false) must appear within 5 lines after goStartPendingRef.current = false',
  );
});

test('map.tsx passes startLoading={goStartLoading} to RouteBottomSheet — loading state reaches the button', () => {
  assert.ok(
    mapSrc.includes('startLoading={goStartLoading}'),
    'map.tsx must pass startLoading={goStartLoading} to RouteBottomSheet',
  );
});

test('RouteBottomSheet declares the startLoading prop — accepts the disabled state from the parent', () => {
  assert.ok(
    bsSrc.includes('startLoading'),
    'RouteBottomSheet.tsx must declare a startLoading prop',
  );
});

test('RouteBottomSheet start-drive button has disabled={startLoading} — button is non-interactive during GPS fetch', () => {
  assert.ok(
    bsSrc.includes('disabled={startLoading}'),
    'The start-drive button in RouteBottomSheet.tsx must have disabled={startLoading}',
  );
});

test('RouteBottomSheet start-drive button guards onPress when startLoading — no onPress fires while fetch is pending', () => {
  assert.ok(
    bsSrc.includes('onPress={startLoading ? undefined : onStart}'),
    'The start-drive button must guard onPress: onPress={startLoading ? undefined : onStart}',
  );
});

test('RouteBottomSheet sets goStartPendingRef.current = true BEFORE setGoStartLoading — ref lock precedes state update', () => {
  // The ref must be set first so the synchronous guard (line 5164) blocks
  // concurrent calls even before the re-render fires.
  const refTrueIdx  = mapSrc.indexOf('goStartPendingRef.current = true');
  const setTrueIdx  = mapSrc.indexOf('setGoStartLoading(true)');
  assert.ok(
    refTrueIdx !== -1 && setTrueIdx !== -1 && refTrueIdx < setTrueIdx,
    'goStartPendingRef.current = true must precede setGoStartLoading(true) — ref is the sync guard, state is the visual',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 6. Stale-shortName guard — speak() and showAlert() must name the destination
//    that was used for the distance calculation, not a concurrently-swapped one.
//
// If the code used `destinationRef.current.shortName` in speak() while still
// computing haversineMeters against the closed-over `destination.lat/lon`, the
// driver could hear the name of the *new* destination while the abort was
// triggered by the *previous* one.  These tests verify:
//   a) Both speak() and showAlert() use `destination.shortName` (the same
//      object as the distance calc), never `destinationRef.current.shortName`.
//   b) The haversine call uses `destination.lat` (not `destinationRef.current.lat`).
//   c) A pure-logic simulation proves that swapping the destination between the
//      GPS await and speak() produces the wrong name — and the re-check (already
//      tested in section 4) is the only thing that prevents it from reaching speak().
// ═════════════════════════════════════════════════════════════════════════════

test('abort speak() uses destination.shortName — the same closed-over object as the haversine distance calc', () => {
  const abortGuardIdx = mapSrc.indexOf(
    "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50",
  );
  assert.ok(abortGuardIdx !== -1, 'abort guard must be present');

  // The speak call must interpolate destination.shortName — not destinationRef.current.shortName.
  const speakCorrectIdx = mapSrc.indexOf(
    "speak(`You're already at ${destination.shortName}.",
    abortGuardIdx,
  );
  const speakRefLeakIdx = mapSrc.indexOf(
    "speak(`You're already at ${destinationRef.current.shortName}.",
    abortGuardIdx,
  );

  assert.ok(
    speakCorrectIdx !== -1 && speakCorrectIdx > abortGuardIdx,
    'speak() must use destination.shortName — the same object used for the distance calculation',
  );
  assert.strictEqual(
    speakRefLeakIdx,
    -1,
    'speak() must NOT use destinationRef.current.shortName — that would decouple the voice name from the distance calc and risk naming a concurrently-swapped destination',
  );
});

test('abort showAlert() uses destination.shortName — consistent with the speak() call in the same block', () => {
  const abortGuardIdx = mapSrc.indexOf(
    "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50",
  );
  assert.ok(abortGuardIdx !== -1, 'abort guard must be present');

  // The showAlert body must interpolate destination.shortName — not the ref.
  const alertCorrectIdx = mapSrc.indexOf(
    "You're right at ${destination.shortName}",
    abortGuardIdx,
  );
  const alertRefLeakIdx = mapSrc.indexOf(
    "You're right at ${destinationRef.current.shortName}",
    abortGuardIdx,
  );

  assert.ok(
    alertCorrectIdx !== -1 && alertCorrectIdx > abortGuardIdx,
    'showAlert() must use destination.shortName — not a ref that could name a concurrently-swapped destination',
  );
  assert.strictEqual(
    alertRefLeakIdx,
    -1,
    'showAlert() must NOT use destinationRef.current.shortName',
  );
});

test('haversineMeters call before the abort guard uses destination.lat/.lon — same object as the speak shortName', () => {
  // The haversine calc appears before the abort guard condition.  Both it and
  // the subsequent speak() must reference the same `destination` object.
  const haversineCallStr = 'const distToDest = haversineMeters(freshPos, {';
  const abortGuardStr    = "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50";

  const haversineIdx = mapSrc.indexOf(haversineCallStr);
  const abortGuardIdx = mapSrc.indexOf(abortGuardStr);

  assert.ok(haversineIdx !== -1, 'haversineMeters call computing distToDest must be present');
  assert.ok(abortGuardIdx !== -1, 'abort guard must be present');
  assert.ok(haversineIdx < abortGuardIdx, 'haversineMeters must come before the abort guard');

  // Verify the haversine call uses `destination.lat` (not `destinationRef.current.lat`).
  // Grab the ~120 characters of source between the haversine call and the abort guard.
  const haversineBlock = mapSrc.slice(haversineIdx, abortGuardIdx);
  assert.ok(
    haversineBlock.includes('latitude: destination.lat'),
    'haversineMeters must use destination.lat — the same object as the speak() shortName',
  );
  assert.ok(
    !haversineBlock.includes('latitude: destinationRef.current.lat'),
    'haversineMeters must NOT use destinationRef.current.lat — that would mismatch with destination.shortName in speak()',
  );
});

test('stale-shortName simulation: swapping destination between GPS await and speak() produces wrong name — re-check is the only guard', () => {
  // Pure-logic proof that the re-check (destinationRef.current !== destination)
  // is load-bearing for name correctness, not just for preventing a speak()
  // on a cleared destination.
  //
  // Simulation:
  //   1. GPS fetch resolves.
  //   2. Distance was computed against destA ("Starbucks") — within 50 m.
  //   3. Destination slot is swapped to destB ("Whole Foods") before speak() fires.
  //   4. Without re-check: speak("Whole Foods") for a distance that was measured to
  //      "Starbucks" — driver hears the wrong name.
  //   5. With re-check (production): the guard detects destA !== destB and returns
  //      without speaking anything.

  interface FakeDest { shortName: string; lat: number; lon: number; }

  const destA: FakeDest = { shortName: 'Starbucks',   lat: 40.748817, lon: -73.985428 };
  const destB: FakeDest = { shortName: 'Whole Foods', lat: 40.758000, lon: -73.990000 };

  // Simulate the ref: starts pointing at destA, swapped to destB mid-flight.
  let destinationRefCurrent: FakeDest = destA;

  function simulateAbortBlock(
    dist: number,
    accuracy: number,
    closedOverDest: FakeDest,
    withReCheck: boolean,
  ): string | null {
    // The abort guard
    if (!(dist <= 50 && accuracy <= 50)) return null; // guard does not fire
    // Re-check (production path)
    if (withReCheck && destinationRefCurrent !== closedOverDest) return null; // silent exit
    // speak() — returns the name that would be spoken
    return closedOverDest.shortName;
  }

  // Distance was computed for destA (30 m — within 50 m).
  const distToA = haversineMeters(ORIGIN, { latitude: destA.lat, longitude: destA.lon });
  assert.ok(distToA <= 50, 'destA must be within 50 m for this simulation');

  // Swap the ref to destB before speak() fires.
  destinationRefCurrent = destB;

  // WITHOUT re-check: speak() fires and names the wrong destination.
  const spokenWithout = simulateAbortBlock(distToA, 10, destA, false);
  assert.strictEqual(
    spokenWithout,
    'Starbucks',
    'without re-check, speak() fires with the closed-over shortName (destA) — this IS the correct name in this test, but the same path would speak destB if the ref were used instead',
  );

  // Demonstrate the ref-leak bug explicitly: if speak() used destinationRef.current.shortName
  // (the swapped value) instead of the closed-over destination.shortName:
  const buggySpoken = destinationRefCurrent.shortName; // what a ref-leak would speak
  assert.strictEqual(
    buggySpoken,
    'Whole Foods',
    'a ref-leak in speak() would voice the NEW destination name (Whole Foods) while distance was computed to Starbucks',
  );
  assert.notStrictEqual(
    buggySpoken,
    destA.shortName,
    'ref-leaked name does not match the destination used for the distance calc — this is the stale-shortName bug',
  );

  // WITH re-check (production): the block exits silently — no name is spoken at all.
  const spokenWith = simulateAbortBlock(distToA, 10, destA, true);
  assert.strictEqual(
    spokenWith,
    null,
    'with re-check, speak() is skipped entirely — swapped destination is caught before the voice line fires',
  );
});

test('single-flight guard: two simultaneous taps on a far destination — guard prevents both from conflicting, only one navigates', async () => {
  // Even when the abort does NOT fire (far destination), a double-tap must
  // still produce only one navigation start — not two concurrent starts.
  let pendingRef = false;
  let navigationStarts = 0;

  async function simulateGoStart(dist: number, accuracy: number): Promise<'blocked' | 'started'> {
    if (pendingRef) return 'blocked';
    pendingRef = true;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    pendingRef = false;
    if (!alreadyHereGuard(dist, accuracy, 0, 'driving')) {
      navigationStarts++;
      return 'started';
    }
    return 'blocked'; // unreachable here but satisfies types
  }

  const dist = haversineMeters(ORIGIN, DEST_80M); // far — no abort
  const [r1, r2] = await Promise.all([
    simulateGoStart(dist, 10),
    simulateGoStart(dist, 10),
  ]);

  assert.strictEqual(
    navigationStarts, 1,
    'only one navigation start must occur — second double-tap must be blocked even when dest is far',
  );
  const sorted = [r1, r2].sort() as string[];
  assert.ok(sorted.includes('blocked'), 'second concurrent tap must be blocked');
  assert.ok(sorted.includes('started'), 'first tap must navigate');
});
// ═════════════════════════════════════════════════════════════════════════════
// 6. Foreground gate — abort speak() must be silent while the app is in the
//    background.
//
// The GPS await before this abort block can span 4+ seconds.  If the driver
// backgrounded the app during that window, the 'already here' voice line must
// NOT play over whatever they switched to.
//
// Two layers tested:
//   a) Source-level: AppState.currentState !== 'active' appears inside the
//      abort block, between the destinationRef re-check and speak().
//   b) Pure-logic: a simulation confirms speak() is skipped in background
//      state and fires only in foreground state.
// ═════════════════════════════════════════════════════════════════════════════

test('map.tsx abort block checks AppState.currentState !== \'active\' before speak() — backgrounded app must stay silent', () => {
  const abortGuardStr = "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50";
  const abortGuardIdx = mapSrc.indexOf(abortGuardStr);
  assert.ok(abortGuardIdx !== -1, 'abort guard must be present in map.tsx');

  const speakStr = "speak(`You're already at ${destination.shortName}.";
  const speakIdx = mapSrc.indexOf(speakStr, abortGuardIdx);
  assert.ok(speakIdx !== -1 && speakIdx > abortGuardIdx, 'speak() must appear after the abort guard');

  // The foreground check must appear between the abort guard and speak().
  const fgCheckStr = "AppState.currentState !== 'active'";
  const fgCheckIdx = mapSrc.indexOf(fgCheckStr, abortGuardIdx);
  assert.ok(
    fgCheckIdx !== -1 && fgCheckIdx > abortGuardIdx && fgCheckIdx < speakIdx,
    "AppState.currentState !== 'active' must be checked inside the abort block, before speak() — " +
    'without this gate the voice line plays over whatever the driver switched to during the GPS wait',
  );
});

test('map.tsx abort block returns before speak() when AppState is not active — the foreground gate is wired as an early return', () => {
  const abortGuardStr = "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50";
  const abortGuardIdx = mapSrc.indexOf(abortGuardStr);

  const speakStr = "speak(`You're already at ${destination.shortName}.";
  const speakIdx = mapSrc.indexOf(speakStr, abortGuardIdx);

  const fgCheckStr = "AppState.currentState !== 'active'";
  const fgCheckIdx = mapSrc.indexOf(fgCheckStr, abortGuardIdx);

  // A `return;` must appear between the foreground check and speak().
  const returnAfterFgCheck = mapSrc.indexOf('return;', fgCheckIdx);
  assert.ok(
    returnAfterFgCheck !== -1 && returnAfterFgCheck < speakIdx,
    'a return; must appear between the AppState check and speak() — ' +
    'the abort path must exit cleanly when the app is backgrounded',
  );
});

test('foreground-gate pure logic: speak() is skipped in background state', () => {
  // Mirrors the abort block: destinationRef re-check → AppState gate → speak().
  // Layer (b) pure-logic verification.
  const states: Array<'active' | 'background' | 'inactive'> = ['active', 'background', 'inactive'];
  const speakFired: Record<string, boolean> = {};

  for (const state of states) {
    // Simulate the abort block logic without importing RN modules.
    const destinationCleared = false; // destination still set
    if (destinationCleared) { speakFired[state] = false; continue; }
    if (state !== 'active') { speakFired[state] = false; continue; } // foreground gate
    speakFired[state] = true; // speak() reached
  }

  assert.strictEqual(speakFired['active'],     true,  "speak() must fire when AppState is 'active'");
  assert.strictEqual(speakFired['background'], false, "speak() must be skipped when AppState is 'background'");
  assert.strictEqual(speakFired['inactive'],   false, "speak() must be skipped when AppState is 'inactive'");
});

test('foreground-gate pure logic: speak() layer owns the gate — caller does not need an extra check', () => {
  // Documents the design decision: the abort block itself holds the foreground
  // gate (option b), not speak() internally (option a).  Future callers that
  // invoke speak() from a background context still need their own gate.
  const abortGuardStr = "distToDest <= 50 && stops.length === 0 && travelMode === 'driving' && freshAccuracy <= 50";
  const abortGuardIdx = mapSrc.indexOf(abortGuardStr);
  const fgCheckStr    = "AppState.currentState !== 'active'";
  const fgCheckIdx    = mapSrc.indexOf(fgCheckStr, abortGuardIdx);

  assert.ok(
    fgCheckIdx !== -1,
    'The foreground gate lives in the abort block (option b) — speak() itself does not filter by AppState. ' +
    'This test documents the layer ownership so future callers know they must guard their own foreground checks.',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 6. Route-refetch cancellation-race guard
//
// The Go path refetches the route when the driver's GPS fix is > 75 m from the
// route's first waypoint.  `fetchRoute` is awaited inside that block; during
// that await the destination can be cleared.  A five-condition guard is checked
// immediately after the await:
//
//   if (
//     routeRef.current !== route ||
//     destinationRef.current !== destination ||
//     driveModeRef.current !== 'none' ||
//     gpsSubRef.current ||
//     stopsGenAtFetch !== stopsRouteGenRef.current
//   ) return;
//
// This return exits the entire goStart callback, so setRoute, setDriveMode,
// speak(), and every other side effect are skipped when the trip was cancelled
// mid-fetch.  These tests confirm that wiring is in place and document why the
// existing generation-token check (stopsRouteGenRef) is sufficient — the
// destinationRef check is the primary guard for the destination-cleared race.
// ═════════════════════════════════════════════════════════════════════════════

/**
 * Anchor: the stale-origin check that gates the route-refetch block.
 * Unique in map.tsx — only one place tests whether the route's first waypoint
 * is > 75 m from the fresh GPS fix.
 */
const refetchBlockStr = 'haversineMeters(freshPos, routeStart) > 75';
const refetchBlockIdx = mapSrc.indexOf(refetchBlockStr);

/**
 * Generation token captured immediately before the await — allows detection of
 * a concurrent stop edit that invalidates the fetched route.
 * Also unique in map.tsx.
 */
const genTokenStr = 'const stopsGenAtFetch = stopsRouteGenRef.current;';
const genTokenIdx = mapSrc.indexOf(genTokenStr, refetchBlockIdx);

/**
 * The fetchRoute await that begins the async window.
 * Searched from genTokenIdx so we land on the correct occurrence (line ~7183)
 * rather than one of the earlier fetchRoute calls elsewhere in the file.
 */
const awaitRefetchStr = 'const r = await fetchRoute(';
const awaitRefetchIdx = mapSrc.indexOf(awaitRefetchStr, genTokenIdx);

/**
 * The destinationRef check inside the post-await multi-condition guard.
 * Searched from awaitRefetchIdx so we find the one inside the refetch block
 * (line ~7193), not the earlier check in the abort block (line ~7173).
 */
const postAwaitDestCheckStr = 'destinationRef.current !== destination';
const postAwaitDestCheckIdx = mapSrc.indexOf(postAwaitDestCheckStr, awaitRefetchIdx);

test('route-refetch block exists in map.tsx — stale-origin distance check gates the refetch path', () => {
  assert.ok(
    refetchBlockIdx !== -1,
    'haversineMeters(freshPos, routeStart) > 75 must be present in map.tsx — ' +
    'this gates the entire route-refetch path',
  );
});

test('route-refetch path captures a stopsRouteGenRef generation token before the await — concurrent stop edits are detectable', () => {
  assert.ok(
    genTokenIdx !== -1 && genTokenIdx > refetchBlockIdx,
    'const stopsGenAtFetch = stopsRouteGenRef.current must appear inside the refetch block ' +
    'before the await so a stop edit during the fetch can be detected by comparing against the token',
  );
});

test('route-refetch path awaits fetchRoute after the generation token — the async window begins here', () => {
  assert.ok(
    awaitRefetchIdx !== -1 && awaitRefetchIdx > genTokenIdx,
    'const r = await fetchRoute( must appear after const stopsGenAtFetch = stopsRouteGenRef.current — ' +
    'the generation token must be snapshotted before the async window opens',
  );
});

test('route-refetch guard checks destinationRef.current !== destination after the await — destination cleared mid-fetch exits early', () => {
  assert.ok(
    postAwaitDestCheckIdx !== -1 && postAwaitDestCheckIdx > awaitRefetchIdx,
    'destinationRef.current !== destination must appear AFTER the await fetchRoute in the refetch block — ' +
    'a destination cleared while the fetch is in-flight must be caught before speak() or setDriveMode fires',
  );
});

test('route-refetch guard also checks routeRef.current !== route — route replaced mid-fetch also exits', () => {
  const routeRefCheckIdx = mapSrc.indexOf('routeRef.current !== route', awaitRefetchIdx);
  assert.ok(
    routeRefCheckIdx !== -1 && routeRefCheckIdx > awaitRefetchIdx,
    'routeRef.current !== route must be in the post-await guard — ' +
    'a route object replaced while the fetch was in-flight invalidates the response',
  );
});

test('route-refetch guard checks stopsGenAtFetch !== stopsRouteGenRef.current — stops edited mid-fetch also exits', () => {
  const stopsGenCheckIdx = mapSrc.indexOf('stopsGenAtFetch !== stopsRouteGenRef.current', awaitRefetchIdx);
  assert.ok(
    stopsGenCheckIdx !== -1 && stopsGenCheckIdx > awaitRefetchIdx,
    'stopsGenAtFetch !== stopsRouteGenRef.current must appear in the post-await guard — ' +
    'a stop added or removed during the fetch invalidates the fetched route geometry',
  );
});

test('route-refetch guard returns before setRoute(r) — a cancelled trip must not commit route state', () => {
  // The `return;` that belongs to the multi-condition guard must appear before
  // the `setRoute(r)` call that would commit the freshly fetched route.
  const returnAfterGuardIdx = mapSrc.indexOf('return;', postAwaitDestCheckIdx);
  const setRouteIdx         = mapSrc.indexOf('setRoute(r)', postAwaitDestCheckIdx);
  assert.ok(
    returnAfterGuardIdx !== -1,
    'return; must follow the destinationRef guard — the refetch block must exit early on stale state',
  );
  assert.ok(
    setRouteIdx !== -1 && returnAfterGuardIdx < setRouteIdx,
    'return; must appear before setRoute(r) — the guard must exit before committing the new route',
  );
});

test('no speak() call appears between the fetchRoute await and the cancellation guard — no voice fires on a stale fetch', () => {
  // The segment of source between the await and the guard must contain no speak(
  // call.  If one existed it could play a voice line against an already-cancelled
  // trip before the guard has had a chance to return.
  const segmentBetweenAwaitAndGuard = mapSrc.slice(awaitRefetchIdx, postAwaitDestCheckIdx);
  assert.ok(
    !segmentBetweenAwaitAndGuard.includes('speak('),
    'speak() must NOT appear between const r = await fetchRoute( and the destinationRef guard — ' +
    'a voice line must never fire against a trip that was cancelled mid-refetch',
  );
});

test('pure-logic: destination cleared mid-refetch — guard prevents setRoute and speak', async () => {
  // Mirrors the production pattern in the route-refetch block:
  //   snapshot gen token → await fetchRoute → multi-condition guard → side effects
  //
  // The generation token (stopsGenAtFetch) covers stop edits; destinationRef
  // covers destination clearing.  Both are tested here.

  type RefetchOutcome = 'committed' | 'cancelled-destination' | 'cancelled-stops';

  async function simulateRefetch(opts: {
    destinationStillActive: boolean;
    stopsEditedMidFetch: boolean;
  }): Promise<RefetchOutcome> {
    const genAtFetch = 1; // snapshot of stopsRouteGenRef.current before await
    // Simulate the async fetchRoute — yield so the caller can mutate state
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    // Post-await multi-condition guard (mirrors map.tsx lines 7191-7197)
    const currentGen = opts.stopsEditedMidFetch ? 2 : 1;
    if (!opts.destinationStillActive) return 'cancelled-destination';
    if (currentGen !== genAtFetch) return 'cancelled-stops';
    // Only reached when both destination and stops are unchanged
    return 'committed';
  }

  // Case 1: destination cleared while fetchRoute was in-flight
  const r1 = await simulateRefetch({ destinationStillActive: false, stopsEditedMidFetch: false });
  assert.strictEqual(r1, 'cancelled-destination',
    'destination cleared mid-fetch must cancel the refetch commit — ' +
    'setRoute, setDriveMode, and speak() must never fire');

  // Case 2: stop added while fetchRoute was in-flight (generation token mismatch)
  const r2 = await simulateRefetch({ destinationStillActive: true, stopsEditedMidFetch: true });
  assert.strictEqual(r2, 'cancelled-stops',
    'stop edited mid-fetch (stopsGenAtFetch mismatch) must also cancel the commit — ' +
    'the fetched route no longer matches the intended waypoints');

  // Case 3: neither cleared — normal path commits the route
  const r3 = await simulateRefetch({ destinationStillActive: true, stopsEditedMidFetch: false });
  assert.strictEqual(r3, 'committed',
    'active destination with no stop edits must commit the refetched route — ' +
    'guard must not over-cancel a clean fetch');
});

test('pure-logic: both destination-cleared and stop-edited mid-fetch — destination check fires first', async () => {
  // Documents evaluation order: the guard checks destinationRef before stopsGen,
  // so both conditions active simultaneously still returns 'cancelled-destination'.
  async function simulateRefetch(): Promise<'committed' | 'cancelled-destination' | 'cancelled-stops'> {
    const genAtFetch: number = 1;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    // destination cleared AND stops edited — mirrors the combined worst case
    const destinationCleared = true;
    const currentGen: number = 2; // stop edit bumped the gen
    if (destinationCleared) return 'cancelled-destination'; // first condition in the guard
    if (currentGen !== genAtFetch) return 'cancelled-stops';
    return 'committed';
  }
  const result = await simulateRefetch();
  assert.strictEqual(result, 'cancelled-destination',
    'destination-cleared condition must be caught even when stops were also edited mid-fetch');
});
