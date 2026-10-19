/**
 * Tests for the off-route reroute flow:
 *   - advanceOffRouteCounter state machine
 *   - distanceToRoute geometry
 *
 * These tests verify that:
 *   1. OFF_ROUTE_CONSECUTIVE+ consecutive off-route readings trigger a reroute
 *   2. Fewer readings do NOT trigger a reroute (GPS drift guard #9)
 *   3. An on-route reading resets the counter (no phantom accusations)
 *   4. distanceToRoute correctly classifies near/far positions vs OFF_ROUTE_METERS
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  advanceOffRouteCounter,
  advanceOnRouteCounter,
  OFF_ROUTE_CONSECUTIVE,
  OFF_ROUTE_METERS,
  ON_ROUTE_CONSECUTIVE,
} from '../lib/offRoute';
import { distanceToRoute } from '../lib/nav';

const mapSrc = readFileSync(join(__dirname, '../app/map.tsx'), 'utf8');

test('source: GPS accuracy widens the live off-route decision', () => {
  const accuracyStart = mapSrc.indexOf('const gpsAccuracyEarly =');
  const offRouteStart = mapSrc.indexOf('const offNow =', accuracyStart);

  assert.ok(accuracyStart !== -1, 'map.tsx must read GPS accuracy before evaluating off-route status');
  assert.ok(offRouteStart !== -1, 'map.tsx must derive the live off-route status');

  const decisionSource = mapSrc.slice(accuracyStart, offRouteStart + 1000);
  assert.match(
    decisionSource,
    /loc\.coords\.accuracy\s*\?\?\s*OFF_ROUTE_ACCURACY_CAP_METERS/,
    'off-route corridor must read location.coords.accuracy and treat an unknown fix as poor',
  );
  assert.match(
    decisionSource,
    /Math\.min\(\s*loc\.coords\.accuracy\s*\?\?\s*OFF_ROUTE_ACCURACY_CAP_METERS\s*,\s*OFF_ROUTE_ACCURACY_CAP_METERS\s*\)/,
    'GPS accuracy must be capped before it can widen the off-route corridor',
  );
  assert.match(
    decisionSource,
    /projection\.offRouteMeters\s*<=\s*OFF_ROUTE_METERS\s*\+\s*gpsAccuracyEarly/,
    'the accuracy-adjusted corridor must decide whether this GPS fix is on-route',
  );
  assert.match(
    decisionSource,
    /const offNow\s*=\s*!onRoute\s*&&\s*calloutFixOk/,
    'the reroute counter must use the accuracy-adjusted on-route result',
  );
});

// ─── advanceOffRouteCounter ───────────────────────────────────────────────────

test('on-route reading resets counter to 0 and does not reroute', () => {
  const { newCount, shouldReroute } = advanceOffRouteCounter(false, 2);
  assert.strictEqual(newCount, 0);
  assert.strictEqual(shouldReroute, false);
});

test('on-route reading from zero stays at 0', () => {
  const { newCount, shouldReroute } = advanceOffRouteCounter(false, 0);
  assert.strictEqual(newCount, 0);
  assert.strictEqual(shouldReroute, false);
});

test('single off-route reading increments counter, no reroute yet', () => {
  const { newCount, shouldReroute } = advanceOffRouteCounter(true, 0);
  assert.strictEqual(newCount, 1);
  assert.strictEqual(shouldReroute, false);
});

test('two consecutive off-route readings still below threshold, no reroute', () => {
  let count = 0;
  let reroutes = 0;
  for (let i = 0; i < OFF_ROUTE_CONSECUTIVE - 1; i++) {
    const r = advanceOffRouteCounter(true, count);
    count = r.newCount;
    if (r.shouldReroute) reroutes++;
  }
  assert.strictEqual(reroutes, 0, 'no reroute before threshold');
  assert.ok(count > 0, 'counter is building up');
});

test(`exactly ${OFF_ROUTE_CONSECUTIVE} consecutive readings trigger reroute`, () => {
  let count = 0;
  let reroutes = 0;
  for (let i = 0; i < OFF_ROUTE_CONSECUTIVE; i++) {
    const r = advanceOffRouteCounter(true, count);
    count = r.newCount;
    if (r.shouldReroute) reroutes++;
  }
  assert.strictEqual(reroutes, 1, 'exactly one reroute after hitting threshold');
  assert.strictEqual(count, 0, 'counter resets to 0 after trigger');
});

test('counter resets after trigger — next OFF_ROUTE_CONSECUTIVE readings fire again', () => {
  let count = 0;
  let reroutes = 0;
  // First cycle
  for (let i = 0; i < OFF_ROUTE_CONSECUTIVE; i++) {
    const r = advanceOffRouteCounter(true, count);
    count = r.newCount;
    if (r.shouldReroute) reroutes++;
  }
  // Second cycle (rerouteLock in the app prevents double-fire, but logic is correct)
  for (let i = 0; i < OFF_ROUTE_CONSECUTIVE; i++) {
    const r = advanceOffRouteCounter(true, count);
    count = r.newCount;
    if (r.shouldReroute) reroutes++;
  }
  assert.strictEqual(reroutes, 2, 'each full cycle triggers once');
});

test('on-route reading in the middle of a streak prevents reroute', () => {
  // Two off-route, then on-route, then two off-route again — never reaches threshold
  let count = 0;
  let reroutes = 0;

  const r1 = advanceOffRouteCounter(true, count);
  count = r1.newCount;
  if (r1.shouldReroute) reroutes++;

  const r2 = advanceOffRouteCounter(true, count);
  count = r2.newCount;
  if (r2.shouldReroute) reroutes++;

  // GPS jumps back on-route — resets
  const rReset = advanceOffRouteCounter(false, count);
  count = rReset.newCount;

  const r3 = advanceOffRouteCounter(true, count);
  count = r3.newCount;
  if (r3.shouldReroute) reroutes++;

  const r4 = advanceOffRouteCounter(true, count);
  count = r4.newCount;
  if (r4.shouldReroute) reroutes++;

  assert.strictEqual(reroutes, 0, 'streak was broken — no reroute fired');
  assert.strictEqual(count, 2, 'counter restarted from 0 after on-route reset');
});

// ─── distanceToRoute geometry ─────────────────────────────────────────────────

test('point exactly on a route vertex has distance 0', () => {
  const coords = [
    { latitude: 40.0, longitude: -74.0 },
    { latitude: 40.0, longitude: -73.9 },
  ];
  const dist = distanceToRoute({ latitude: 40.0, longitude: -74.0 }, coords);
  assert.strictEqual(dist, 0);
});

test('point ~200m off the route is detected as beyond OFF_ROUTE_METERS', () => {
  // Route runs east-west at lat 0
  const coords = [
    { latitude: 0, longitude: 0 },
    { latitude: 0, longitude: 0.01 },
    { latitude: 0, longitude: 0.02 },
  ];
  // Move ~220m north (≈0.002°)
  const offPoint = { latitude: 0.002, longitude: 0.01 };
  const dist = distanceToRoute(offPoint, coords);
  assert.ok(
    dist > OFF_ROUTE_METERS,
    `expected > ${OFF_ROUTE_METERS}m but got ${dist.toFixed(1)}m`,
  );
});

test('point ~20m off the route stays within OFF_ROUTE_METERS', () => {
  const coords = [
    { latitude: 0, longitude: 0 },
    { latitude: 0, longitude: 0.01 },
    { latitude: 0, longitude: 0.02 },
  ];
  // ~22m north (≈0.0002°)
  const nearPoint = { latitude: 0.0002, longitude: 0.01 };
  const dist = distanceToRoute(nearPoint, coords);
  assert.ok(
    dist < OFF_ROUTE_METERS,
    `expected < ${OFF_ROUTE_METERS}m but got ${dist.toFixed(1)}m`,
  );
});

test('OFF_ROUTE_METERS constant is 60 — a wrong turn onto a parallel street must be caught (#late-reroute)', () => {
  assert.strictEqual(OFF_ROUTE_METERS, 60);
});

test('OFF_ROUTE_CONSECUTIVE constant is 3', () => {
  assert.strictEqual(OFF_ROUTE_CONSECUTIVE, 3);
});

// ─── advanceOnRouteCounter ────────────────────────────────────────────────────

test('off-route reading resets on-route counter to 0 and does not release', () => {
  const { newCount, shouldRelease } = advanceOnRouteCounter(false, 1);
  assert.strictEqual(newCount, 0);
  assert.strictEqual(shouldRelease, false);
});

test('off-route reading from zero stays at 0', () => {
  const { newCount, shouldRelease } = advanceOnRouteCounter(false, 0);
  assert.strictEqual(newCount, 0);
  assert.strictEqual(shouldRelease, false);
});

test('single on-route reading increments counter but does not release yet', () => {
  const { newCount, shouldRelease } = advanceOnRouteCounter(true, 0);
  assert.strictEqual(newCount, 1);
  assert.strictEqual(shouldRelease, false);
});

test(`exactly ${ON_ROUTE_CONSECUTIVE} consecutive on-route readings trigger release`, () => {
  let count = 0;
  let releases = 0;
  for (let i = 0; i < ON_ROUTE_CONSECUTIVE; i++) {
    const r = advanceOnRouteCounter(true, count);
    count = r.newCount;
    if (r.shouldRelease) releases++;
  }
  assert.strictEqual(releases, 1, 'exactly one release after hitting threshold');
  assert.strictEqual(count, 0, 'counter resets to 0 after release');
});

test('off-route reading in the middle of an on-route streak prevents release', () => {
  // One on-route tick, then off-route, then one more — never reaches ON_ROUTE_CONSECUTIVE
  let count = 0;
  let releases = 0;

  const r1 = advanceOnRouteCounter(true, count);
  count = r1.newCount;
  if (r1.shouldRelease) releases++;

  // GPS drifts off-route — resets
  const rOff = advanceOnRouteCounter(false, count);
  count = rOff.newCount;

  const r2 = advanceOnRouteCounter(true, count);
  count = r2.newCount;
  if (r2.shouldRelease) releases++;

  assert.strictEqual(releases, 0, 'streak was broken — lock should not release');
  assert.strictEqual(count, 1, 'counter restarted from 0 after off-route reset');
});

test('alternating on/off-route readings hold the reroute lock until two final consecutive on-route ticks', () => {
  // On, off, on, on: the off-route tick must discard the first on-route reading.
  let count = 0;

  const firstOn = advanceOnRouteCounter(true, count);
  count = firstOn.newCount;
  assert.strictEqual(firstOn.shouldRelease, false, 'first on-route tick must not release');

  const offRoute = advanceOnRouteCounter(false, count);
  count = offRoute.newCount;
  assert.strictEqual(offRoute.shouldRelease, false, 'off-route tick must keep the lock held');
  assert.strictEqual(count, 0, 'off-route tick must reset the pending on-route streak');

  const secondOn = advanceOnRouteCounter(true, count);
  count = secondOn.newCount;
  assert.strictEqual(secondOn.shouldRelease, false, 'first tick of the restarted streak must not release');

  const thirdOn = advanceOnRouteCounter(true, count);
  assert.strictEqual(thirdOn.shouldRelease, true, 'second consecutive final on-route tick releases the lock');
  assert.strictEqual(thirdOn.newCount, 0, 'counter resets after release');
});

test('counter resets after release — subsequent readings start fresh', () => {
  let count = 0;
  let releases = 0;
  // First cycle to release
  for (let i = 0; i < ON_ROUTE_CONSECUTIVE; i++) {
    const r = advanceOnRouteCounter(true, count);
    count = r.newCount;
    if (r.shouldRelease) releases++;
  }
  // Second cycle — in the app the lock would be off so this path is unreachable,
  // but the state machine itself must allow re-entry correctly.
  for (let i = 0; i < ON_ROUTE_CONSECUTIVE; i++) {
    const r = advanceOnRouteCounter(true, count);
    count = r.newCount;
    if (r.shouldRelease) releases++;
  }
  assert.strictEqual(releases, 2, 'each full cycle releases once');
});

test('trip teardown clears a mid-debounce on-route count before the next trip', () => {
  const declaration = 'const onRouteCountRef = useRef<number>(0);';
  const stopDriveStart = mapSrc.indexOf('const stopDrive = useCallback');
  const teardownStart = mapSrc.indexOf('setNextStepIdx(0);', stopDriveStart);
  const teardownEnd = mapSrc.indexOf('offRouteCountRef.current = 0;', teardownStart);

  assert.ok(mapSrc.includes(declaration), 'map.tsx must declare onRouteCountRef at 0');
  assert.ok(stopDriveStart !== -1, 'map.tsx must define stopDrive teardown');
  assert.ok(teardownStart !== -1, 'stopDrive must contain its teardown block');
  assert.ok(teardownEnd !== -1, 'stopDrive teardown must reset offRouteCountRef');
  assert.ok(
    mapSrc.slice(teardownStart, teardownEnd).includes('onRouteCountRef.current = 0;'),
    'stopDrive teardown must reset onRouteCountRef alongside the reroute state',
  );

  // Trip 1 ends after one of the two readings needed to release the reroute lock.
  let onRouteCount = advanceOnRouteCounter(true, 0).newCount;
  assert.strictEqual(onRouteCount, 1, 'trip 1 must end mid-debounce');

  // Mirror the verified stopDrive teardown before Trip 2 starts.
  onRouteCount = 0;
  assert.strictEqual(onRouteCount, 0, 'trip 2 must start with no leftover on-route reading');

  const trip2FirstReading = advanceOnRouteCounter(true, onRouteCount);
  assert.strictEqual(trip2FirstReading.shouldRelease, false, 'one Trip 2 reading must not ghost-release the lock');
  assert.strictEqual(trip2FirstReading.newCount, 1, 'Trip 2 debounce must begin from zero');
});

test('ON_ROUTE_CONSECUTIVE constant is 2', () => {
  assert.strictEqual(ON_ROUTE_CONSECUTIVE, 2);
});
