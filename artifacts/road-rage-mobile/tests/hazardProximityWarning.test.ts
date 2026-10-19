/**
 * Tests for hazard proximity warnings — the Rager voice line that fires when
 * the car is within the adaptive warning radius of a community hazard report.
 *
 * The radius is speed-adaptive: max(804, speedMph * 0.44704 * 30) metres,
 * floored at 804 m (0.5 mi). The floor dominates on city/suburban roads;
 * the adaptive component grows beyond the floor above ~60 mph (highway speeds).
 *
 * Behaviours verified:
 *   1. A hazard 400 m ahead triggers exactly one warning (floor radius).
 *   2. The same hazard does NOT fire again on the next GPS tick (hazardWarnedRef dedup).
 *   3. A hazard 1 200 m away does NOT trigger at typical driving speeds.
 *   4. hazardWarnedRef is cleared when a new trip starts (stopDrive reset).
 *   5. No warning fires when the driver is stopped (speed < MIN_SPEED_MPH).
 *   6. The warning does fire once speed crosses the MIN_SPEED_MPH threshold.
 *   7. The adaptive radius formula scales correctly at representative speeds.
 *
 * Two test layers:
 *   A. Source-level wiring — reads map.tsx and asserts the production lines are
 *      present so regressions are caught even if the component can't be rendered.
 *   B. Pure-logic mirror — re-implements the proximity/dedup contract in plain JS
 *      and verifies the rules hold; keeps the tests fast and dependency-free.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { haversineMeters } from '../lib/nav.js';
import { HAZARD_META, type HazardKind } from '../lib/hazardsApi.js';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── A. Source-level wiring ────────────────────────────────────────────────────

test('map.tsx declares hazardWarnedRef as a Set<string> ref', () => {
  assert.ok(
    mapSrc.includes('hazardWarnedRef = useRef<Set<string>>(new Set<string>())'),
    'Expected: hazardWarnedRef = useRef<Set<string>>(new Set<string>()) in map.tsx',
  );
});

test('map.tsx defines HAZARD_WARN_METERS at 804', () => {
  assert.ok(
    mapSrc.includes('const HAZARD_WARN_METERS = 804'),
    'Expected: const HAZARD_WARN_METERS = 804 in map.tsx (0.5 miles)',
  );
});

test('map.tsx guards the hazard proximity useEffect with driveMode and carPos', () => {
  assert.ok(
    mapSrc.includes("if (driveMode === 'none' || !carPos) return;"),
    "Expected: if (driveMode === 'none' || !carPos) return; in hazard proximity useEffect",
  );
});

test('map.tsx skips jerk hazards in the proximity check', () => {
  assert.ok(
    mapSrc.includes("if (hazard.kind === 'jerk') continue;"),
    "Expected: jerk hazards are skipped in the proximity useEffect",
  );
});

test('map.tsx deduplicates hazard warnings with hazardWarnedRef.current.has()', () => {
  assert.ok(
    mapSrc.includes('hazardWarnedRef.current.has(hazard.id)'),
    'Expected: hazardWarnedRef.current.has(hazard.id) guard in map.tsx',
  );
});

test('map.tsx records a warned hazard with hazardWarnedRef.current.add()', () => {
  assert.ok(
    mapSrc.includes('hazardWarnedRef.current.add(hazard.id)'),
    'Expected: hazardWarnedRef.current.add(hazard.id) in map.tsx',
  );
});

test('map.tsx checks distance against warnRadius (adaptive)', () => {
  assert.ok(
    mapSrc.includes('dist <= warnRadius'),
    'Expected: dist <= warnRadius adaptive distance check in map.tsx',
  );
});

test('map.tsx computes warnRadius with Math.max floored at HAZARD_WARN_METERS', () => {
  assert.ok(
    mapSrc.includes('Math.max(HAZARD_WARN_METERS,'),
    'Expected: Math.max(HAZARD_WARN_METERS, ...) in map.tsx — HAZARD_WARN_METERS must be the floor',
  );
});

test('map.tsx warnRadius formula uses 0.44704 mph-to-m/s conversion', () => {
  assert.ok(
    mapSrc.includes('currentSpeedMph * 0.44704'),
    'Expected: currentSpeedMph * 0.44704 in warnRadius formula (1 mph = 0.44704 m/s)',
  );
});

test('map.tsx warnRadius formula multiplies by 30 (30-second lookahead)', () => {
  assert.ok(
    mapSrc.includes('* 0.44704 * 30'),
    'Expected: * 0.44704 * 30 in warnRadius formula — 30-second lookahead',
  );
});

test('map.tsx hazard proximity useEffect depends on currentSpeedMph', () => {
  // The dep array after the hazard proximity useEffect must include currentSpeedMph
  // so the radius re-evaluates when speed changes.
  const effectStart = mapSrc.indexOf('// Hazard proximity warning (#72)');
  assert.ok(effectStart !== -1, 'Hazard proximity comment must exist in map.tsx');
  const depArraySnippet = mapSrc.indexOf('currentSpeedMph', effectStart);
  assert.ok(
    depArraySnippet !== -1,
    'currentSpeedMph must appear in/after the hazard proximity useEffect (dep array)',
  );
});

test('map.tsx fires a hazard_proximity event when the threshold is crossed', () => {
  assert.ok(
    mapSrc.includes("'hazard_proximity'"),
    "Expected: fireEvent('hazard_proximity', ...) call in map.tsx",
  );
});

test('map.tsx defines MIN_SPEED_MPH constant', () => {
  assert.ok(
    mapSrc.includes('const MIN_SPEED_MPH = 5'),
    'Expected: const MIN_SPEED_MPH = 5 in map.tsx',
  );
});

test('map.tsx skips hazard warning when currentSpeedMph is below MIN_SPEED_MPH', () => {
  assert.ok(
    mapSrc.includes('if (currentSpeedMph < MIN_SPEED_MPH) return;'),
    'Expected: if (currentSpeedMph < MIN_SPEED_MPH) return; in hazard proximity useEffect',
  );
});

test('map.tsx includes currentSpeedMph in the hazard proximity useEffect dependency array', () => {
  assert.ok(
    mapSrc.includes('[carPos, hazards, driveMode, travelMode, currentSpeedMph]'),
    'Expected: currentSpeedMph in hazard proximity useEffect dep array',
  );
});

test('stopDrive clears hazardWarnedRef so warnings can re-fire on the next trip', () => {
  assert.ok(
    mapSrc.includes('hazardWarnedRef.current.clear()'),
    'Expected: hazardWarnedRef.current.clear() in stopDrive — removing this breaks trip-to-trip reset',
  );
});

test('hazardWarnedRef.current.clear() appears after stopDrive is defined', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const clearIdx = mapSrc.indexOf('hazardWarnedRef.current.clear()', stopDriveIdx);
  assert.ok(
    clearIdx !== -1,
    'hazardWarnedRef.current.clear() must appear inside the stopDrive callback body',
  );
});

// ── A2. Speed gate ordering (#586) ────────────────────────────────────────────
// The MIN_SPEED_MPH early return must run BEFORE the dedup add: a hazard near a
// stopped driver (e.g. red light) must NOT be recorded in hazardWarnedRef, so
// the warning still fires once the driver speeds past the threshold.

test('the MIN_SPEED_MPH guard appears before hazardWarnedRef.current.add() in the proximity effect', () => {
  const effectStart = mapSrc.indexOf('// Hazard proximity warning (#72)');
  assert.ok(effectStart !== -1, 'Hazard proximity comment must exist in map.tsx');

  const guardIdx = mapSrc.indexOf('if (currentSpeedMph < MIN_SPEED_MPH) return;', effectStart);
  assert.ok(guardIdx !== -1, 'speed gate must exist inside the hazard proximity useEffect');

  const addIdx = mapSrc.indexOf('hazardWarnedRef.current.add(hazard.id)', effectStart);
  assert.ok(addIdx !== -1, 'hazardWarnedRef.current.add(hazard.id) must exist in the effect');

  assert.ok(
    guardIdx < addIdx,
    'speed gate must run BEFORE hazardWarnedRef.current.add() — otherwise a hazard near a ' +
      'stopped driver is marked warned and stays muted forever',
  );
});

test('the speed gate is a bare early return — it must not add the hazard to hazardWarnedRef', () => {
  const effectStart = mapSrc.indexOf('// Hazard proximity warning (#72)');
  const guardIdx = mapSrc.indexOf('if (currentSpeedMph < MIN_SPEED_MPH) return;', effectStart);
  assert.ok(guardIdx !== -1, 'speed gate must exist in the proximity effect');

  // Nothing between the effect start and the guard may touch hazardWarnedRef —
  // the early-return path must leave the warned set untouched.
  const beforeGuard = mapSrc.slice(effectStart, guardIdx);
  assert.ok(
    !beforeGuard.includes('hazardWarnedRef.current.add('),
    'no hazardWarnedRef.current.add() may run before the speed gate',
  );
});

test('hazardWarnedRef.current.add() is only reached inside the distance-check branch after the speed gate', () => {
  const effectStart = mapSrc.indexOf('// Hazard proximity warning (#72)');
  const guardIdx = mapSrc.indexOf('if (currentSpeedMph < MIN_SPEED_MPH) return;', effectStart);
  const distIdx = mapSrc.indexOf('if (dist <= warnRadius)', effectStart);
  const addIdx = mapSrc.indexOf('hazardWarnedRef.current.add(hazard.id)', effectStart);
  assert.ok(guardIdx !== -1 && distIdx !== -1 && addIdx !== -1, 'guard, distance check and add must all exist');
  assert.ok(
    guardIdx < distIdx && distIdx < addIdx,
    'order must be: speed gate → distance check → add — the add is only reached once the speed check passes',
  );
});

// ── B. Pure-logic mirror ──────────────────────────────────────────────────────
// Re-implements the proximity/dedup contract in plain TypeScript so the
// behaviour can be verified without rendering the React component.

const HAZARD_WARN_METERS = 804;      // mirror of the floor constant in map.tsx
const MAX_HAZARD_WARN_METERS = 1500; // mirror of the cap constant in map.tsx (#592)
const MIN_SPEED_MPH = 5;             // mirror of the constant in map.tsx

/** Mirrors map.tsx: speed-adaptive radius, floored at HAZARD_WARN_METERS and
 *  capped at MAX_HAZARD_WARN_METERS (#592).
 *  Formula: min(1500, max(804, speedMph * 0.44704 * 30)) — 1 mph = 0.44704 m/s,
 *  30-second lookahead. The adaptive component exceeds the 804 m floor above
 *  ~60 mph and hits the 1 500 m cap at ~112 mph:
 *    30 mph → 804 m   (floor)
 *    70 mph → 939 m
 *    80 mph → 1 073 m
 *   100 mph → 1 341 m
 *   120 mph → 1 500 m (cap) */
