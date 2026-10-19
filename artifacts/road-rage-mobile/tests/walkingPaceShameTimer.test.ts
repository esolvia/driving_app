/**
 * Unit tests for the walking-pace shame timer logic.
 *
 * The walking-pace shame useEffect in app/map.tsx requires the driver to stay
 * below SLOW_WALK_MPH for 10 continuous seconds before the shame quip fires,
 * plus a 60-second cooldown between back-to-back shames.
 *
 * Two layers of coverage:
 *   1. Source-level assertions — read map.tsx directly and fail immediately if a
 *      production line is removed or mis-typed.
 *   2. Behavioral tests — mirror the state machine in a plain class backed by
 *      Node's built-in t.mock.timers so every timer interaction is driven
 *      synchronously without mounting any UI.
 *
 * Covers:
 *   - quip does NOT fire if speed climbs back above threshold before 10 seconds
 *   - quip fires after 10 continuous seconds below SLOW_WALK_MPH
 *   - 60-second cooldown prevents a second quip from firing too soon
 *   - cooldown expires and allows a second quip after 60 seconds
 *   - driving mode is always exempt (travelMode !== 'walking')
 *   - driveMode 'none' clears any pending timer
 *   - active drive modes ('gps' and 'simulated') can shame slow walking only;
 *     neither active mode can shame while travelMode is 'driving'
 *   - timer does not stack on repeated slow-speed updates while already pending
 *   - stopDrive resets the timer and cooldown so trip 2 starts clean
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── Source-level wiring assertions ──────────────────────────────────────────
// These read map.tsx directly and fail immediately if a production line is
// removed or mistyped — so a regression in the real component cannot silently
// pass the pure-logic tests below.

test('map.tsx declares walkingPaceTimerRef as a nullable setTimeout ref', () => {
  assert.ok(
    mapSrc.includes('walkingPaceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)'),
    'walkingPaceTimerRef must be declared as a nullable setTimeout ref in map.tsx',
  );
});

test('map.tsx declares walkingPaceLastFiredRef as a number ref initialised to 0', () => {
  assert.ok(
    mapSrc.includes('walkingPaceLastFiredRef = useRef<number>(0)'),
    'walkingPaceLastFiredRef must be declared as useRef<number>(0) in map.tsx',
  );
});

test('map.tsx schedules the walking-pace shame timer with a 10-second delay', () => {
  assert.ok(
    mapSrc.includes('walkingPaceTimerRef.current = setTimeout(') &&
      mapSrc.includes('}, 10_000)'),
    'walking-pace shame setTimeout must use a 10_000 ms delay in map.tsx — removing or changing this skips the sustain guard',
  );
});

test('map.tsx guards walking-pace shame with a 60-second cooldown check', () => {
  assert.ok(
    mapSrc.includes('now - walkingPaceLastFiredRef.current >= 60_000'),
    'cooldown check must compare Date.now() - walkingPaceLastFiredRef.current >= 60_000 in map.tsx',
  );
});

test('map.tsx only starts the walking-pace timer when no timer is already pending', () => {
  assert.ok(
    mapSrc.includes('if (!walkingPaceTimerRef.current)'),
    'timer must only start when walkingPaceTimerRef.current is null — prevents stacking',
  );
});

test('map.tsx guards the walking-pace effect: exempt when driveMode is none or travelMode is not walking', () => {
  assert.ok(
    mapSrc.includes("driveMode === 'none' || travelMode !== 'walking'"),
    "walking-pace effect must short-circuit when driveMode === 'none' or travelMode !== 'walking'",
  );
});

test('map.tsx cooldown check uses Date.now() — not a tick counter', () => {
  assert.ok(
    mapSrc.includes('const now = Date.now()') &&
      mapSrc.includes('now - walkingPaceLastFiredRef.current >= 60_000'),
    'walking-pace shame callback must call Date.now() and compare wall-clock elapsed time — not a tick or step counter',
  );
});

test('stopDrive resets the walking pace timer and cooldown through the shared helper', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf(
    'resetWalkingPaceForNextTrip(walkingPaceTimerRef, walkingPaceLastFiredRef, clearTimeout)',
    stopDriveIdx,
  );

  assert.ok(resetIdx !== -1, 'stopDrive must reset walking pace state for the next trip');

  // The reset must appear before the closing deps array of stopDrive's useCallback.
  const depsIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(depsIdx !== -1, 'stopDrive deps array must exist');
  assert.ok(resetIdx < depsIdx, 'walking pace reset must be inside stopDrive body');
});

// ─── Constants (must match map.tsx exactly) ────────────────────────────────

const SUSTAIN_MS  = 10_000;  // must stay below SLOW_WALK_MPH for this long before quip fires
const COOLDOWN_MS = 60_000;  // minimum gap between back-to-back shames

// ─── Pure state machine mirroring the walking-pace useEffect ─────────────────
//
// Mirrors:
//   walkingPaceTimerRef     → pending timer handle
//   walkingPaceLastFiredRef → timestamp of last shame (ms)
//
// `tick()` corresponds to the body of the useEffect that runs whenever
// currentSpeedMph / driveMode / travelMode changes.
//
// `getNow` is injected so tests can control the wall clock independently of the
// fake setTimeout scheduler. In production the callback calls Date.now() inline;
// here we inject it so the cooldown assertion is testable without mocking the
// global Date object.

class WalkingPaceShame {
  private timerHandle: ReturnType<typeof setTimeout> | null = null;
  private lastFiredAt = 0;
  shameCount = 0;

  constructor(private readonly getNow: () => number = Date.now) {}

  /**
   * Mirrors the stopDrive reset block in map.tsx:
   *   if (walkingPaceTimerRef.current) { clearTimeout(walkingPaceTimerRef.current); walkingPaceTimerRef.current = null; }
   *   walkingPaceLastFiredRef.current = 0;
   */
  stopDrive() {
    if (this.timerHandle) { clearTimeout(this.timerHandle); this.timerHandle = null; }
    this.lastFiredAt = 0;
  }

  /**
   * Call this whenever currentSpeedMph, driveMode, or travelMode changes —
   * exactly as the useEffect dependency array does.
   */
  tick(opts: {
    currentSpeedMph: number;
    slowWalkMph:     number;
    driveMode:       'none' | 'simulated' | 'gps';
    travelMode:      'driving' | 'walking';
  }) {
    const { currentSpeedMph, slowWalkMph, driveMode, travelMode } = opts;

    // Mode boundary: 'none' has no trip and clears the timer. Both 'gps' and
    // 'simulated' are active trips, so they may shame only when walking.
    // Any driving travelMode clears the timer regardless of active drive mode.
    if (driveMode === 'none' || travelMode !== 'walking') {
      if (this.timerHandle) { clearTimeout(this.timerHandle); this.timerHandle = null; }
      return;
    }

    if (currentSpeedMph < slowWalkMph) {
      // Only start a fresh timer if none is already pending
      if (!this.timerHandle) {
        this.timerHandle = setTimeout(() => {
          this.timerHandle = null;
          const now = this.getNow();
          if (now - this.lastFiredAt >= COOLDOWN_MS) {
            this.lastFiredAt = now;
            this.shameCount += 1; // ← observable side-effect (fireEvent in production)
          }
        }, SUSTAIN_MS);
      }
    } else {
      // Speed climbed above threshold — cancel pending timer
      if (this.timerHandle) { clearTimeout(this.timerHandle); this.timerHandle = null; }
    }
  }
}

