/**
 * Tests for segment-distance off-route detection.
 *
 * These tests guard against regressions in distanceToRoute / distanceToSegment
 * that would cause false wrong-turn accusations on sparse polylines (e.g. highway
 * segments where vertices can be hundreds of metres apart).
 *
 * Key invariant: a point midway along a long sparse segment should measure
 * near-zero perpendicular distance, NOT ~half-segment-length as vertex-only
 * nearest-point math would produce.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { distanceToRoute } from '../lib/nav';
import {
  advanceOffRouteCounter,
  OFF_ROUTE_ACCURACY_CAP_METERS,
  OFF_ROUTE_CONSECUTIVE,
  OFF_ROUTE_METERS,
} from '../lib/offRoute';

const testDir = dirname(fileURLToPath(import.meta.url));
const mapSource = readFileSync(join(testDir, '../app/map.tsx'), 'utf8');

// ─── helpers ──────────────────────────────────────────────────────────────────

/** Build a single-segment route from (lat,lon) to (lat2,lon2). */
function seg(
  lat: number, lon: number,
  lat2: number, lon2: number,
) {
  return [
    { latitude: lat, longitude: lon },
    { latitude: lat2, longitude: lon2 },
  ];
}

// ─── sparse highway segment — the critical regression case ────────────────────

test('midpoint of a sparse 850 m highway segment is near 0 m (not ~425 m)', () => {
  // A single segment ~852 m long running east along lat 40°.
  // Vertex-only math would put the midpoint ~426 m from the nearest vertex.
  // Segment-based math must return ≈ 0 m.
  const coords = seg(40.0, -74.0, 40.0, -73.99);

  // Exact midpoint, exactly on the segment — distance must be 0.
  const midpoint = { latitude: 40.0, longitude: -73.995 };
  const dist = distanceToRoute(midpoint, coords);

  assert.ok(
    dist < 1,
    `midpoint of sparse segment should be < 1 m away; got ${dist.toFixed(2)} m (vertex-only would give ~426 m)`,
  );
});

test('point 5 m perpendicular to mid-segment measures ≈ 5 m, not ~426 m', () => {
  // Route: lat 40, lon -74 → lon -73.99  (≈852 m east).
  // 0.00005° northward ≈ 5.6 m at this latitude.
  const coords = seg(40.0, -74.0, 40.0, -73.99);
  const slightlyNorth = { latitude: 40.00005, longitude: -73.995 };
  const dist = distanceToRoute(slightlyNorth, coords);

  assert.ok(
    dist < 10,
    `5 m perpendicular to segment mid should report < 10 m; got ${dist.toFixed(2)} m`,
  );
  // Confirm vertex-only would have been grossly wrong (≈426 m).
  assert.ok(
    dist < 50,
    `segment-based distance must not approach the ~426 m vertex-only value; got ${dist.toFixed(2)} m`,
  );
});

test('point midway along a 2 km sparse segment stays on-route (< OFF_ROUTE_METERS)', () => {
  // Wider segment: two coords roughly 2 km apart.
  // Simulates a rural highway with one step per 2 km.
  const coords = seg(40.0, -74.0, 40.0, -73.98); // ~1704 m east
  const midpoint = { latitude: 40.0, longitude: -73.99 }; // exact midpoint
  const dist = distanceToRoute(midpoint, coords);

  assert.ok(
    dist < OFF_ROUTE_METERS,
    `midpoint of 2 km segment must be on-route (< ${OFF_ROUTE_METERS} m); got ${dist.toFixed(2)} m`,
  );
});

// ─── point clearly off route ──────────────────────────────────────────────────

test('point 200 m north of a segment is detected as off-route', () => {
  // 0.002° ≈ 222 m north
  const coords = seg(0.0, 0.0, 0.0, 0.02);
  const farNorth = { latitude: 0.002, longitude: 0.01 };
  const dist = distanceToRoute(farNorth, coords);

  assert.ok(
    dist > OFF_ROUTE_METERS,
    `200 m off-route point should exceed ${OFF_ROUTE_METERS} m; got ${dist.toFixed(1)} m`,
  );
});

test('point 500 m away from a short segment reports > 400 m', () => {
  // Route: two coords 10 m apart.
  // Point is 500 m to the north of the segment midpoint.
  const coords = seg(0.0, 0.0, 0.0, 0.0001); // ~11 m
  const farAway = { latitude: 0.0045, longitude: 0.00005 }; // ≈500 m north
  const dist = distanceToRoute(farAway, coords);

  assert.ok(
    dist > 400,
    `point 500 m away should report > 400 m; got ${dist.toFixed(1)} m`,
  );
});