function adaptiveRadius(speedMph: number): number {
  return Math.min(MAX_HAZARD_WARN_METERS, Math.max(HAZARD_WARN_METERS, speedMph * 0.44704 * 30));
}

/** Mirrors the per-tick logic: returns true and records if the hazard should warn. */
function shouldWarn(
  warned: Set<string>,
  hazardId: string,
  distMeters: number,
  speedMph: number = MIN_SPEED_MPH, // defaults to threshold so old call-sites pass
): boolean {
  if (speedMph < MIN_SPEED_MPH) return false;  // suppress while stopped (#366)
  const radius = adaptiveRadius(speedMph);
  if (warned.has(hazardId)) return false;
  if (distMeters > radius) return false;
  warned.add(hazardId);
  return true;
}

/** Mirrors stopDrive reset. */
function resetForNewTrip(warned: Set<string>): void {
  warned.clear();
}

// ── B1. Distance threshold ────────────────────────────────────────────────────

test('haversineMeters: a hazard 400 m ahead is within the 804 m warning radius', () => {
  // Place car at origin; shift hazard ~400 m north (≈ 0.0036°).
  const car = { latitude: 37.7749, longitude: -122.4194 };
  const hazard = { latitude: 37.7785, longitude: -122.4194 }; // ~400 m N
  const dist = haversineMeters(car, hazard);
  assert.ok(dist < HAZARD_WARN_METERS, `Expected dist < 804, got ${dist.toFixed(0)} m`);
});

test('haversineMeters: a hazard 1 200 m away is outside the 804 m warning radius', () => {
  const car = { latitude: 37.7749, longitude: -122.4194 };
  const hazard = { latitude: 37.7857, longitude: -122.4194 }; // ~1 200 m N
  const dist = haversineMeters(car, hazard);
  assert.ok(dist > HAZARD_WARN_METERS, `Expected dist > 804, got ${dist.toFixed(0)} m`);
});

// ── B2. Warning fires once for a 400 m hazard ────────────────────────────────

test('a hazard within 804 m fires a warning on the first tick', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-1', 400);
  assert.equal(fired, true, 'warning should fire for a 400 m hazard');
});

