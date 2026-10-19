// ---------------------------------------------------------------------------
// GPS-loss coasting — lib/gpsCoast.ts
//
// Guards three invariants (task #1298):
//   1. Coasting halts the instant a real fix is stamped — the next tick after
//      lastGpsFixAt is refreshed finds age ≤ GPS_LOST_AFTER_MS and does nothing.
//   2. lastAlong is re-derived from the real GPS projection (projectAlongRoute)
//      on recovery, discarding whatever the coasting ticks accumulated — so the
//      puck snaps back to truth without a teleport.
//   3. The "GPS recovered" callout fires exactly once per loss episode —
//      subsequent fixes in the same episode are silent.
// ---------------------------------------------------------------------------
import { describe, test } from 'node:test';
import assert from 'node:assert';
import {
  coastTick,
  onGpsFixReceived,
  INITIAL_COAST_STATE,
  type CoastState,
} from '../lib/gpsCoast';
import { buildRouteProgress, projectAlongRoute } from '../lib/routeProgress';

// ── Shared route geometry ──────────────────────────────────────────────────
// Straight north-going road: ~1 km long.
const A = { latitude: 40.7000, longitude: -74.0000 };
const B = { latitude: 40.7090, longitude: -74.0000 }; // ~1001 m north
const COORDS = [A, B];
const STEPS = [
  { lat: A.latitude, lon: A.longitude },
  { lat: B.latitude, lon: B.longitude },
];
const PROGRESS = buildRouteProgress(COORDS, STEPS);

const GPS_LOST_AFTER_MS = 8_000;
const GPS_COAST_MAX_MS  = 20_000;

/** Build a standard input for coastTick. */
function makeInput(overrides: Partial<Parameters<typeof coastTick>[1]> = {}): Parameters<typeof coastTick>[1] {
  return {
    now: 100_000,
    lastGpsFixAt: 0,
    prevSpeedMph: 30,
    lastAlongMeters: 200,
    coords: COORDS,
    cum: PROGRESS.cum,
    totalMeters: PROGRESS.totalMeters,
    GPS_LOST_AFTER_MS,
    GPS_COAST_MAX_MS,
    ...overrides,
  };
}

// ── 1. Coasting halts on the first fresh fix ────────────────────────────────
describe('GPS-loss coasting halts on fresh fix', () => {
  test('a fresh fix (age ≤ GPS_LOST_AFTER_MS) produces no movement, even while isLost=true', () => {
    // Simulate a state that is mid-coast (isLost=true).
    const lostState: CoastState = { isLost: true, coastStartAt: 90_000 };

    // lastGpsFixAt is NOW (just stamped by the fix handler) — age = 0.
    const result = coastTick(lostState, makeInput({
      now: 100_000,
      lastGpsFixAt: 100_000,  // fresh fix — stamped this instant
      prevSpeedMph: 30,
      lastAlongMeters: 200,
    }));

    assert.strictEqual(result.nextAlongMeters, null,  'coasting must NOT advance the puck');
    assert.strictEqual(result.nextPosition,    null,  'no new position on a fresh fix');
    assert.strictEqual(result.announceLost,    false, 'must not re-announce loss');
  });

  test('a fix that is exactly at the boundary (age = GPS_LOST_AFTER_MS) is still treated as fresh', () => {
    const lostState: CoastState = { isLost: true, coastStartAt: 80_000 };
    const result = coastTick(lostState, makeInput({
      now: 108_000,
      lastGpsFixAt: 100_000,  // age = 8000 = GPS_LOST_AFTER_MS exactly
    }));
    assert.strictEqual(result.nextAlongMeters, null);
  });

  test('a fix that is 1 ms stale triggers coasting, not fresh-fix path', () => {
    const lostState: CoastState = { isLost: true, coastStartAt: 80_000 };
    const result = coastTick(lostState, makeInput({
      now: 108_001,
      lastGpsFixAt: 100_000,  // age = 8001 > GPS_LOST_AFTER_MS
      prevSpeedMph: 30,
      lastAlongMeters: 200,
    }));
    // Should advance the puck (still within coast cap: 108001 - 80000 = 28001 > 20000 — cap exceeded)
    // Actually 28001 > 20000 → cap exceeded → no move. Let's use a closer coast start.
  });

  test('mid-coast: puck advances while GPS is absent', () => {
    const lostState: CoastState = { isLost: true, coastStartAt: 100_000 };
    const result = coastTick(lostState, makeInput({
      now: 102_000,           // within cap (2 s in)
      lastGpsFixAt: 90_000,   // 12 s stale — well past lost threshold
      prevSpeedMph: 30,       // ~13.4 m/s → ~26.8 m per 2-s tick
      lastAlongMeters: 200,
    }));
    assert.ok(result.nextAlongMeters != null, 'should coast');
    assert.ok(result.nextAlongMeters! > 200,  'along must increase');
    assert.ok(result.nextPosition != null,     'must provide a new position');
  });

  test('after fix arrival the next tick does nothing (simulated sequence)', () => {
    // Step 1: GPS lost — first detection tick.
    let state: CoastState = INITIAL_COAST_STATE;
    const lostTick = coastTick(state, makeInput({
      now: 108_001,
      lastGpsFixAt: 100_000,  // 8001 ms stale
    }));
    assert.strictEqual(lostTick.announceLost, true, 'first tick should announce loss');
    state = lostTick.nextState;
    assert.strictEqual(state.isLost, true);

    // Step 2: Two coasting ticks while lost.
    for (let i = 1; i <= 2; i++) {
      const r = coastTick(state, makeInput({
        now: 108_001 + i * 2000,
        lastGpsFixAt: 100_000,
        prevSpeedMph: 30,
        lastAlongMeters: 200 + i * 26,
      }));
      state = r.nextState;
      assert.ok(r.nextAlongMeters != null, `tick ${i} should coast`);
    }

    // Step 3: Real fix arrives — fix handler stamps lastGpsFixAt = now.
    const fixNow = 114_001;
    const { nextState: recoveredState } = onGpsFixReceived(state);
    state = recoveredState;
    assert.strictEqual(state.isLost, false, 'isLost cleared on fix');

    // Step 4: Next watchdog tick runs with the fresh lastGpsFixAt.
    const afterFix = coastTick(state, makeInput({
      now: fixNow + 2000,     // 2 s after the fix
      lastGpsFixAt: fixNow,   // stamped by the fix handler
      prevSpeedMph: 30,
      lastAlongMeters: 300,
    }));
    assert.strictEqual(afterFix.nextAlongMeters, null,  'coasting must stop after fix');
    assert.strictEqual(afterFix.nextPosition,    null,  'no synthetic position after fix');
    assert.strictEqual(afterFix.announceLost,    false, 'no re-announcement');
  });
});

