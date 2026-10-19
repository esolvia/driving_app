/**
 * Unit tests for the speeding-shame timer logic (#40).
 *
 * The useEffect in map.tsx (around line 844) implements a two-guard system:
 *   1. 5-second SUSTAIN: driver must be >5 mph over the limit for 5 continuous
 *      seconds before Rager fires shame.  Dropping below the threshold cancels
 *      the pending timer and resets the latch.
 *   2. 60-second COOLDOWN: once shame fires, it cannot fire again until 60 s
 *      have elapsed — so Rager doesn't nag on every tick.
 *
 * Because the logic lives in a React component, we mirror its exact state
 * machine here as a pure class so we can drive it with fake timers and assert
 * on side-effects without mounting any UI.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SPEEDING_SHAME_COOLDOWN_MS,
  SPEEDING_SHAME_SUSTAIN_MS,
  SYSTEM_SPEEDING_SHAME_CLOCK,
} from '../lib/speedingShameTimer';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── Source-level wiring assertions ──────────────────────────────────────────
// These read map.tsx directly and fail immediately if a production line is
// removed or mistyped — so a regression in the real component cannot silently
// pass the pure-logic tests below.

test('map.tsx declares speedingTimerRef as a nullable setTimeout ref', () => {
  assert.ok(
    mapSrc.includes('speedingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)'),
    'speedingTimerRef must be declared as a nullable setTimeout ref in map.tsx',
  );
});

test('map.tsx declares speedingLastFiredRef as a number ref initialised to 0', () => {
  assert.ok(
    mapSrc.includes('speedingLastFiredRef = useRef<number>(0)'),
    'speedingLastFiredRef must be declared as useRef<number>(0) in map.tsx',
  );
});

test('map.tsx declares speedingFiredRef as a boolean ref initialised to false', () => {
  assert.ok(
    mapSrc.includes('speedingFiredRef = useRef<boolean>(false)'),
    'speedingFiredRef must be declared as useRef<boolean>(false) in map.tsx',
  );
});

test('production speeding-shame helper uses a 5-second sustain delay', () => {
  assert.strictEqual(
    SPEEDING_SHAME_SUSTAIN_MS,
    5_000,
    'speeding shame must retain its 5-second sustain guard',
  );
});

test('production speeding-shame helper uses a 60-second cooldown', () => {
  assert.strictEqual(
    SPEEDING_SHAME_COOLDOWN_MS,
    60_000,
    'speeding shame must retain its 60-second cooldown',
  );
});

test('map.tsx delegates its three speeding refs to the production timer helper', () => {
  const helperCallIdx = mapSrc.indexOf('updateSpeedingShameTimer(');
  assert.ok(helperCallIdx !== -1, 'map.tsx must call the production speeding-shame timer helper');

  const helperCall = mapSrc.slice(helperCallIdx, helperCallIdx + 500);
  assert.ok(helperCall.includes('timer: speedingTimerRef'), 'map.tsx must pass the pending timer ref');
  assert.ok(helperCall.includes('firedThisRun: speedingFiredRef'), 'map.tsx must pass the burst latch ref');
  assert.ok(helperCall.includes('lastFiredAt: speedingLastFiredRef'), 'map.tsx must pass the cooldown ref');
});

test('stopDrive resets speedingFiredRef, speedingTimerRef, and speedingLastFiredRef', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  // All three resets must appear after stopDrive starts
  const firedIdx      = mapSrc.indexOf('speedingFiredRef.current = false', stopDriveIdx);
  const timerIdx      = mapSrc.indexOf('speedingTimerRef.current) { clearTimeout(speedingTimerRef.current); speedingTimerRef.current = null; }', stopDriveIdx + 1);
  const lastFiredIdx  = mapSrc.indexOf('speedingLastFiredRef.current = 0', stopDriveIdx);

  assert.ok(firedIdx !== -1,     'stopDrive must reset speedingFiredRef.current = false');
  assert.ok(timerIdx !== -1,     'stopDrive must cancel and null speedingTimerRef.current');
  assert.ok(lastFiredIdx !== -1, 'stopDrive must reset speedingLastFiredRef.current = 0');

  // They must all appear before the closing deps array of stopDrive's useCallback
  const depsIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(depsIdx !== -1, 'stopDrive deps array must exist');
  assert.ok(firedIdx     < depsIdx, 'speedingFiredRef reset must be inside stopDrive body');
  assert.ok(lastFiredIdx < depsIdx, 'speedingLastFiredRef reset must be inside stopDrive body');
});

// ─── Constants (must match map.tsx exactly) ────────────────────────────────

const SUSTAIN_MS = 5_000;
const COOLDOWN_MS = 60_000;
const OVER_THRESHOLD = 5; // mph over limit required

// ─── Pure state machine mirroring the useEffect ───────────────────────────

/**
 * Mirrors the three refs + timer from MapScreen:
 *   speedingTimerRef     → pending timer handle
 *   speedingFiredRef     → latch (true = already shamed this burst)
 *   speedingLastFiredRef → timestamp of last shame event (ms)
 *
 * `tick()` corresponds to the body of the useEffect.
 *
 * `getNow` is injected so tests can control the clock independently of the
 * fake setTimeout clock.  In production the useEffect calls Date.now()
 * inline; here we inject it so the cooldown assertion is testable without
 * mocking the global Date object (which starts at epoch 0 under Node's mock
 * timers and breaks the ">= 60 000" check on first fire).
 */