// ─── Helpers ───────────────────────────────────────────────────────────────

const SLOW_WALK_MPH = 0.7 * 2.237; // ≈ 1.57 mph — must match app/map.tsx line 197

const BASE_OPTS = {
  slowWalkMph: SLOW_WALK_MPH,
  driveMode: 'gps' as const,
  travelMode: 'walking' as const,
};

/**
 * Builds a manually-stepped fake wall clock.
 * `advance(ms)` moves the clock forward — call it alongside
 * `t.mock.timers.tick(ms)` so both the setTimeout scheduler and the
 * cooldown timestamp check see the same elapsed time.
 *
 * Starts at COOLDOWN_MS * 10 so that `getNow() - lastFiredAt(0) >= 60_000`
 * is always true on the first shame, matching production behaviour where
 * Date.now() is a large Unix timestamp well above the initial 0.
 */
function makeClock(startMs = COOLDOWN_MS * 10) {
  let now = startMs;
  return {
    getNow: () => now,
    advance: (ms: number) => { now += ms; },
  };
}

// ─── Tests ─────────────────────────────────────────────────────────────────

test('quip does NOT fire if speed climbs above threshold before 10 seconds', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // Start dawdling — timer should now be pending
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.5 });
  assert.strictEqual(sm.shameCount, 0, 'no quip yet — timer just started');

  // Advance 9 900 ms (just shy of the 10-second mark)
  t.mock.timers.tick(SUSTAIN_MS - 100);
  clock.advance(SUSTAIN_MS - 100);
  assert.strictEqual(sm.shameCount, 0, 'timer has not fired yet at 9 900 ms');

  // Speed picks up before window closes — timer must be cancelled
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 2.0 });

  // Let the remainder of the original window pass — shame must NOT fire
  t.mock.timers.tick(200);
  clock.advance(200);
  assert.strictEqual(sm.shameCount, 0, 'quip must not fire if speed climbed before 10 s elapsed');
});