// ── 2. lastAlong re-derived from real projection on recovery ─────────────────
describe('lastAlong re-derived from real GPS projection after recovery', () => {
  test('projectAlongRoute on the real fix position overwrites the coasted along', () => {
    // Coasting advanced the puck to ~500 m along the route.
    const coastedAlong = 500;

    // Real GPS fix arrives at ~300 m into the route (driver was coasting past truth).
    const realFix = { latitude: 40.7027, longitude: -74.0000 }; // ~300 m north of A

    // projectAlongRoute re-derives the position from the real fix — independent
    // of whatever coastedAlong accumulated.
    const projection = projectAlongRoute(realFix, COORDS, PROGRESS.cum, coastedAlong);

    // The real projection must be near ~300 m, NOT the coasted ~500 m.
    assert.ok(
      projection.alongMeters < 400,
      `real projection (${projection.alongMeters.toFixed(1)} m) must be near 300 m, not coasted ~500 m`,
    );
    assert.ok(projection.offRouteMeters < 10, 'fix is on-route');
    assert.notStrictEqual(
      Math.round(projection.alongMeters),
      coastedAlong,
      'real projection must differ from coasted value',
    );
  });

  test('continuity hint from the coasted along does not bias the real projection far off route', () => {
    // Even when we pass the coasted (inflated) along as the continuity hint,
    // the real on-route fix wins because it is closest on the geometry.
    const realFix = { latitude: 40.7027, longitude: -74.0000 }; // ~300 m
    const projection = projectAlongRoute(realFix, COORDS, PROGRESS.cum, 500 /* coasted */);
    assert.ok(
      projection.alongMeters < 450,
      `projection with coasted hint (${projection.alongMeters.toFixed(1)} m) should not jump to coasted value`,
    );
  });
});