test('the same hazard does NOT fire again on the next GPS tick (dedup)', () => {
  const warned = new Set<string>();
  shouldWarn(warned, 'hz-1', 400); // first tick — fires
  const second = shouldWarn(warned, 'hz-1', 350); // second tick — must NOT fire
  assert.equal(second, false, 'duplicate warning must be suppressed');
});

test('ten consecutive ticks over the same hazard fire exactly one warning', () => {
  const warned = new Set<string>();
  let count = 0;
  for (let i = 0; i < 10; i++) {
    if (shouldWarn(warned, 'hz-1', 400 - i * 10)) count++;
  }
  assert.equal(count, 1, 'exactly one warning across 10 GPS ticks');
});

// ── B3. Hazard outside 804 m does not warn ───────────────────────────────────

test('a hazard 1 200 m away does NOT trigger a warning', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-far', 1200);
  assert.equal(fired, false, 'hazard beyond 804 m must not fire');
});

test('a hazard exactly at the threshold (804 m) fires a warning', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-edge', 804);
  assert.equal(fired, true, 'hazard at exactly the threshold must warn');
});

test('a hazard one metre beyond the threshold (805 m) does NOT fire', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-just-out', 805);
  assert.equal(fired, false, 'hazard at 805 m must not warn');
});

// ── B4. Multiple distinct hazards each fire once ─────────────────────────────

test('two distinct close hazards each fire exactly one warning', () => {
  const warned = new Set<string>();
  const a = shouldWarn(warned, 'hz-a', 300);
  const b = shouldWarn(warned, 'hz-b', 500);
  assert.equal(a, true);
  assert.equal(b, true);
  assert.equal(warned.size, 2);
});

test('a close hazard warns but a far hazard on the same tick does not', () => {
  const warned = new Set<string>();
  const close = shouldWarn(warned, 'hz-close', 400);
  const far   = shouldWarn(warned, 'hz-far',   1200);
  assert.equal(close, true,  'close hazard must warn');
  assert.equal(far,   false, 'far hazard must not warn');
});

// ── B4b. Multi-hazard single tick (#583, #591) — a per-tick rate limit speaks
// ONLY the closest crossing hazard each tick; the others stay un-warned and
// fire on subsequent ticks. All close pins still fire eventually (no early
// return skips them, #587), but never stacked back-to-back on one tick.

/** Mirrors the per-tick production logic: collect all un-warned crossing
 *  hazards, warn ONLY the closest, record it, return the fired ids (0 or 1). */
function warnTick(
  warned: Set<string>,
  hazards: { id: string; dist: number }[],
  speedMph: number,
): string[] {
  if (speedMph < MIN_SPEED_MPH) return [];
  const radius = adaptiveRadius(speedMph);
  const crossing = hazards
    .filter((h) => !warned.has(h.id) && h.dist <= radius)
    .sort((a, b) => a.dist - b.dist);
  if (crossing.length === 0) return [];
  warned.add(crossing[0].id);
  return [crossing[0].id];
}

test('four hazards inside the adaptive radius at 70 mph: only ONE warning fires per tick', () => {
  const warned = new Set<string>();
  // At 70 mph the adaptive radius is ~939 m — all four are inside it.
  const hazards = [
    { id: 'hz-1', dist: 900 },
    { id: 'hz-2', dist: 300 },
    { id: 'hz-3', dist: 600 },
    { id: 'hz-4', dist: 750 },
  ];
  const fired = warnTick(warned, hazards, 70);
  assert.equal(fired.length, 1, 'exactly 1 warning must fire on the tick, not 4');
  assert.deepEqual(fired, ['hz-2'], 'the CLOSEST hazard must be the one that fires');
  assert.equal(warned.size, 1, 'only the fired hazard is recorded — others stay eligible');
});

test('the remaining hazards fire one per tick on subsequent ticks until all have warned', () => {
  const warned = new Set<string>();
  const hazards = [
    { id: 'hz-1', dist: 900 },
    { id: 'hz-2', dist: 300 },
    { id: 'hz-3', dist: 600 },
    { id: 'hz-4', dist: 750 },
  ];
  const perTick: string[][] = [];
  for (let tick = 0; tick < 6; tick++) perTick.push(warnTick(warned, hazards, 70));
  assert.deepEqual(
    perTick,
    [['hz-2'], ['hz-3'], ['hz-4'], ['hz-1'], [], []],
    'one warning per tick, closest-first, then silence once all have fired',
  );
  assert.equal(warned.size, 4, 'all 4 hazards eventually warn (none skipped)');
});

test('close and far hazards mixed in one tick: only the closest close one fires; far ones never do', () => {
  const warned = new Set<string>();
  const hazards = [
    { id: 'hz-close-1', dist: 200 },
    { id: 'hz-far-1',   dist: 1500 },
    { id: 'hz-close-2', dist: 600 },
    { id: 'hz-far-2',   dist: 2000 },
    { id: 'hz-close-3', dist: 800 },
  ];
  // Drain across ticks at 30 mph (804 m floor radius).
  const all: string[] = [];
  for (let tick = 0; tick < 5; tick++) all.push(...warnTick(warned, hazards, 30));
  assert.deepEqual(
    all,
    ['hz-close-1', 'hz-close-2', 'hz-close-3'],
    'exactly the close hazards fire, closest-first, regardless of array position',
  );
  assert.ok(!warned.has('hz-far-1') && !warned.has('hz-far-2'), 'far hazards must not be recorded');
});

test('a far hazard FIRST in the array must not block later close hazards (early-return bug)', () => {
  const warned = new Set<string>();
  const hazards = [
    { id: 'hz-far',     dist: 1500 },
    { id: 'hz-close-a', dist: 400 },
    { id: 'hz-close-b', dist: 500 },
  ];
  assert.deepEqual(warnTick(warned, hazards, 30), ['hz-close-a'], 'tick 1: closest close hazard fires');
  assert.deepEqual(warnTick(warned, hazards, 30), ['hz-close-b'], 'tick 2: next close hazard fires');
  assert.deepEqual(warnTick(warned, hazards, 30), [], 'tick 3: far hazard still outside radius');
});

test('no warning fires per tick at 70 mph while stopped-speed gate applies', () => {
  const warned = new Set<string>();
  const hazards = [{ id: 'hz-1', dist: 300 }];
  assert.deepEqual(warnTick(warned, hazards, 0), [], 'no warning below MIN_SPEED_MPH');
  assert.equal(warned.size, 0);
});