test('quip fires after 10 continuous seconds below SLOW_WALK_MPH', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  assert.strictEqual(sm.shameCount, 0, 'no quip yet — sustain window still open');

  // Advance exactly 10 seconds — callback fires
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);

  assert.strictEqual(sm.shameCount, 1, 'quip must fire exactly once after 10 s sustained dawdling');
});

test('quip does NOT fire again immediately after the first (60-second cooldown)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // First shame — sustained for 10 s
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'first quip must fire');

  // Speed picks up briefly (cancels any pending timer), then drops again
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 2.0 });
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });

  // 10 s sustain — only 10 s have passed since the last shame (well within the 60 s cooldown)
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'second quip must be suppressed by the 60-second cooldown');
});

test('rapid GPS ticks within 60 s of first quip do not trigger a second quip', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // First quip — establishes the 60-second cooldown window.
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'first quip fired');

  // Simulate 4 rapid re-attempts inside the remaining ~50 s of the cooldown.
  // Each iteration: speed briefly picks up (cancels/settles state), drops
  // again (schedules a fresh 10-s sustain timer), then the sustain elapses so
  // the callback actually RUNS. Inside the callback now - lastFiredAt < 60_000
  // — the quip must be suppressed every time.
  // Total elapsed: 10 s (first quip) + 4 × 10 s = 50 s — inside the window.
  // Between each sustain, extra rapid slow-speed ticks confirm they neither
  // stack timers nor advance the cooldown.
  for (let i = 0; i < 4; i++) {
    sm.tick({ ...BASE_OPTS, currentSpeedMph: 2.0 }); // brief pickup
    for (let j = 0; j < 10; j++) {
      sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.2 }); // rapid slow GPS updates
    }
    t.mock.timers.tick(SUSTAIN_MS); // sustain timer fires — callback runs
    clock.advance(SUSTAIN_MS);      // wall clock stays inside 60 s window
  }

  assert.strictEqual(
    sm.shameCount,
    1,
    'cooldown blocks every sustained quip attempt whose callback runs within 60 s of the first quip',
  );
});

test('a single slow tick after 60 s of real time triggers the quip again', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // First quip
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'first quip fired');

  // Speed picks up, then 60+ s of real time pass with NO ticks at all —
  // exactly what a slow/paused GPS feed looks like. The cooldown must be
  // wall-clock based, so this idle time alone is enough to re-arm it.
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 2.0 });
  clock.advance(COOLDOWN_MS + 1_000);

  // ONE tick below threshold starts a fresh 10-s sustain timer
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  assert.strictEqual(sm.shameCount, 1, 'quip has not fired yet — 10 s sustain pending');

  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(
    sm.shameCount,
    2,
    'single tick after 60 s wall-clock cooldown correctly triggers a second quip',
  );
});

test('quip fires again after the 60-second cooldown expires', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // First shame
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'first quip must fire');

  // Speed picks up — cancel any pending timer
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 2.0 });

  // Advance wall clock past the full 60-second cooldown — do NOT tick fake timers
  // so no spurious shame fires in the meantime
  clock.advance(COOLDOWN_MS + 1_000);

  // Speed drops again — new 10-second timer starts
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  assert.strictEqual(sm.shameCount, 1, 'quip has not fired yet — 10 s sustain pending');

  // Sustain for 10 s — second shame must now fire
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 2, 'second quip must fire after the 60-second cooldown');
});

test('driving mode is always exempt — no timer starts regardless of speed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3, travelMode: 'driving' });
  t.mock.timers.tick(SUSTAIN_MS * 5);
  clock.advance(SUSTAIN_MS * 5);
  assert.strictEqual(sm.shameCount, 0, 'quip must never fire in driving mode');
});