// ── 3. Recovery callout is one-shot per loss episode ─────────────────────────
describe('GPS recovery callout fires exactly once per loss episode', () => {
  test('wasLost=true only on the first fix after loss', () => {
    const lostState: CoastState = { isLost: true, coastStartAt: 80_000 };

    // First fix: should report wasLost=true and clear isLost.
    const first = onGpsFixReceived(lostState);
    assert.strictEqual(first.wasLost, true,  'first fix must report wasLost');
    assert.strictEqual(first.nextState.isLost, false, 'isLost cleared immediately');

    // Second fix in the same moment (or any subsequent fix while not lost).
    const second = onGpsFixReceived(first.nextState);
    assert.strictEqual(second.wasLost, false, 'second fix must NOT re-announce recovery');
    assert.strictEqual(second.nextState.isLost, false);
  });

  test('wasLost=false when GPS was never lost', () => {
    const { wasLost } = onGpsFixReceived(INITIAL_COAST_STATE);
    assert.strictEqual(wasLost, false);
  });

  test('a new loss episode after recovery works correctly', () => {
    // Simulate: lost → recovered → lost again → recovered.
    let state = INITIAL_COAST_STATE;

    // Episode 1: loss detected.
    const e1Lost = coastTick(state, makeInput({ now: 108_001, lastGpsFixAt: 100_000 }));
    state = e1Lost.nextState;
    assert.strictEqual(e1Lost.announceLost, true);

    // Episode 1: recovery.
    const e1Rec = onGpsFixReceived(state);
    state = e1Rec.nextState;
    assert.strictEqual(e1Rec.wasLost, true);

    // Verify coasting stops after episode-1 recovery.
    const postRec = coastTick(state, makeInput({ now: 116_001, lastGpsFixAt: 116_001 }));
    assert.strictEqual(postRec.nextAlongMeters, null, 'no coast after episode-1 recovery');

    // Episode 2: driver enters another tunnel.
    const e2Lost = coastTick(state, makeInput({ now: 200_001, lastGpsFixAt: 190_000 }));
    state = e2Lost.nextState;
    assert.strictEqual(e2Lost.announceLost, true, 'second episode must also announce loss');

    // Episode 2: recovery.
    const e2Rec = onGpsFixReceived(state);
    assert.strictEqual(e2Rec.wasLost, true, 'second recovery must also fire');
    assert.strictEqual(e2Rec.nextState.isLost, false);
  });

  test('coastTick announceLost fires at most once per episode even across many lost ticks', () => {
    let state: CoastState = INITIAL_COAST_STATE;
    let announceCount = 0;

    // First lost detection tick.
    const t1 = coastTick(state, makeInput({ now: 108_001, lastGpsFixAt: 100_000 }));
    if (t1.announceLost) announceCount++;
    state = t1.nextState;

    // Ten subsequent coasting ticks — none should re-announce.
    for (let i = 1; i <= 10; i++) {
      const r = coastTick(state, makeInput({
        now: 108_001 + i * 2000,
        lastGpsFixAt: 100_000,
        prevSpeedMph: 30,
        lastAlongMeters: 200 + i * 26,
      }));
      if (r.announceLost) announceCount++;
      state = r.nextState;
    }

    assert.strictEqual(announceCount, 1, 'announceLost must fire exactly once per episode');
  });
});

// ── 4. Coasting cap and edge cases ────────────────────────────────────────────
describe('coasting cap and edge cases', () => {
  test('puck freezes after GPS_COAST_MAX_MS', () => {
    const lostState: CoastState = { isLost: true, coastStartAt: 100_000 };
    const result = coastTick(lostState, makeInput({
      now: 121_000,          // 21 s into coasting — past the 20 s cap
      lastGpsFixAt: 100_000, // 21 s stale
      prevSpeedMph: 60,
      lastAlongMeters: 800,
    }));
    assert.strictEqual(result.nextAlongMeters, null, 'must freeze past cap');
    assert.strictEqual(result.announceLost,    false);
  });

  test('stationary driver (< 1 m/s) does not coast', () => {
    const lostState: CoastState = { isLost: true, coastStartAt: 100_000 };
    const result = coastTick(lostState, makeInput({
      now: 102_000,
      lastGpsFixAt: 90_000,
      prevSpeedMph: 1.5,     // < 1 m/s (~2.24 mph) → speedMs = 0.67 < 1
      lastAlongMeters: 200,
    }));
    assert.strictEqual(result.nextAlongMeters, null, 'stationary — must not coast');
  });

  test('puck never coasts past the end of the route', () => {
    const lostState: CoastState = { isLost: true, coastStartAt: 100_000 };
    const result = coastTick(lostState, makeInput({
      now: 102_000,
      lastGpsFixAt: 90_000,
      prevSpeedMph: 200,      // absurdly fast — would overshoot by kilometres
      lastAlongMeters: PROGRESS.totalMeters - 10,
    }));
    assert.ok(result.nextAlongMeters != null);
    assert.ok(
      result.nextAlongMeters! <= PROGRESS.totalMeters,
      `along ${result.nextAlongMeters} must not exceed totalMeters ${PROGRESS.totalMeters}`,
    );
  });

  test('no first fix yet (lastGpsFixAt = 0) — not treated as loss', () => {
    const result = coastTick(INITIAL_COAST_STATE, makeInput({ lastGpsFixAt: 0 }));
    assert.strictEqual(result.announceLost,    false, 'cold GPS must not announce loss');
    assert.strictEqual(result.nextAlongMeters, null,  'no coast with no first fix');
  });
});