test('after a trip reset, the same 3 hazards all fire again on the next trip (one per tick)', () => {
  const warned = new Set<string>();
  const hazards = [
    { id: 'hz-1', dist: 400 },
    { id: 'hz-2', dist: 500 },
    { id: 'hz-3', dist: 600 },
  ];

  // Trip 1: drain across ticks
  const trip1: string[] = [];
  for (let tick = 0; tick < 3; tick++) trip1.push(...warnTick(warned, hazards, 30));
  assert.deepEqual(trip1, ['hz-1', 'hz-2', 'hz-3'], 'trip 1: all 3 fire across ticks');

  // Further ticks — dedup suppresses all three
  assert.deepEqual(warnTick(warned, hazards, 30), [], 'dedup suppresses repeats within the trip');

  // stopDrive reset — new trip
  resetForNewTrip(warned);

  // Trip 2: all three fire again, one per tick
  const trip2: string[] = [];
  for (let tick = 0; tick < 3; tick++) trip2.push(...warnTick(warned, hazards, 30));
  assert.deepEqual(trip2, ['hz-1', 'hz-2', 'hz-3'], 'trip 2 after reset: all 3 fire again');
});

// ── B4b-src. Source-level: production picks only the closest crossing hazard ──

test('map.tsx collects crossing hazards then warns only the closest (per-tick limit)', () => {
  const effectStart = mapSrc.indexOf('// Hazard proximity warning (#72)');
  assert.ok(effectStart !== -1, 'Hazard proximity comment must exist in map.tsx');
  const region = mapSrc.slice(effectStart, effectStart + 4000);
  assert.ok(
    region.includes('crossing.sort((a, b) => a.dist - b.dist)'),
    'Expected: crossing hazards sorted by distance in the proximity effect',
  );
  assert.ok(
    region.includes('crossing[0]'),
    'Expected: only crossing[0] (the closest hazard) is warned per tick',
  );
  // Exactly one fireEvent call in the effect region — not one per hazard.
  const fires = region.split("'hazard_proximity'").length - 1;
  assert.equal(fires, 1, 'exactly one hazard_proximity fireEvent site in the effect');
});

// ── B4c. Source-level: proximity loop uses continue, never an early return ────

test('map.tsx hazard proximity loop skips hazards with continue, not return', () => {
  // Extract the for-loop body of the hazard proximity useEffect and assert it
  // contains no bare `return` (which would abort the whole tick after the
  // first hazard) — per-hazard skips must use `continue`.
  const effectStart = mapSrc.indexOf('// Hazard proximity warning (#72)');
  assert.ok(effectStart !== -1, 'Hazard proximity comment must exist in map.tsx');
  const loopStart = mapSrc.indexOf('for (const hazard of hazards)', effectStart);
  assert.ok(loopStart !== -1, 'for (const hazard of hazards) loop must exist in the effect');
  // Scan the loop body up to its closing brace by brace counting.
  const bodyOpen = mapSrc.indexOf('{', loopStart);
  let depth = 0;
  let end = bodyOpen;
  for (let i = bodyOpen; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') {
      depth--;
      if (depth === 0) { end = i; break; }
    }
  }
  const loopBody = mapSrc.slice(bodyOpen, end + 1);
  assert.ok(!/\breturn\b/.test(loopBody), 'proximity loop body must not contain return — use continue');
  assert.ok(/\bcontinue\b/.test(loopBody), 'proximity loop body must use continue for per-hazard skips');
});

// ── B5. hazardWarnedRef cleared on new trip ───────────────────────────────────

test('hazardWarnedRef is empty at the start of a fresh trip', () => {
  const warned = new Set<string>();
  assert.equal(warned.size, 0, 'fresh trip must start with an empty warned set');
});

test('stopDrive reset allows the same hazard to warn again on the next trip', () => {
  const warned = new Set<string>();

  // Trip 1: hazard warns
  shouldWarn(warned, 'hz-1', 400);
  assert.ok(warned.has('hz-1'), 'hazard must be recorded after trip 1');

  // stopDrive clears the set
  resetForNewTrip(warned);
  assert.equal(warned.size, 0, 'warned set must be empty after stopDrive');

  // Trip 2: same hazard warns again
  const firedAgain = shouldWarn(warned, 'hz-1', 400);
  assert.equal(firedAgain, true, 'same hazard must warn again on trip 2 after reset');
});

test('five consecutive trips each start with a clean warned set', () => {
  const warned = new Set<string>();

  for (let trip = 1; trip <= 5; trip++) {
    assert.equal(warned.size, 0, `trip ${trip} must start with an empty warned set`);
    shouldWarn(warned, 'hz-1', 400);
    shouldWarn(warned, 'hz-2', 200);
    assert.equal(warned.size, 2, `trip ${trip} must have 2 entries during the drive`);
    resetForNewTrip(warned);
  }
});

test('trip-2 warned set contains only trip-2 hazards, not trip-1 leftovers', () => {
  const warned = new Set<string>();

  // Trip 1
  shouldWarn(warned, 'hz-a', 400);
  resetForNewTrip(warned);

  // Trip 2 — different hazard
  shouldWarn(warned, 'hz-b', 300);

  assert.ok(!warned.has('hz-a'), 'trip-1 hazard must not bleed into trip 2');
  assert.ok( warned.has('hz-b'), 'trip-2 hazard must be present');
});

// ── B6. Speed gate — no warnings while stopped (#366) ────────────────────────

test('no warning fires at 0 mph even when a hazard is 400 m away', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-stopped', 400, 0);
  assert.equal(fired, false, 'warning must be suppressed when speed is 0 mph');
});

test('no warning fires at 4 mph (just below MIN_SPEED_MPH)', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-slow', 400, 4);
  assert.equal(fired, false, 'warning must be suppressed at 4 mph (below 5 mph threshold)');
});

test('warning fires once speed reaches MIN_SPEED_MPH (5 mph) with hazard 400 m away', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-moving', 400, 5);
  assert.equal(fired, true, 'warning must fire when speed is exactly MIN_SPEED_MPH');
});

test('warning fires at 30 mph with a hazard 400 m away', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-highway', 400, 30);
  assert.equal(fired, true, 'warning must fire at normal driving speed');
});

test('driver stopped then starts moving: warning fires only after crossing MIN_SPEED_MPH', () => {
  const warned = new Set<string>();

  // Three ticks at 0 mph — all suppressed
  assert.equal(shouldWarn(warned, 'hz-1', 400, 0), false, 'tick 1 suppressed at 0 mph');
  assert.equal(shouldWarn(warned, 'hz-1', 390, 2), false, 'tick 2 suppressed at 2 mph');
  assert.equal(shouldWarn(warned, 'hz-1', 380, 4), false, 'tick 3 suppressed at 4 mph');

  // Speed crosses threshold — warning fires
  assert.equal(shouldWarn(warned, 'hz-1', 370, 6), true, 'warning fires when speed reaches 6 mph');

  // Dedup: same hazard, still moving — must not fire again
  assert.equal(shouldWarn(warned, 'hz-1', 360, 30), false, 'dedup prevents a second warning');
});