test('simulated walking trip can fire shame after sustained slow pace', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // 'simulated' is an active drive mode, just like 'gps'; walking remains
  // eligible for pace feedback during a simulated route.
  sm.tick({
    ...BASE_OPTS,
    driveMode: 'simulated',
    travelMode: 'walking',
    currentSpeedMph: 0.3,
  });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);

  assert.strictEqual(sm.shameCount, 1, 'simulated walking trip must fire after a 10-second slow pace');
});

test('switching a simulated trip to driving cancels a pending walking-pace shame', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // A simulated walking trip may start a timer…
  sm.tick({
    ...BASE_OPTS,
    driveMode: 'simulated',
    travelMode: 'walking',
    currentSpeedMph: 0.3,
  });
  t.mock.timers.tick(5_000);
  clock.advance(5_000);

  // …but switching that same active trip to driving must cancel it. This
  // catches a mid-sustain shame after the simulated route stops walking.
  sm.tick({
    ...BASE_OPTS,
    driveMode: 'simulated',
    travelMode: 'driving',
    currentSpeedMph: 0.3,
  });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);

  assert.strictEqual(sm.shameCount, 0, 'simulated driving trip must never fire a pending walking-pace shame');
});

test('driveMode none clears any pending timer and prevents shame', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // Start dawdling — timer is pending
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });

  // Drive ends 5 s into the 10-second window
  t.mock.timers.tick(5_000);
  clock.advance(5_000);
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3, driveMode: 'none' });

  // Remaining time passes — shame must not fire
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 0, 'quip must not fire after drive ends');
});

test('timer does not stack — repeated slow-speed updates do not add another timer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // GPS polls many times while below threshold — only one timer must be scheduled
  for (let i = 0; i < 15; i++) {
    sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.2 });
  }

  // Full 10 s — exactly one shame must fire
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'quip must fire exactly once despite repeated slow-speed ticks');
});

test('dropping below threshold resets timer so next slow stretch restarts the full 10 s', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // Stretch 1: 7 s slow, then picks up speed — timer cancelled
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(7_000);
  clock.advance(7_000);
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 2.0 }); // cancel

  // Stretch 2: slow again — needs a full fresh 10 s
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(SUSTAIN_MS - 1);
  clock.advance(SUSTAIN_MS - 1);
  assert.strictEqual(sm.shameCount, 0, 'second stretch must also sustain 10 s');

  t.mock.timers.tick(1);
  clock.advance(1);
  assert.strictEqual(sm.shameCount, 1, 'second stretch fires after its own full 10 s');
});

test('stopDrive resets cooldown so first quip of trip 2 fires after sustain', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // Trip 1: dawdle, sustain, quip fires — cooldown clock is now set
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 1, 'trip 1 quip fired');

  // End trip 1 — stopDrive must zero out lastFiredAt (and cancel any timer)
  sm.stopDrive();

  // Trip 2 starts immediately (wall clock has NOT advanced past the 60-s cooldown).
  // Without the reset, the cooldown from trip 1 would block this quip.
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 2, 'trip 2 quip fires immediately after sustain — cooldown was reset by stopDrive');
});

test('a pending timer from trip 1 cannot fire into trip 2 after stopDrive', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = makeClock();
  const sm = new WalkingPaceShame(clock.getNow);

  // Trip 1: start dawdling — 5 s in, timer is still pending
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(5_000);
  clock.advance(5_000);
  assert.strictEqual(sm.shameCount, 0, 'no quip yet — sustain not elapsed');

  // End trip 1 while the 10-s timer is still pending
  sm.stopDrive();

  // Advance past the original timer deadline — it must have been cancelled
  t.mock.timers.tick(SUSTAIN_MS);
  clock.advance(SUSTAIN_MS);
  assert.strictEqual(sm.shameCount, 0, 'cancelled trip-1 timer must not fire after stopDrive');

  // Trip 2 starts fresh — needs its own full 10-s sustain
  sm.tick({ ...BASE_OPTS, currentSpeedMph: 0.3 });
  t.mock.timers.tick(SUSTAIN_MS - 1);
  clock.advance(SUSTAIN_MS - 1);
  assert.strictEqual(sm.shameCount, 0, 'trip 2 timer has not elapsed yet');

  t.mock.timers.tick(1);
  clock.advance(1);
  assert.strictEqual(sm.shameCount, 1, 'trip 2 quip fires after its own full 10-s sustain');
});
