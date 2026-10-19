/**
 * Tests for the animated route direction chevrons (#1123).
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildCumulativeDistances,
  chevronConfigFor,
  computeChevronPositions,
  isLowEndDevice,
  type LatLng,
} from '../lib/routeChevrons';

/** Straight route heading due east along a parallel: ~point every ~88m. */
function eastRoute(n: number): LatLng[] {
  const out: LatLng[] = [];
  for (let i = 0; i < n; i++) out.push({ latitude: 40, longitude: -74 + i * 0.001 });
  return out;
}

test('chevronConfigFor scales down and disables', () => {
  assert.equal(chevronConfigFor(0).enabled, false);
  assert.equal(chevronConfigFor(1).enabled, false);
  const small = chevronConfigFor(200);
  assert.equal(small.enabled, true);
  assert.equal(small.count, 6);
  const big = chevronConfigFor(3000);
  assert.equal(big.enabled, true);
  assert.ok(big.count < small.count, 'fewer chevrons on long routes');
  assert.ok(big.tickMs > small.tickMs, 'slower tick on long routes');
  assert.equal(chevronConfigFor(10000).enabled, false, 'huge routes disable the effect');
  assert.equal(chevronConfigFor(200, true).enabled, false, 'low-end flag force-disables');
});

test('cumulative distances are monotonic and start at 0', () => {
  const coords = eastRoute(50);
  const cum = buildCumulativeDistances(coords);
  assert.equal(cum[0], 0);
  for (let i = 1; i < cum.length; i++) assert.ok(cum[i] > cum[i - 1]);
  // 49 segments of ~85m at lat 40 → total roughly 4.2km
  assert.ok(cum[49] > 3500 && cum[49] < 5000, `total ${cum[49]}`);
});

test('chevrons sit ahead of the car and advance with phase', () => {
  const coords = eastRoute(100);
  const cum = buildCumulativeDistances(coords);
  const cfg = chevronConfigFor(coords.length);
  const startIdx = 10;
  const p0 = computeChevronPositions(coords, cum, startIdx, 0, cfg);
  assert.equal(p0.length, cfg.count);
  const carLon = coords[startIdx].longitude;
  for (const p of p0) {
    assert.ok(p.longitude > carLon, 'chevron ahead of the car (east)');
    assert.ok(Math.abs(p.bearing - 90) < 2, `east bearing, got ${p.bearing}`);
  }
  const p1 = computeChevronPositions(coords, cum, startIdx, 0.5, cfg);
  for (let k = 0; k < p0.length; k++) {
    assert.ok(p1[k].longitude > p0[k].longitude, `slot ${k} slides forward with phase`);
  }
});

test('chevrons past the destination are dropped, not clamped', () => {
  const coords = eastRoute(8); // ~600m total — shorter than 6 slots × 120m
  const cum = buildCumulativeDistances(coords);
  const cfg = chevronConfigFor(200); // enabled config
  const pts = computeChevronPositions(coords, cum, 0, 0, cfg);
  assert.ok(pts.length > 0 && pts.length < cfg.count);
  const total = cum[cum.length - 1];
  for (const p of pts) {
    assert.ok(p.longitude <= coords[coords.length - 1].longitude);
  }
  // near the end of the route, nothing renders
  const none = computeChevronPositions(coords, cum, coords.length - 1, 0, cfg);
  assert.equal(none.length, 0);
  void total;
});

test('isLowEndDevice flags low RAM or old year class, treats unknown as capable', () => {
  const GB = 1024 * 1024 * 1024;
  assert.equal(isLowEndDevice({ totalMemory: 2 * GB, deviceYearClass: 2020 }), true);
  assert.equal(isLowEndDevice({ totalMemory: 6 * GB, deviceYearClass: 2014 }), true);
  assert.equal(isLowEndDevice({ totalMemory: 6 * GB, deviceYearClass: 2020 }), false);
  assert.equal(isLowEndDevice({ totalMemory: null, deviceYearClass: null }), false);
  assert.equal(isLowEndDevice({}), false);
});

test('low-end signal is wired into the map: config gets the device flag, timer and markers gate on enabled', () => {
  // Integration-level guard: map.tsx must (a) derive the low-end flag from
  // real expo-device capabilities, (b) pass it into chevronConfigFor, and
  // (c) gate both the phase interval and the position computation on
  // chevronConfig.enabled — so a low-end device runs NO timer and renders
  // NO chevron markers.
  const src = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');
  assert.match(src, /isLowEndDevice\(\{\s*totalMemory:\s*Device\.totalMemory,\s*deviceYearClass:\s*Device\.deviceYearClass,?\s*\}\)/);
  assert.match(src, /chevronConfigFor\([^)]*lowEndDevice\)/, 'device flag passed to chevronConfigFor');
  assert.match(
    src,
    /if \(driveMode === 'none' \|\| !chevronConfig\.enabled\) return;/,
    'phase interval never starts when chevrons are disabled',
  );
  assert.match(
    src,
    /!chevronConfig\.enabled\) return \[\];/,
    'chevron positions empty when disabled',
  );
});

test('a low-end device config produces no chevrons end-to-end', () => {
  const GB = 1024 * 1024 * 1024;
  const coords = eastRoute(100);
  const cum = buildCumulativeDistances(coords);
  const cfg = chevronConfigFor(coords.length, isLowEndDevice({ totalMemory: 2 * GB }));
  assert.equal(cfg.enabled, false);
  assert.equal(cfg.tickMs, 0, 'no animation tick budget on low-end');
  assert.deepEqual(computeChevronPositions(coords, cum, 10, 0.5, cfg), []);
});

test('disabled config yields no chevrons', () => {
  const coords = eastRoute(20);
  const cum = buildCumulativeDistances(coords);
  assert.deepEqual(
    computeChevronPositions(coords, cum, 0, 0, chevronConfigFor(20, true)),
    [],
  );
});