// ── B7. Speed-adaptive radius (#365) ──────────────────────────────────────────
// Formula: max(804, speedMph * 0.44704 * 30) where 0.44704 = m/s per mph.
// 30-second lookahead: floor dominates on city/suburban roads; adaptive grows
// beyond 804 m above ~60 mph so highway drivers get earlier notice.

test('adaptiveRadius at 0 mph returns the 804 m floor', () => {
  const r = adaptiveRadius(0);
  assert.equal(r, 804, 'at 0 mph the floor must be 804 m');
});

test('adaptiveRadius at 30 mph returns floor (30 * 0.44704 * 30 ≈ 402 m < 804)', () => {
  // 30 * 0.44704 * 30 ≈ 402 m — below the 804 m floor
  const r = adaptiveRadius(30);
  assert.equal(r, 804, 'at 30 mph the 30-second distance is below the floor');
});

test('adaptiveRadius at 55 mph returns floor (55 * 0.44704 * 30 ≈ 737 m < 804)', () => {
  // 55 * 0.44704 * 30 ≈ 737 m — still below floor
  const r = adaptiveRadius(55);
  assert.equal(r, 804, 'at 55 mph the adaptive distance is still below the floor');
});

test('adaptiveRadius exceeds the floor at 65 mph (65 * 0.44704 * 30 ≈ 872 m)', () => {
  // 65 * 0.44704 * 30 ≈ 872 m — above 804 m
  const r = adaptiveRadius(65);
  assert.ok(r > 804, `at 65 mph the adaptive radius (${r.toFixed(1)} m) must exceed the floor`);
});

test('adaptiveRadius at 70 mph is approximately 939 m (70 * 0.44704 * 30)', () => {
  // 70 * 0.44704 * 30 ≈ 939 m
  const r = adaptiveRadius(70);
  assert.ok(r > 930 && r < 950, `expected ~939 m at 70 mph, got ${r.toFixed(0)} m`);
});

test('adaptiveRadius at 80 mph is approximately 1 073 m (80 * 0.44704 * 30)', () => {
  // 80 * 0.44704 * 30 ≈ 1 073 m
  const r = adaptiveRadius(80);
  assert.ok(r > 1060 && r < 1090, `expected ~1 073 m at 80 mph, got ${r.toFixed(0)} m`);
});

// ── B7b. Upper cap on the adaptive radius (#592) ─────────────────────────────
// min(1500, max(804, speedMph * 0.44704 * 30)): the uncapped 30-second
// lookahead grows unbounded with speed (100 mph → 1 341 m, 150 mph → 2 012 m);
// the cap ensures Rager never warns more than 1 500 m (~0.93 mi) ahead.

test('map.tsx defines MAX_HAZARD_WARN_METERS at 1500', () => {
  assert.ok(
    mapSrc.includes('const MAX_HAZARD_WARN_METERS = 1500'),
    'Expected: const MAX_HAZARD_WARN_METERS = 1500 in map.tsx (#592)',
  );
});

test('map.tsx warnRadius formula caps with Math.min(MAX_HAZARD_WARN_METERS, ...)', () => {
  assert.ok(
    mapSrc.includes('Math.min(') &&
      /Math\.min\(\s*MAX_HAZARD_WARN_METERS,\s*Math\.max\(HAZARD_WARN_METERS,/.test(mapSrc),
    'Expected: Math.min(MAX_HAZARD_WARN_METERS, Math.max(HAZARD_WARN_METERS, ...)) in map.tsx',
  );
});

test('adaptiveRadius at 100 mph is below the cap (100 * 0.44704 * 30 ≈ 1 341 m)', () => {
  const r = adaptiveRadius(100);
  assert.ok(r > 1330 && r < 1350, `expected ~1 341 m at 100 mph, got ${r.toFixed(0)} m`);
  assert.ok(r < MAX_HAZARD_WARN_METERS, '100 mph is still under the 1 500 m cap');
});

test('adaptiveRadius hits the cap between ~111 and ~112 mph', () => {
  // Uncapped crossover: 1500 / (0.44704 * 30) ≈ 111.85 mph
  assert.ok(adaptiveRadius(111) < MAX_HAZARD_WARN_METERS, '111 mph must be below the cap');
  assert.equal(adaptiveRadius(112), MAX_HAZARD_WARN_METERS, '112 mph must be clamped to 1 500 m');
});

test('adaptiveRadius at 120 mph is capped at 1 500 m (uncapped would be ~1 609 m)', () => {
  assert.equal(adaptiveRadius(120), MAX_HAZARD_WARN_METERS, 'cap must apply at 120 mph');
});

test('adaptiveRadius at simulator speeds (200 / 500 mph) never exceeds 1 500 m', () => {
  for (const spd of [200, 500]) {
    assert.equal(
      adaptiveRadius(spd),
      MAX_HAZARD_WARN_METERS,
      `radius at ${spd} mph must be clamped to the 1 500 m cap`,
    );
  }
});

test('a hazard 1 600 m away does NOT warn even at 200 mph (cap holds)', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-beyond-cap', 1600, 200);
  assert.equal(fired, false, 'hazard beyond the 1 500 m cap must not warn at any speed');
});

test('a hazard exactly at the cap boundary (1 500 m) warns at high speed', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-at-cap', 1500, 150);
  assert.equal(fired, true, 'hazard at exactly 1 500 m must warn when speed maxes the radius');
});

test('cap does not change behaviour below the crossover speed (80 mph, 1 000 m hazard)', () => {
  const warned = new Set<string>();
  // 80 mph → 1 073 m radius: 1 000 m hazard warns, cap untouched
  const fired = shouldWarn(warned, 'hz-highway-80', 1000, 80);
  assert.equal(fired, true, '80 mph behaviour must be unchanged by the cap');
});

test('a hazard 900 m away does NOT warn at 55 mph (floor radius is 804 m)', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-far-suburban', 900, 55);
  assert.equal(fired, false, '900 m hazard must not warn at 55 mph — floor radius is 804 m');
});

test('a hazard 900 m away DOES warn at 70 mph (adaptive radius ≈ 939 m)', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-far-highway', 900, 70);
  assert.equal(fired, true, '900 m hazard must warn at 70 mph — adaptive radius ~939 m exceeds 900 m');
});