// ─── degenerate segment (a === b) ────────────────────────────────────────────

test('degenerate segment (both coords identical) falls back to point distance', () => {
  // When start === end the segment has zero length; distance should equal
  // haversine from the point to that single vertex.
  const vertex = { latitude: 40.0, longitude: -74.0 };
  const coords = [vertex, { ...vertex }]; // identical
  const point = { latitude: 40.001, longitude: -74.0 }; // ~111 m north

  const dist = distanceToRoute(point, coords);

  // Expect roughly 111 m (0.001° lat ≈ 111.3 m)
  assert.ok(
    dist > 100 && dist < 130,
    `degenerate segment should return point-to-vertex distance ≈111 m; got ${dist.toFixed(1)} m`,
  );
});

test('degenerate segment does not return Infinity or NaN', () => {
  const vertex = { latitude: 51.5, longitude: -0.1 };
  const coords = [vertex, { ...vertex }];
  const point = { latitude: 51.501, longitude: -0.1 };
  const dist = distanceToRoute(point, coords);

  assert.ok(isFinite(dist), `degenerate segment must not return Infinity/NaN; got ${dist}`);
  assert.ok(!isNaN(dist), 'degenerate segment must not return NaN');
});

// ─── single-coord polyline ────────────────────────────────────────────────────

test('single-coord route returns distance to that one point', () => {
  const coords = [{ latitude: 40.0, longitude: -74.0 }];
  const point = { latitude: 40.001, longitude: -74.0 }; // ~111 m north

  const dist = distanceToRoute(point, coords);

  assert.ok(
    dist > 100 && dist < 130,
    `single-coord route should return point-to-vertex distance ≈111 m; got ${dist.toFixed(1)} m`,
  );
});

test('single-coord route at exact position returns 0', () => {
  const coords = [{ latitude: 40.0, longitude: -74.0 }];
  const dist = distanceToRoute({ latitude: 40.0, longitude: -74.0 }, coords);
  assert.strictEqual(dist, 0);
});

test('empty route returns Infinity', () => {
  const dist = distanceToRoute({ latitude: 40.0, longitude: -74.0 }, []);
  assert.strictEqual(dist, Infinity);
});

// ─── GPS accuracy threshold widening ─────────────────────────────────────────
//
// map.tsx computes:
//   isOffRoute = dist > OFF_ROUTE_METERS + min(accuracy, OFF_ROUTE_ACCURACY_CAP_METERS)
//
// These tests confirm the arithmetic is correct — a point that exceeds the raw
// OFF_ROUTE_METERS threshold may still be "on route" once GPS accuracy is added,
// but accuracy can only widen the corridor up to the cap (#late-reroute).

/** The exact widening formula map.tsx uses. */
const widened = (accuracy: number) =>
  OFF_ROUTE_METERS + Math.min(accuracy, OFF_ROUTE_ACCURACY_CAP_METERS);

test('accuracy=20 widens effective threshold — point at 70 m is NOT off-route', () => {
  // Build a route and a point ≈70 m north of it.
  // 0.00063° ≈ 70 m at the equator (111,320 m/°).
  const coords = seg(0.0, 0.0, 0.0, 0.02);
  const point = { latitude: 0.00063, longitude: 0.01 };

  const dist = distanceToRoute(point, coords);
  const effectiveThreshold = widened(20); // 80 m

  assert.ok(
    dist > OFF_ROUTE_METERS,
    `70 m point should exceed raw OFF_ROUTE_METERS=${OFF_ROUTE_METERS}; got ${dist.toFixed(1)} m`,
  );
  assert.ok(
    dist < effectiveThreshold,
    `but 70 m should be inside the widened threshold (${effectiveThreshold} m with accuracy=20); got ${dist.toFixed(1)} m`,
  );
  assert.strictEqual(dist > effectiveThreshold, false,
    'with accuracy=20, point at ~70 m must NOT be flagged as off-route');
});

test('accuracy=20 — point at 95 m IS off-route even with widened threshold', () => {
  // 0.00086° ≈ 95 m
  const coords = seg(0.0, 0.0, 0.0, 0.02);
  const point = { latitude: 0.00086, longitude: 0.01 };

  const dist = distanceToRoute(point, coords);
  const effectiveThreshold = widened(20); // 80 m

  assert.strictEqual(dist > effectiveThreshold, true,
    `95 m point must be off-route even with accuracy=20 (threshold=${effectiveThreshold} m); dist=${dist.toFixed(1)} m`);
});

