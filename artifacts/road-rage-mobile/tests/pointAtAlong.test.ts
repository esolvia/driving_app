/**
 * pointAtAlong (#bulletproofing) — GPS-loss coasting interpolation along the
 * route polyline. Clamps to ends, interpolates between vertices, and refuses
 * mismatched inputs.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRouteProgress, pointAtAlong } from '../lib/routeProgress';

// Straight north-running line, ~1112 m per 0.01° lat.
const coords = [
  { latitude: 40.0, longitude: -74 },
  { latitude: 40.01, longitude: -74 },
  { latitude: 40.02, longitude: -74 },
];
const progress = buildRouteProgress(coords, []);

test('along=0 returns the first vertex', () => {
  const p = pointAtAlong(coords, progress.cum, 0);
  assert.ok(p);
  assert.equal(p!.latitude, 40.0);
});

test('negative along clamps to the start', () => {
  const p = pointAtAlong(coords, progress.cum, -500);
  assert.ok(p);
  assert.equal(p!.latitude, 40.0);
});

test('along beyond total clamps to the last vertex', () => {
  const p = pointAtAlong(coords, progress.cum, progress.totalMeters + 9999);
  assert.ok(p);
  assert.ok(Math.abs(p!.latitude - 40.02) < 1e-9);
});

test('midpoint of first segment interpolates between vertices', () => {
  const segLen = progress.cum[1]!;
  const p = pointAtAlong(coords, progress.cum, segLen / 2);
  assert.ok(p);
  assert.ok(p!.latitude > 40.0 && p!.latitude < 40.01, `got ${p!.latitude}`);
  assert.ok(Math.abs(p!.latitude - 40.005) < 0.001);
  assert.equal(p!.longitude, -74);
});

test('exactly at a vertex boundary lands on that vertex', () => {
  const p = pointAtAlong(coords, progress.cum, progress.cum[1]!);
  assert.ok(p);
  assert.ok(Math.abs(p!.latitude - 40.01) < 1e-6);
});

test('empty coords returns null', () => {
  assert.equal(pointAtAlong([], [], 100), null);
});

test('single-point route returns that point', () => {
  const one = [{ latitude: 1, longitude: 2 }];
  const p = pointAtAlong(one, [0], 500);
  assert.deepEqual(p, one[0]);
});

test('mismatched cum length returns null instead of garbage', () => {
  assert.equal(pointAtAlong(coords, [0, 100], 50), null);
});

test('monotonic coasting: increasing along never moves the point backwards', () => {
  let prevLat = -Infinity;
  for (let a = 0; a <= progress.totalMeters; a += progress.totalMeters / 20) {
    const p = pointAtAlong(coords, progress.cum, a)!;
    assert.ok(p.latitude >= prevLat - 1e-12, `lat regressed at along=${a}`);
    prevLat = p.latitude;
  }
});