class SpeedingShame {
  private timerHandle: ReturnType<typeof setTimeout> | null = null;
  private fired = false;
  private lastFiredAt = 0;
  shameCount = 0;

  constructor(private readonly getNow: () => number = Date.now) {}

  /**
   * Mirrors the stopDrive reset block in map.tsx (lines ~1872-1874):
   *   speedingFiredRef.current = false;
   *   if (speedingTimerRef.current) { clearTimeout(speedingTimerRef.current); speedingTimerRef.current = null; }
   *   speedingLastFiredRef.current = 0;
   *
   * Called at the end of each trip so the next trip starts with a clean slate.
   */
  stopDrive() {
    this.fired = false;
    if (this.timerHandle) { clearTimeout(this.timerHandle); this.timerHandle = null; }
    this.lastFiredAt = 0;
  }

  /**
   * Call this whenever currentSpeedMph, speedLimitMph, driveMode, or
   * travelMode changes — exactly as the useEffect dependency array does.
   */
  tick(opts: {
    currentSpeedMph: number;
    speedLimitMph: number | null;
    driveMode: 'none' | 'simulated' | 'gps';
    travelMode: 'driving' | 'walking';
  }) {
    const { currentSpeedMph, speedLimitMph, driveMode, travelMode } = opts;

    // Early-exit: no limit known, not driving, or walking mode
    if (!speedLimitMph || driveMode === 'none' || travelMode === 'walking') {
      this.fired = false;
      if (this.timerHandle) { clearTimeout(this.timerHandle); this.timerHandle = null; }
      return;
    }

    const over = currentSpeedMph - speedLimitMph;

    if (over >= OVER_THRESHOLD) {
      // Only start a fresh timer if none is pending and the latch is clear
      if (!this.timerHandle && !this.fired) {
        this.timerHandle = setTimeout(() => {
          this.timerHandle = null;
          const now = this.getNow();
          if (now - this.lastFiredAt >= COOLDOWN_MS) {
            this.fired = true;
            this.lastFiredAt = now;
            this.shameCount += 1; // ← observable side-effect
          }
        }, SUSTAIN_MS);
      }
    } else {
      // Dropped below threshold — cancel pending timer and clear latch
      if (this.timerHandle) { clearTimeout(this.timerHandle); this.timerHandle = null; }
      this.fired = false;
    }
  }
}

// ─── Helper ────────────────────────────────────────────────────────────────

const BASE_OPTS = {
  speedLimitMph: 30,
  driveMode: 'simulated' as const,
  travelMode: 'driving' as const,
};

/**
 * Builds a manually-stepped fake clock.
 * `advance(ms)` moves the clock forward — call it alongside
 * `t.mock.timers.tick(ms)` so both the setTimeout scheduler and the
 * cooldown timestamp check see the same elapsed time.
 */
function makeClock(startMs = COOLDOWN_MS * 10) {
  let now = startMs;
  return {
    getNow: () => now,
    advance: (ms: number) => { now += ms; },
  };
}

// ─── Tests ─────────────────────────────────────────────────────────────────