test('accuracy cap: accuracy=150 widens the corridor no further than the cap', () => {
  // A phone reporting 150 m accuracy must not stretch the corridor to 210 m —
  // that would make a genuine wrong turn undetectable (#late-reroute).
  assert.strictEqual(widened(150), OFF_ROUTE_METERS + OFF_ROUTE_ACCURACY_CAP_METERS);
  // A ~120 m point is off-route even during a terrible-accuracy stretch.
  const coords = seg(0.0, 0.0, 0.0, 0.02);
  const point = { latitude: 0.00108, longitude: 0.01 }; // ≈120 m
  const dist = distanceToRoute(point, coords);
  assert.strictEqual(dist > widened(150), true,
    `120 m point must be off-route with capped threshold ${widened(150)} m; dist=${dist.toFixed(1)} m`);
});

test('accuracy=0 keeps threshold at OFF_ROUTE_METERS exactly', () => {
  // Point just inside the unwidened threshold
  // 0.0009° ≈ 100.2 m — just over OFF_ROUTE_METERS
  const coords = seg(0.0, 0.0, 0.0, 0.02);
  const justOver = { latitude: 0.0009, longitude: 0.01 };

  const dist = distanceToRoute(justOver, coords);
  const isOffRoute = dist > OFF_ROUTE_METERS + 0;
  assert.strictEqual(
    isOffRoute,
    true,
    `point just over OFF_ROUTE_METERS should fire with accuracy=0; dist=${dist.toFixed(1)} m`,
  );
});

// ─── GPS startup window — cold-fix accuracy guard ─────────────────────────────
//
// At trip start, GPS accuracy can be 50–200 m (cold fix, urban canyon multipath).
// map.tsx widens the threshold: isOffRoute = dist > OFF_ROUTE_METERS + accuracy
// so a reading inside that corridor must never advance the consecutive counter to
// the reroute threshold.
//
// These tests simulate 3 back-to-back readings at accuracy=150 m and confirm
// advanceOffRouteCounter never fires shouldReroute.

test('startup: 3 GPS readings at accuracy=150 m inside the capped widened corridor never reroute', () => {
  // OFF_ROUTE_METERS=60, accuracy=150 capped at 30 → effectiveThreshold=90 m.
  // Place the driver ~80 m from the route — beyond raw threshold, inside widened threshold.
  // 0.00072° ≈ 80 m at equator (111,320 m/°).
  const coords = seg(0.0, 0.0, 0.0, 0.02);
  const startup = { latitude: 0.00072, longitude: 0.01 }; // ~80 m north of segment mid

  const effectiveThreshold = widened(150); // 90 m

  let count = 0;
  let rerouted = false;

  for (let tick = 0; tick < 3; tick++) {
    const dist = distanceToRoute(startup, coords);

    // Guard: dist must exceed raw threshold (so accuracy IS needed to suppress it)
    assert.ok(
      dist > OFF_ROUTE_METERS,
      `tick ${tick}: ~80 m point should exceed raw OFF_ROUTE_METERS=${OFF_ROUTE_METERS}; got ${dist.toFixed(1)} m`,
    );

    // Guard: dist must fall inside widened threshold
    assert.ok(
      dist < effectiveThreshold,
      `tick ${tick}: ~80 m point should be inside widened threshold=${effectiveThreshold} m; got ${dist.toFixed(1)} m`,
    );

    // Apply the same formula map.tsx uses
    const isOffRoute = dist > effectiveThreshold;
    const result = advanceOffRouteCounter(isOffRoute, count);
    count = result.newCount;
    if (result.shouldReroute) rerouted = true;
  }

  assert.strictEqual(
    rerouted,
    false,
    `shouldReroute must never fire for ${OFF_ROUTE_CONSECUTIVE} startup readings inside OFF_ROUTE_METERS + accuracy`,
  );
  assert.strictEqual(
    count,
    0,
    `counter must stay at 0 for readings inside widened threshold; got ${count}`,
  );
});

test('startup: readings beyond (OFF_ROUTE_METERS + accuracy) still fire reroute after OFF_ROUTE_CONSECUTIVE ticks', () => {
  // A truly lost driver, 300 m from route — beyond even the widened threshold.
  // 0.0027° ≈ 300 m at equator.
  const coords = seg(0.0, 0.0, 0.0, 0.02);
  const trulyLost = { latitude: 0.0027, longitude: 0.01 }; // ~300 m north

  const effectiveThreshold = widened(150); // 90 m

  let count = 0;
  let rerouted = false;

  for (let tick = 0; tick < OFF_ROUTE_CONSECUTIVE; tick++) {
    const dist = distanceToRoute(trulyLost, coords);

    // Guard: must exceed widened threshold
    assert.ok(
      dist > effectiveThreshold,
      `tick ${tick}: ~300 m point should exceed widened threshold=${effectiveThreshold} m; got ${dist.toFixed(1)} m`,
    );

    const isOffRoute = dist > effectiveThreshold;
    const result = advanceOffRouteCounter(isOffRoute, count);
    count = result.newCount;
    if (result.shouldReroute) rerouted = true;
  }

  assert.strictEqual(
    rerouted,
    true,
    `shouldReroute must fire after ${OFF_ROUTE_CONSECUTIVE} readings beyond OFF_ROUTE_METERS + accuracy`,
  );
});