test('a hazard 400 m away warns at all typical driving speeds above MIN_SPEED_MPH', () => {
  // Use speeds >= MIN_SPEED_MPH (5 mph); stopped speeds are covered in B6
  for (const spd of [5, 30, 55, 70]) {
    const warned = new Set<string>();
    const fired = shouldWarn(warned, 'hz-close', 400, spd);
    assert.equal(fired, true, `400 m hazard must warn at ${spd} mph (within 804 m floor)`);
  }
});

test('a hazard at exactly the floor boundary (804 m) warns at MIN_SPEED_MPH', () => {
  const warned = new Set<string>();
  const fired = shouldWarn(warned, 'hz-floor', 804, 5);
  assert.equal(fired, true, 'hazard at 804 m must warn at MIN_SPEED_MPH (floor boundary)');
});

test('dedup still works with speed-adaptive radius — same hazard fires only once per trip', () => {
  const warned = new Set<string>();
  // First tick at 200 mph (above floor threshold) — fires
  shouldWarn(warned, 'hz-hw', 1000, 200);
  // Second tick — same hazard, same speed — must NOT fire
  const second = shouldWarn(warned, 'hz-hw', 950, 200);
  assert.equal(second, false, 'dedup must suppress repeat warnings even with adaptive radius');
});

// ── C. Source-level: prompt template uses meta.emoji and meta.label ───────────

test('map.tsx hazard_proximity prompt includes meta.emoji', () => {
  assert.ok(
    mapSrc.includes('meta.emoji'),
    'Expected: meta.emoji in the hazard_proximity fireEvent prompt in map.tsx',
  );
});

test('map.tsx hazard_proximity prompt includes meta.label', () => {
  assert.ok(
    mapSrc.includes('meta.label'),
    'Expected: meta.label in the hazard_proximity fireEvent prompt in map.tsx',
  );
});

test('map.tsx reads meta from HAZARD_META[hazard.kind]', () => {
  assert.ok(
    mapSrc.includes('HAZARD_META[hazard.kind]'),
    'Expected: const meta = HAZARD_META[hazard.kind] in the proximity useEffect',
  );
});

test('map.tsx prompt template matches the expected sarcastic format', () => {
  assert.ok(
    mapSrc.includes('Warn the driver sarcastically.'),
    'Expected: prompt ending with "Warn the driver sarcastically." in the proximity useEffect',
  );
});

// ── D. Per-kind pure-logic: correct emoji+label per HazardKind ────────────────
// Mirrors the exact prompt built in map.tsx:
//   `${meta.emoji} ${meta.label} reported ${dist}m ahead. Warn the driver sarcastically.`

/** Builds the same prompt string that map.tsx produces for a proximity warning. */
function buildProximityPrompt(kind: HazardKind, distM: number): string {
  const meta = HAZARD_META[kind];
  return `${meta.emoji} ${meta.label} reported ${Math.round(distM)}m ahead. Warn the driver sarcastically.`;
}

const NON_JERK_KINDS = ['camera', 'accident', 'police', 'hazard', 'closure'] as const;

for (const kind of NON_JERK_KINDS) {
  const meta = HAZARD_META[kind];

  test(`HAZARD_META[${kind}] has a non-empty emoji`, () => {
    assert.ok(meta.emoji.length > 0, `emoji for "${kind}" must not be empty`);
  });

  test(`HAZARD_META[${kind}] has a non-empty label`, () => {
    assert.ok(meta.label.length > 0, `label for "${kind}" must not be empty`);
  });

  test(`proximity prompt for "${kind}" includes the correct emoji (${meta.emoji})`, () => {
    const prompt = buildProximityPrompt(kind, 400);
    assert.ok(
      prompt.includes(meta.emoji),
      `prompt for "${kind}" must include emoji "${meta.emoji}": got "${prompt}"`,
    );
  });

  test(`proximity prompt for "${kind}" includes the correct label (${meta.label})`, () => {
    const prompt = buildProximityPrompt(kind, 400);
    assert.ok(
      prompt.includes(meta.label),
      `prompt for "${kind}" must include label "${meta.label}": got "${prompt}"`,
    );
  });

  test(`proximity prompt for "${kind}" does NOT include another kind's label`, () => {
    const prompt = buildProximityPrompt(kind, 400);
    for (const other of NON_JERK_KINDS) {
      if (other === kind) continue;
      const otherLabel = HAZARD_META[other].label;
      assert.ok(
        !prompt.includes(otherLabel),
        `prompt for "${kind}" must not include "${other}" label "${otherLabel}": got "${prompt}"`,
      );
    }
  });
}

// ── D6. Specific label spot-checks (camera vs police cross-contamination) ─────

test('camera prompt says "Speed Camera", not "Police"', () => {
  const prompt = buildProximityPrompt('camera', 300);
  assert.ok( prompt.includes('Speed Camera'), 'camera prompt must include "Speed Camera"');
  assert.ok(!prompt.includes('Police'),       'camera prompt must NOT include "Police"');
});

test('police prompt says "Police", not "Speed Camera"', () => {
  const prompt = buildProximityPrompt('police', 300);
  assert.ok( prompt.includes('Police'),       'police prompt must include "Police"');
  assert.ok(!prompt.includes('Speed Camera'), 'police prompt must NOT include "Speed Camera"');
});

test('accident prompt says "Accident", not "Road Hazard"', () => {
  const prompt = buildProximityPrompt('accident', 300);
  assert.ok( prompt.includes('Accident'),    'accident prompt must include "Accident"');
  assert.ok(!prompt.includes('Road Hazard'), 'accident prompt must NOT include "Road Hazard"');
});

test('hazard prompt says "Road Hazard", not "Closure"', () => {
  const prompt = buildProximityPrompt('hazard', 300);
  assert.ok( prompt.includes('Road Hazard'), 'hazard prompt must include "Road Hazard"');
  assert.ok(!prompt.includes('Closure'),     'hazard prompt must NOT include "Closure"');
});

test('closure prompt says "Closure", not "Accident"', () => {
  const prompt = buildProximityPrompt('closure', 300);
  assert.ok( prompt.includes('Closure'),  'closure prompt must include "Closure"');
  assert.ok(!prompt.includes('Accident'), 'closure prompt must NOT include "Accident"');
});

// ── D7. jerk kind is excluded from proximity warnings ─────────────────────────