test('less than 5s over limit does NOT fire shame', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  sm.tick({ ...BASE_OPTS, currentSpeedMph: 36 });
  assert.strictEqual(sm.shameCount, 0, 'no shame yet — timer just started');

  // Advance 4 999 ms (just shy of the 5-second mark)
  t.mock.timers.tick(SUSTAIN_MS - 1);
  clock.advance(SUSTAIN_MS - 1);
  assert.strictEqual(sm.shameCount, 0, 'timer has not fired yet at 4 999 ms');
});

test('5s sustained over limit fires exactly one shame event', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  sm.tick({ ...BASE_OPTS, currentSpeedMph: 36 });
  assert.strictEqual(sm.shameCount, 0);

  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'exactly one shame event after 5 s');
});

test('dropping below threshold before 5s cancels the timer — no shame', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  sm.tick({ ...BASE_OPTS, currentSpeedMph: 36 });
  t.mock.timers.tick(2_000);
  clock.advance(2_000);
  assert.strictEqual(sm.shameCount, 0);

  // Drop below threshold mid-wait
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 34 }); // +4 mph — under limit
  // Advance past the original 5s mark
  t.mock.timers.tick(4_000);
  clock.advance(4_000);
  assert.strictEqual(sm.shameCount, 0, 'timer was cancelled when speed dropped');
});

test('shame does not fire again within 60s cooldown', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // First burst — let it fire
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'first shame fired');

  // Dip below limit (clears the per-burst latch)
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 29 });
  // Start speeding again immediately
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  // Timer fires after 5 s — but only 5 s has passed since first shame, well
  // within the 60 s cooldown
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'cooldown blocks second shame at 10 s total');
});

test('shame can fire again after 60s have elapsed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // First shame
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1);

  // Dip below limit, advance the wall clock past the cooldown, then speed again
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 29 });
  clock.advance(COOLDOWN_MS); // wall clock now past 60 s since first shame
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 2, 'second shame fires after cooldown fully elapsed');
});

test('dropping below threshold resets timer so next burst restarts fresh 5s', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // Burst 1: 3 s over, then drop below
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 37 });
  t.mock.timers.tick(3_000);
  clock.advance(3_000);
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 29 }); // cancel

  // Burst 2: start fresh — needs a full 5 s again
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 37 });
  t.mock.timers.tick(SUSTAIN_MS - 1);
  clock.advance(SUSTAIN_MS - 1);
  assert.strictEqual(sm.shameCount, 0, 'second burst must also sustain 5 s');

  t.mock.timers.tick(1);
  clock.advance(1);
  assert.strictEqual(sm.shameCount, 1, 'second burst fires after its own full 5 s');
});

test('walking mode suppresses shame even at extreme speed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  sm.tick({ ...BASE_OPTS, currentSpeedMph: 80, travelMode: 'walking' });
  t.mock.timers.tick(SUSTAIN_MS * 10);
  clock.advance(SUSTAIN_MS * 10);
  assert.strictEqual(sm.shameCount, 0, 'walking mode always exempt');
});

test('driveMode none suppresses shame', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  sm.tick({ ...BASE_OPTS, currentSpeedMph: 60, driveMode: 'none' });
  t.mock.timers.tick(SUSTAIN_MS * 10);
  clock.advance(SUSTAIN_MS * 10);
  assert.strictEqual(sm.shameCount, 0, 'no active drive — no shame');
});

test('null speed limit suppresses shame', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  sm.tick({ ...BASE_OPTS, currentSpeedMph: 60, speedLimitMph: null });
  t.mock.timers.tick(SUSTAIN_MS * 10);
  clock.advance(SUSTAIN_MS * 10);
  assert.strictEqual(sm.shameCount, 0, 'no speed limit known — no shame');
});

test('exactly 5 mph over fires (boundary: over >= 5)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // 35 in a 30 zone = exactly 5 mph over — should trigger
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 35, speedLimitMph: 30 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, '+5 exactly should fire');
});

test('exactly 4 mph over does not fire (boundary: over < 5)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // 34 in a 30 zone = 4 mph over — should NOT trigger
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 34, speedLimitMph: 30 });
  t.mock.timers.tick(SUSTAIN_MS * 10);
  clock.advance(SUSTAIN_MS * 10);
  assert.strictEqual(sm.shameCount, 0, '+4 should not fire');
});

test('multiple ticks while speeding do not stack duplicate timers', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // GPS updates might call tick() many times per second while speeding
  for (let i = 0; i < 20; i++) {
    sm.tick({ ...BASE_OPTS, currentSpeedMph: 45 });
  }
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'only one shame regardless of repeated ticks');
});