test('startup: mixed startup inaccuracy then settled GPS — reroute fires only when settled readings exceed threshold', () => {
  // Simulates the real pattern: first 2 ticks are cold-fix (accuracy=150 m capped
  // to 30, ~80 m from route → inside 90 m corridor), then GPS settles
  // (accuracy=10 m → 70 m corridor) but driver is still 80 m away — now truly off-route.
  const coords = seg(0.0, 0.0, 0.0, 0.02);
  const position = { latitude: 0.00072, longitude: 0.01 }; // ~80 m north

  const coldAccuracy = 150; // capped to 30 → 90 m corridor — 80 m is inside
  const settledAccuracy = 10; // 70 m corridor — 80 m is outside

  let count = 0;
  let rerouted = false;

  // Ticks 0–1: cold-fix, accuracy=150 m → isOffRoute=false, counter stays 0
  for (let tick = 0; tick < 2; tick++) {
    const dist = distanceToRoute(position, coords);
    const isOffRoute = dist > widened(coldAccuracy);
    const result = advanceOffRouteCounter(isOffRoute, count);
    count = result.newCount;
    if (result.shouldReroute) rerouted = true;
  }

  assert.strictEqual(rerouted, false, 'should not reroute during cold-fix window');
  assert.strictEqual(count, 0, 'counter should be 0 after cold-fix reads (isOffRoute was false each tick)');

  // Ticks 2–4: GPS settled, accuracy=10 m → 80 m exceeds threshold of 70 m
  for (let tick = 0; tick < OFF_ROUTE_CONSECUTIVE; tick++) {
    const dist = distanceToRoute(position, coords);
    const isOffRoute = dist > widened(settledAccuracy);
    const result = advanceOffRouteCounter(isOffRoute, count);
    count = result.newCount;
    if (result.shouldReroute) rerouted = true;
  }

  assert.strictEqual(
    rerouted,
    true,
    'shouldReroute must fire once GPS settles and driver is genuinely off-route',
  );
});

test('stopDrive prevents trip 2 from inheriting trip 1 off-route streak', () => {
  // Trip 1 ends after two noisy off-route fixes: one more inherited count would
  // immediately cross OFF_ROUTE_CONSECUTIVE at the start of trip 2.
  let count = 0;
  for (let tick = 0; tick < OFF_ROUTE_CONSECUTIVE - 1; tick++) {
    const result = advanceOffRouteCounter(true, count);
    assert.strictEqual(result.shouldReroute, false, `trip 1 tick ${tick} must not reroute yet`);
    count = result.newCount;
  }
  assert.strictEqual(count, OFF_ROUTE_CONSECUTIVE - 1, 'trip 1 should retain its unfinished streak');

  const withoutStopReset = advanceOffRouteCounter(true, count);
  assert.strictEqual(
    withoutStopReset.shouldReroute,
    true,
    'without a trip-stop reset, trip 2 would ghost-reroute on its first off-route tick',
  );

  // Bind the behavior scenario to the production lifecycle wiring. This must
  // fail if the reset is removed from stopDrive, even though other reroute paths
  // also reset the same ref elsewhere in map.tsx.
  const stopDriveStart = mapSource.indexOf('const stopDrive = useCallback(');
  const stopDriveEnd = mapSource.indexOf('\n  const stopDriveOnUnmountRef', stopDriveStart);
  assert.ok(stopDriveStart >= 0 && stopDriveEnd > stopDriveStart, 'stopDrive body must be present');
  const stopDriveBody = mapSource.slice(stopDriveStart, stopDriveEnd);
  assert.match(
    stopDriveBody,
    /offRouteCountRef\.current\s*=\s*0\s*;/,
    'stopDrive must zero offRouteCountRef so a later trip cannot inherit the streak',
  );

  // Apply the production stopDrive transition verified directly above.
  count = 0;

  const trip2FirstTick = advanceOffRouteCounter(true, count);
  assert.strictEqual(
    trip2FirstTick.shouldReroute,
    false,
    'the first off-route GPS tick of trip 2 must not reroute from trip 1 state',
  );
  assert.strictEqual(trip2FirstTick.newCount, 1, 'trip 2 must begin a fresh off-route streak');
});