test('map.tsx skips jerk kind before reading HAZARD_META — guard appears before meta lookup', () => {
  const jerkSkipIdx = mapSrc.indexOf("if (hazard.kind === 'jerk') continue;");
  assert.ok(jerkSkipIdx !== -1, "jerk skip guard must be present in map.tsx");

  const metaLookupIdx = mapSrc.indexOf('HAZARD_META[hazard.kind]');
  assert.ok(metaLookupIdx !== -1, 'HAZARD_META[hazard.kind] must be present in map.tsx');

  assert.ok(
    jerkSkipIdx < metaLookupIdx,
    'jerk skip guard must appear BEFORE the HAZARD_META lookup so jerk never reaches the prompt',
  );
});

test('HAZARD_META jerk entry exists but is never used in the proximity prompt', () => {
  // Verify jerk has a meta entry (the map is complete)
  assert.ok(HAZARD_META['jerk'], 'HAZARD_META must have a jerk entry');

  // Verify that the proximity prompt is never built for jerk by checking that
  // the source skips it before any prompt construction.
  const skipIdx   = mapSrc.indexOf("if (hazard.kind === 'jerk') continue;");
  const promptIdx = mapSrc.indexOf("'hazard_proximity'");
  assert.ok(skipIdx !== -1 && promptIdx !== -1, 'both guard and event must be in map.tsx');

  // The skip must come before the fireEvent call inside the same loop
  assert.ok(skipIdx < promptIdx, 'jerk guard fires before hazard_proximity event is reachable');
});

// ── E. Distance in the prompt reflects the real distance (#581) ───────────────
// The prompt must embed `${Math.round(dist)}m ahead` — the live computed
// haversine distance, rounded — never a hardcoded or stale value.

test('map.tsx prompt embeds Math.round(dist) — not a hardcoded number', () => {
  assert.ok(
    mapSrc.includes('${Math.round(dist)}m ahead'),
    'Expected: `${Math.round(dist)}m ahead` template in the hazard_proximity prompt',
  );
});

test('map.tsx prompt does not contain a hardcoded "0m ahead" literal', () => {
  assert.ok(
    !mapSrc.includes('`0m ahead') && !mapSrc.includes(' 0m ahead'),
    'The prompt must never hardcode "0m ahead"',
  );
});

test('map.tsx computes dist via haversineMeters before building the prompt', () => {
  const effectStart = mapSrc.indexOf('// Hazard proximity warning (#72)');
  assert.ok(effectStart !== -1, 'Hazard proximity comment must exist in map.tsx');
  const distIdx = mapSrc.indexOf('haversineMeters', effectStart);
  const promptIdx = mapSrc.indexOf('${Math.round(dist)}m ahead', effectStart);
  assert.ok(distIdx !== -1, 'haversineMeters must be called in the proximity useEffect');
  assert.ok(promptIdx !== -1, 'prompt template must be inside the proximity useEffect region');
  assert.ok(distIdx < promptIdx, 'dist must be computed before the prompt is built');
});

test('prompt with dist=400 contains "400m ahead" verbatim', () => {
  const prompt = buildProximityPrompt('police', 400);
  assert.ok(prompt.includes('400m ahead'), `expected "400m ahead" in "${prompt}"`);
});

test('prompt with dist=0 says "0m ahead" (formatting still correct at zero)', () => {
  const prompt = buildProximityPrompt('camera', 0);
  assert.ok(prompt.includes('0m ahead'), `expected "0m ahead" in "${prompt}"`);
});

test('prompt with dist=803 says "803m ahead" (just inside the 804 m floor)', () => {
  const prompt = buildProximityPrompt('accident', 803);
  assert.ok(prompt.includes('803m ahead'), `expected "803m ahead" in "${prompt}"`);
});

test('prompt with dist=804 says "804m ahead" (exact floor boundary)', () => {
  const prompt = buildProximityPrompt('hazard', 804);
  assert.ok(prompt.includes('804m ahead'), `expected "804m ahead" in "${prompt}"`);
});

test('fractional distances are rounded, not truncated (803.6 → 804m)', () => {
  const prompt = buildProximityPrompt('closure', 803.6);
  assert.ok(prompt.includes('804m ahead'), `expected rounded "804m ahead" in "${prompt}"`);
  assert.ok(!prompt.includes('803m ahead'), 'must not truncate 803.6 to 803');
});

test('fractional distances round down below .5 (400.4 → 400m)', () => {
  const prompt = buildProximityPrompt('police', 400.4);
  assert.ok(prompt.includes('400m ahead'), `expected "400m ahead" in "${prompt}"`);
});

test('prompt distance matches the actual haversine distance to the hazard', () => {
  // Car at origin, hazard ~400 m north — the number in the prompt must be the
  // rounded haversine result, not a stale or invented value.
  const car = { latitude: 37.7749, longitude: -122.4194 };
  const hazard = { latitude: 37.7785, longitude: -122.4194 };
  const dist = haversineMeters(car, hazard);
  const prompt = buildProximityPrompt('camera', dist);
  assert.ok(
    prompt.includes(`${Math.round(dist)}m ahead`),
    `prompt must embed the real rounded distance ${Math.round(dist)}m: got "${prompt}"`,
  );
  // Sanity: an impossible number like 42000 never appears for a 400 m hazard.
  assert.ok(!prompt.includes('42000m'), 'prompt must not contain an impossible distance');
});

// ── F. HAZARD_META exhaustiveness ──────────────────────────────────────────────
// HAZARD_META is typed Record<HazardKind, …>, so every member of the HazardKind
// union MUST have an entry. If a new kind is added to the union but forgotten in
// the map, HAZARD_META[hazard.kind] returns undefined and the proximity prompt
// crashes at runtime ("Cannot read properties of undefined"). These tests read
// the union from hazardsApi.ts source so the check survives even when the
// runtime import happens to be complete.

const hazardsApiSrc = readFileSync(join(__dir, '../lib/hazardsApi.ts'), 'utf8');