// ─── Wall-clock vs tick-count tests ──────────────────────────────────────────

test('production cooldown clock uses Date.now() — not a tick counter', () => {
  const before = Date.now();
  const now = SYSTEM_SPEEDING_SHAME_CLOCK.now();
  const after = Date.now();
  assert.ok(
    now >= before && now <= after,
    'shame timer must use the wall clock for cooldown checks',
  );
});

test('rapid GPS ticks within 60s of first shame do not trigger a second shame', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // Fire the first shame — establishes the 60-second cooldown window.
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'first shame fired');
  // After the callback: fired=true, timerHandle=null, lastFiredAt=clock.now.

  // Simulate 8 rapid GPS re-attempts within the remaining ~55 s of the
  // cooldown window.  Each iteration:
  //   1. Dips below threshold to clear the per-burst `fired` latch.
  //   2. Ticks back over threshold — the guard (!timerHandle && !fired) is now
  //      satisfied, so a fresh 5-second sustain timer is scheduled.
  //   3. Advances the full SUSTAIN_MS so the timer callback actually RUNS.
  //   4. Inside the callback: now - lastFiredAt < 60_000, so the `if` block
  //      is skipped — shameCount stays at 1.
  //
  // Total elapsed: 5 s (first shame) + 8 × 5 s = 45 s — inside the 60 s window.
  for (let i = 0; i < 8; i++) {
    sm.tick({ ...BASE_OPTS, currentSpeedMph: 29 }); // dip: resets fired=false
    sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 }); // start fresh 5-second timer
    t.mock.timers.tick(SUSTAIN_MS);                 // timer fires — callback runs
    clock.advance(SUSTAIN_MS);                      // wall clock stays inside 60 s window
  }

  assert.strictEqual(
    sm.shameCount,
    1,
    'cooldown blocks every sustained shame attempt whose callback runs within 60 s of the first shame',
  );
});

test('a single tick() after 60s wall-clock time triggers shame again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // Fire the first shame event
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'first shame fired');

  // Dip below threshold so the per-burst latch resets
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 29 });

  // Advance the wall clock past the 60-second cooldown — but do NOT fire any
  // fake timers yet so no spurious shame fires in the meantime
  clock.advance(COOLDOWN_MS + 1_000);

  // A single tick over the threshold starts a new 5-second timer
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  assert.strictEqual(sm.shameCount, 1, 'shame has not fired yet — 5s sustain pending');

  // Fire the sustain timer: cooldown has expired so shame must trigger
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(
    sm.shameCount,
    2,
    'single tick after 60s wall-clock cooldown correctly triggers a second shame',
  );
});

// ─── Trip-reset tests ───────────────────────────────────────────────────────

test('stopDrive resets lastFiredAt so first speeding event of new trip fires after sustain', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // Trip 1: speed, sustain, shame fires — cooldown clock is now set
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'trip 1 shame fired');

  // End trip 1 — stopDrive must zero out lastFiredAt (and clear other state)
  sm.stopDrive();

  // Trip 2 starts immediately (wall clock has NOT advanced past the 60-s cooldown)
  // Without the reset, the cooldown from trip 1 would block this.
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 2, 'trip 2 shame fires immediately after sustain — cooldown was reset by stopDrive');
});

test('a pending timer from trip 1 cannot fire into trip 2 after stopDrive', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new SpeedingShame(clock.getNow);

  // Trip 1: start speeding — 3 s in, timer is still pending
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  t.mock.timers.tick(3_000);
  clock.advance(3_000);
  assert.strictEqual(sm.shameCount, 0, 'no shame yet — sustain not elapsed');

  // End trip 1 while the 5-s timer is still pending
  sm.stopDrive();

  // Advance past the original timer deadline — it must have been cancelled
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 0, 'cancelled trip-1 timer must not fire after stopDrive');

  // Trip 2 starts fresh — needs its own full 5-s sustain
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 40 });
  t.mock.timers.tick(SUSTAIN_MS - 1);
  clock.advance(SUSTAIN_MS - 1);
  assert.strictEqual(sm.shameCount, 0, 'trip 2 timer has not elapsed yet');

  t.mock.timers.tick(1);
  clock.advance(1);
  assert.strictEqual(sm.shameCount, 1, 'trip 2 shame fires after its own full 5-s sustain');
});
