// ---------------------------------------------------------------------------
// Along-route progress (#along-route) — lib/routeProgress.ts.
//
// Field failure this guards against: navigation measured every distance as a
// straight line, so on a bent city approach a turn 400 m down the road looked
// like ~120 m through a building — mistiming callouts, the HUD countdown, and
// the remaining-miles figure. Along-route math must measure what the road
// actually does.
// ---------------------------------------------------------------------------
import { describe, test } from 'node:test';
import assert from 'node:assert';
import { buildRouteProgress, projectAlongRoute, alongDistanceToStep } from '../lib/routeProgress';
import { haversineMeters } from '../lib/nav';

// An L-shaped route in Manhattan-ish coordinates: go north ~1km, then east ~1km.
// 1 deg lat ≈ 111,320 m; at lat 40.7, 1 deg lon ≈ 84,400 m.
const A = { latitude: 40.7000, longitude: -74.0000 }; // start
const B = { latitude: 40.7090, longitude: -74.0000 }; // corner (~1001 m north)
const C = { latitude: 40.7090, longitude: -73.9881 }; // end (~1004 m east)
const COORDS = [A, B, C];
const STEPS = [
  { lat: A.latitude, lon: A.longitude }, // depart
  { lat: B.latitude, lon: B.longitude }, // turn right at the corner
  { lat: C.latitude, lon: C.longitude }, // arrive
];

describe('routeProgress (#along-route)', () => {
  const progress = buildRouteProgress(COORDS, STEPS);

  test('cumulative distances and step mapping are along the polyline', () => {
    assert.equal(progress.cum[0], 0);
    // leg lengths ≈ 1000 m each; total ≈ 2000 m
    assert.ok(Math.abs(progress.cum[1]! - 1000) < 30, `corner cum ${progress.cum[1]}`);
    assert.ok(Math.abs(progress.totalMeters - 2000) < 60, `total ${progress.totalMeters}`);
    assert.equal(progress.stepCum[0], 0);
    assert.ok(Math.abs(progress.stepCum[1]! - progress.cum[1]!) < 1);
    assert.ok(Math.abs(progress.stepCum[2]! - progress.totalMeters) < 1);
  });

  test('L-shape: along-route distance to the END step is ~2x the crow-flies diagonal', () => {
    // Driver at the start: straight line to C cuts the corner (~1400 m);
    // the road distance is ~2000 m. This is exactly the class of error that
    // made city callouts fire late.
    const proj = projectAlongRoute(A, COORDS, progress.cum);
    const along = alongDistanceToStep(proj, progress, 2);
    const straight = haversineMeters(A, C);
    assert.ok(straight < 1500, `diagonal ${straight}`);
    assert.ok(along > 1900, `along ${along}`);
  });

  test('projection mid-leg reads the partial segment distance', () => {
    // Halfway up the first leg.
    const mid = { latitude: 40.7045, longitude: -74.0000 };
    const proj = projectAlongRoute(mid, COORDS, progress.cum);
    assert.ok(Math.abs(proj.alongMeters - 500) < 25, `along ${proj.alongMeters}`);
    assert.ok(proj.offRouteMeters < 2, `off ${proj.offRouteMeters}`);
    // Distance to the corner step is the remaining ~500 m of leg 1.
    const toCorner = alongDistanceToStep(proj, progress, 1);
    assert.ok(Math.abs(toCorner - 500) < 30, `toCorner ${toCorner}`);
  });

  test('a passed maneuver reads NEGATIVE along-route distance', () => {
    // Driver 200 m into the second (eastbound) leg — the corner is behind.
    const past = { latitude: 40.7090, longitude: -73.9976 };
    const proj = projectAlongRoute(past, COORDS, progress.cum);
    const toCorner = alongDistanceToStep(proj, progress, 1);
    assert.ok(toCorner < -100, `expected well negative, got ${toCorner}`);
  });

  test('off-route fix reports honest offRouteMeters', () => {
    // ~300 m west of the first leg.
    const off = { latitude: 40.7045, longitude: -74.0036 };
    const proj = projectAlongRoute(off, COORDS, progress.cum);
    assert.ok(proj.offRouteMeters > 250 && proj.offRouteMeters < 400, `off ${proj.offRouteMeters}`);
  });

  test('degenerate inputs do not crash', () => {
    assert.equal(projectAlongRoute(A, [], []).offRouteMeters, Infinity);
    const single = projectAlongRoute(A, [B], [0]);
    assert.ok(single.offRouteMeters > 900);
    const empty = buildRouteProgress([], []);
    assert.equal(empty.totalMeters, 0);
  });
});

// ── Self-overlapping (out-and-back) geometry (#along-route continuity) ───────
// North 1km on the same street, then back south to the start area. Both
// passes share the corridor; the wrong pass looks equally close.
describe('routeProgress on folded routes (#along-route)', () => {
  const OUT = { latitude: 40.7090, longitude: -74.0000 };
  const FOLD = [A, OUT, { latitude: 40.7002, longitude: -74.0001 }];
  const FOLD_STEPS = [
    { lat: A.latitude, lon: A.longitude },      // depart
    { lat: OUT.latitude, lon: OUT.longitude },  // U-turn at the top
    { lat: 40.7002, lon: -74.0001 },            // arrive back near start
  ];
  const progress = buildRouteProgress(FOLD, FOLD_STEPS);

  test('ordered step mapping binds the arrival to the SECOND pass, not the start', () => {
    // Arrival point is ~25m from the start vertex — global nearest would give
    // stepCum ≈ 0 and mark the whole trip "passed" at departure.
    assert.ok(progress.stepCum[2]! > 1500, `arrival cum ${progress.stepCum[2]}`);
    assert.ok(progress.stepCum[1]! > 900, `U-turn cum ${progress.stepCum[1]}`);
  });

  test('continuity hint keeps a noisy fix on the outbound pass', () => {
    // Driver 300m into the outbound leg; fix drifts 10m toward the inbound
    // lane. Without prevAlong the projection may snap to the return pass
    // (~1700m along) — teleporting progress and retiring future callouts.
    const fix = { latitude: 40.7027, longitude: -74.00005 };
    const withHint = projectAlongRoute(fix, FOLD, progress.cum, 300);
    assert.ok(withHint.alongMeters < 700, `expected outbound pass, got ${withHint.alongMeters}`);
    // And a fix late in the trip stays on the return pass.
    const late = projectAlongRoute(fix, FOLD, progress.cum, 1600);
    assert.ok(late.alongMeters > 1200, `expected return pass, got ${late.alongMeters}`);
  });

  test('without a hint the projection still returns a sane on-route result', () => {
    const fix = { latitude: 40.7027, longitude: -74.00005 };
    const p = projectAlongRoute(fix, FOLD, progress.cum);
    assert.ok(p.offRouteMeters < 15, `off ${p.offRouteMeters}`);
  });

  test('continuity never overrides a genuinely off-route fix', () => {
    // 300m west of everything: continuity candidate is no closer than the
    // global one; offRouteMeters must stay honest for the reroute counter.
    const off = { latitude: 40.7045, longitude: -74.0036 };
    const p = projectAlongRoute(off, FOLD, progress.cum, 300);
    assert.ok(p.offRouteMeters > 250, `off ${p.offRouteMeters}`);
  });
});