/** Parses the HazardKind union members out of hazardsApi.ts source. */
function parseHazardKindUnion(src: string): string[] {
  const m = src.match(/export type HazardKind\s*=\s*([^;]+);/);
  assert.ok(m, 'export type HazardKind = ... must exist in hazardsApi.ts');
  const members = [...m![1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.ok(members.length > 0, 'HazardKind union must have at least one member');
  return members;
}

test('every HazardKind union member has an entry in HAZARD_META', () => {
  const kinds = parseHazardKindUnion(hazardsApiSrc);
  for (const kind of kinds) {
    assert.ok(
      Object.prototype.hasOwnProperty.call(HAZARD_META, kind),
      `HAZARD_META is missing an entry for HazardKind "${kind}" — HAZARD_META[hazard.kind] ` +
        'would be undefined and the proximity prompt would crash at runtime',
    );
  }
});

test('HAZARD_META has no extra keys beyond the HazardKind union', () => {
  const kinds = new Set(parseHazardKindUnion(hazardsApiSrc));
  for (const key of Object.keys(HAZARD_META)) {
    assert.ok(
      kinds.has(key),
      `HAZARD_META has key "${key}" that is not a member of the HazardKind union`,
    );
  }
});

test('HazardKind union parsed from source matches the known current members', () => {
  // Sanity check that the parser actually extracted a plausible union — guards
  // against the regex silently matching nothing meaningful after a refactor.
  const kinds = parseHazardKindUnion(hazardsApiSrc);
  for (const expected of ['camera', 'accident', 'police', 'hazard', 'closure', 'jerk']) {
    assert.ok(kinds.includes(expected), `parsed HazardKind union must include "${expected}"`);
  }
});

test('every HAZARD_META entry has a truthy emoji, label, and color', () => {
  for (const [kind, meta] of Object.entries(HAZARD_META)) {
    assert.ok(meta, `HAZARD_META["${kind}"] must be defined`);
    assert.ok(meta.emoji, `HAZARD_META["${kind}"].emoji must be truthy`);
    assert.ok(meta.label, `HAZARD_META["${kind}"].label must be truthy`);
    assert.ok(meta.color, `HAZARD_META["${kind}"].color must be truthy`);
    assert.equal(typeof meta.emoji, 'string', `emoji for "${kind}" must be a string`);
    assert.equal(typeof meta.label, 'string', `label for "${kind}" must be a string`);
    assert.equal(typeof meta.color, 'string', `color for "${kind}" must be a string`);
  }
});

test('HAZARD_META is annotated Record<HazardKind, …> in source — not a partial', () => {
  // The full Record annotation is what makes tsc enforce exhaustiveness. If it
  // is weakened to Partial<Record<…>> or dropped, a forgotten kind compiles
  // fine and crashes at runtime instead.
  assert.match(
    hazardsApiSrc,
    /export const HAZARD_META:\s*Record<HazardKind,/,
    'HAZARD_META must be typed Record<HazardKind, …> so TypeScript enforces exhaustiveness',
  );
  assert.ok(
    !/Partial<Record<HazardKind/.test(hazardsApiSrc),
    'HAZARD_META must NOT be typed Partial<Record<HazardKind, …>>',
  );
});

// ── G. Multiple hazards near a red light all warn after the driver moves (#587)
// When N hazards sit within radius of a stopped driver, the speed gate must
// suppress ALL of them, and once speed crosses MIN_SPEED_MPH each hazard must
// fire exactly one warning on the next tick — not just the first one iterated.

test('three close hazards are ALL suppressed at 0 mph (red light)', () => {
  const warned = new Set<string>();
  const hazardDists: Array<[string, number]> = [['hz-a', 200], ['hz-b', 400], ['hz-c', 600]];
  for (const [id, dist] of hazardDists) {
    assert.equal(shouldWarn(warned, id, dist, 0), false, `${id} must be suppressed at 0 mph`);
  }
  assert.equal(warned.size, 0, 'no hazard may be recorded as warned while stopped');
});

test('after speeding up to 6 mph, all three hazards fire exactly once each', () => {
  const warned = new Set<string>();
  const hazardDists: Array<[string, number]> = [['hz-a', 200], ['hz-b', 400], ['hz-c', 600]];

  // Tick 1: red light — all suppressed
  for (const [id, dist] of hazardDists) shouldWarn(warned, id, dist, 0);
  assert.equal(warned.size, 0, 'warned set must stay empty while stopped');

  // Tick 2: driver moves at 6 mph — every hazard fires
  let fired = 0;
  for (const [id, dist] of hazardDists) {
    if (shouldWarn(warned, id, dist, 6)) fired++;
  }
  assert.equal(fired, 3, 'all 3 hazards must fire after speed crosses MIN_SPEED_MPH');
  assert.equal(warned.size, 3, 'all 3 hazards must be recorded as warned');

  // Tick 3: still moving — none fire again (dedup)
  let repeat = 0;
  for (const [id, dist] of hazardDists) {
    if (shouldWarn(warned, id, dist, 30)) repeat++;
  }
  assert.equal(repeat, 0, 'no hazard may fire a second warning');
});

test('multiple stopped ticks never partially consume the hazard list', () => {
  const warned = new Set<string>();
  const ids = ['hz-1', 'hz-2', 'hz-3'];
  // Simulate a long red light: 5 ticks at 0–4 mph
  for (const spd of [0, 1, 2, 3, 4]) {
    for (const id of ids) shouldWarn(warned, id, 300, spd);
  }
  assert.equal(warned.size, 0, 'stopped ticks must not mark ANY hazard as warned');
  // First moving tick: all three fire
  const firedIds = ids.filter((id) => shouldWarn(warned, id, 300, 6));
  assert.deepEqual(firedIds, ids, 'every hazard must fire on the first moving tick');
});

// Source-level wiring: the speed gate must be a whole-effect early return that
// runs BEFORE the for-loop — suppressing the entire tick — never a `break` or
// mid-loop return that would announce only the first hazard and skip the rest.

test('speed gate appears before the hazard for-loop (whole-tick suppression)', () => {
  const gateIdx = mapSrc.indexOf('if (currentSpeedMph < MIN_SPEED_MPH) return;');
  const loopIdx = mapSrc.indexOf('for (const hazard of hazards)');
  assert.ok(gateIdx !== -1, 'speed gate must exist in map.tsx');
  assert.ok(loopIdx !== -1, 'hazard for-loop must exist in map.tsx');
  assert.ok(gateIdx < loopIdx, 'speed gate must run before the loop, suppressing the whole tick');
});

test('hazard loop contains no break/return that would skip remaining hazards', () => {
  const loopIdx = mapSrc.indexOf('for (const hazard of hazards)');
  assert.ok(loopIdx !== -1, 'hazard for-loop must exist');
  // Loop body ends at the dep-array line of the same effect
  const endIdx = mapSrc.indexOf('[carPos, hazards, driveMode, travelMode, currentSpeedMph]', loopIdx);
  assert.ok(endIdx !== -1, 'effect dep array must follow the loop');
  const loopBody = mapSrc.slice(loopIdx, endIdx);
  assert.ok(!/\bbreak;/.test(loopBody), 'loop must not break — every hazard gets its own check');
  assert.ok(!/\breturn;/.test(loopBody), 'loop must not return mid-iteration — remaining hazards would be skipped');
  assert.ok(/\bcontinue;/.test(loopBody), 'per-hazard skips must use continue, not break/return');
});
