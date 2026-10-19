/**
 * Unit tests for the sudden-brake / cut-off detection cooldown (#574).
 *
 * The GPS tick handler in map.tsx (~line 6900) fires a 'cut_off' rage event
 * when the driver decelerates sharply (was > 15 mph, dropped >= 15 mph in one
 * tick), guarded by a 60-second WALL-CLOCK cooldown:
 *   nowMs - lastCutOffRef.current > 60_000
 *
 * If this were ever changed to compare a tick counter instead of elapsed ms,
 * a GPS update gap (tunnel, coast, throttled updates) could let a second
 * false alert through far too early — or block a legitimate one far too long.
 * These tests mirror the exact per-tick state machine as a pure class (same
 * approach as speedingShame.test.ts) and assert the cooldown is measured in
 * wall-clock milliseconds.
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

test('map.tsx declares lastCutOffRef as a number ref initialised to 0', () => {
  assert.ok(
    mapSrc.includes('lastCutOffRef = useRef<number>(0)'),
    'lastCutOffRef must be declared as useRef<number>(0) in map.tsx',
  );
});

test('map.tsx cut-off cooldown compares wall-clock ms against lastCutOffRef', () => {
  assert.ok(
    mapSrc.includes('nowMs - lastCutOffRef.current > 60_000'),
    'cut-off cooldown must compare nowMs - lastCutOffRef.current > 60_000 — wall-clock, not a tick counter',
  );
});

test('map.tsx derives nowMs from Date.now() before the cut-off check', () => {
  const checkIdx = mapSrc.indexOf('nowMs - lastCutOffRef.current > 60_000');
  assert.ok(checkIdx !== -1, 'cooldown check must exist');
  // The nearest preceding assignment of nowMs must read Date.now().
  const before = mapSrc.slice(Math.max(0, checkIdx - 2000), checkIdx);
  const assignIdx = before.lastIndexOf('const nowMs = Date.now()');
  assert.ok(
    assignIdx !== -1,
    'nowMs must be assigned from Date.now() shortly before the cut-off cooldown check',
  );
});

test('map.tsx stamps lastCutOffRef with nowMs when the alert fires', () => {
  const checkIdx = mapSrc.indexOf('nowMs - lastCutOffRef.current > 60_000');
  const stampIdx = mapSrc.indexOf('lastCutOffRef.current = nowMs', checkIdx);
  assert.ok(
    stampIdx !== -1 && stampIdx - checkIdx < 500,
    'lastCutOffRef.current must be set to nowMs immediately when the cut-off event fires',
  );
});

test('map.tsx resets lastCutOffRef between trips', () => {
  assert.ok(
    mapSrc.includes('lastCutOffRef.current = 0'),
    'lastCutOffRef must be reset to 0 so the cooldown does not bleed across trips',
  );
});

// ─── Constants (must match map.tsx exactly) ──────────────────────────────────

const COOLDOWN_MS = 60_000;
const MIN_PREV_MPH = 15; // prevSpd > 15
const MIN_DROP_MPH = 15; // prevSpd - speedMph >= 15

// ─── Pure state machine mirroring the GPS tick handler ───────────────────────

/**
 * Mirrors the refs used by the cut-off detector in map.tsx:
 *   prevSpeedMphRef → previous valid speed reading (0 = no valid previous tick)
 *   lastCutOffRef   → wall-clock ms timestamp of last cut-off alert (0 = never)
 *
 * `tick()` corresponds to the speed-handling block of the GPS callback.
 * `getNow` is injected so tests control the wall clock directly.
 */
class CutOffDetector {
  private prevSpeedMph = 0;
  private lastCutOffAt = 0;
  alertCount = 0;

  constructor(private readonly getNow: () => number = Date.now) {}

  /** Mirrors the trip-reset paths in map.tsx: lastCutOffRef.current = 0. */
  resetTrip() {
    this.lastCutOffAt = 0;
    this.prevSpeedMph = 0;
  }

  tick(opts: {
    speedMph: number | null; // null = invalid GPS reading (no fix / negative)
    driveMode: 'none' | 'simulated' | 'gps';
  }) {
    const { speedMph, driveMode } = opts;
    const nowMs = this.getNow();
    if (speedMph != null) {
      const prevSpd = this.prevSpeedMph;
      if (
        driveMode !== 'none' &&
        prevSpd > MIN_PREV_MPH &&
        prevSpd - speedMph >= MIN_DROP_MPH &&
        nowMs - this.lastCutOffAt > COOLDOWN_MS
      ) {
        this.lastCutOffAt = nowMs;
        this.alertCount += 1; // ← observable side-effect (fireEventRef)
      }
      this.prevSpeedMph = speedMph;
    } else {
      this.prevSpeedMph = 0;
    }
  }
}

// ─── Helper ──────────────────────────────────────────────────────────────────

function makeClock(startMs = COOLDOWN_MS * 10) {
  let now = startMs;
  return {
    getNow: () => now,
    advance: (ms: number) => { now += ms; },
  };
}

const GPS = { driveMode: 'gps' as const };

/** Drive a hard-brake pattern: cruise at `from`, then drop to `to`. */
function hardBrake(d: CutOffDetector, clock: ReturnType<typeof makeClock>, from = 40, to = 5) {
  d.tick({ ...GPS, speedMph: from });
  clock.advance(1_000);
  d.tick({ ...GPS, speedMph: to });
}

// ─── Behavioral tests ────────────────────────────────────────────────────────

test('a hard brake fires exactly one cut-off alert', () => {
  const clock = makeClock();
  const d = new CutOffDetector(clock.getNow);
  hardBrake(d, clock);
  assert.strictEqual(d.alertCount, 1, 'hard deceleration fires the alert');
});

test('many rapid position updates within 60 s of a cut-off do NOT fire a second alert', () => {
  const clock = makeClock();
  const d = new CutOffDetector(clock.getNow);

  hardBrake(d, clock); // first alert at t≈1s
  assert.strictEqual(d.alertCount, 1);

  // Simulate 55 seconds of rapid (1 Hz) GPS updates, each one a fresh
  // hard-brake pattern that satisfies every condition EXCEPT the cooldown.
  // If the cooldown compared tick count instead of elapsed ms, some of these
  // would fire.
  for (let i = 0; i < 27; i++) {
    d.tick({ ...GPS, speedMph: 40 });
    clock.advance(1_000);
    d.tick({ ...GPS, speedMph: 5 }); // ≥15 mph drop from >15 mph
    clock.advance(1_000);
  }
  // Total elapsed since the first alert: 27 × 2 s = 54 s < 60 s.
  assert.strictEqual(
    d.alertCount,
    1,
    'no second alert while inside the 60 s wall-clock cooldown, regardless of tick count',
  );
});

test('a single update after 60 s elapsed allows the next cut-off alert', () => {
  const clock = makeClock();
  const d = new CutOffDetector(clock.getNow);

  hardBrake(d, clock);
  assert.strictEqual(d.alertCount, 1);

  // GPS gap: NO ticks at all while >60 s of wall-clock time passes (tunnel).
  clock.advance(COOLDOWN_MS + 1_000);

  // First tick after the gap re-establishes prevSpeed; the very next hard
  // brake must fire — wall-clock time has elapsed even though almost no
  // ticks did.
  hardBrake(d, clock);
  assert.strictEqual(
    d.alertCount,
    2,
    'second alert fires after 60 s wall-clock even with zero intervening ticks',
  );
});

test('cooldown boundary: exactly 60 000 ms elapsed does NOT fire (strict >)', () => {
  const clock = makeClock();
  const d = new CutOffDetector(clock.getNow);

  // Fire first alert with no advance between ticks so timestamp is exact.
  d.tick({ ...GPS, speedMph: 40 });
  d.tick({ ...GPS, speedMph: 5 });
  assert.strictEqual(d.alertCount, 1);

  d.tick({ ...GPS, speedMph: 40 });
  clock.advance(COOLDOWN_MS); // exactly 60 000 ms since the alert
  d.tick({ ...GPS, speedMph: 5 });
  assert.strictEqual(d.alertCount, 1, 'strict > means exactly 60 000 ms is still blocked');

  clock.advance(1); // 60 001 ms
  d.tick({ ...GPS, speedMph: 40 });
  d.tick({ ...GPS, speedMph: 5 });
  assert.strictEqual(d.alertCount, 2, 'one ms past the cooldown fires');
});

test('invalid GPS reading resets prev speed — the next valid tick cannot false-alert', () => {
  const clock = makeClock();
  const d = new CutOffDetector(clock.getNow);

  d.tick({ ...GPS, speedMph: 40 });
  clock.advance(1_000);
  d.tick({ ...GPS, speedMph: null }); // GPS lost — prev resets to 0
  clock.advance(1_000);
  d.tick({ ...GPS, speedMph: 5 }); // slow speed after gap must not compare against stale 40
  assert.strictEqual(d.alertCount, 0, 'no alert after an invalid reading broke the pair');
});

test('no alert when driveMode is none', () => {
  const clock = makeClock();
  const d = new CutOffDetector(clock.getNow);
  d.tick({ speedMph: 40, driveMode: 'none' });
  clock.advance(1_000);
  d.tick({ speedMph: 5, driveMode: 'none' });
  assert.strictEqual(d.alertCount, 0);
});

test('no alert when previous speed was at or below 15 mph', () => {
  const clock = makeClock();
  const d = new CutOffDetector(clock.getNow);
  d.tick({ ...GPS, speedMph: 15 }); // prevSpd > 15 required — 15 exactly fails
  clock.advance(1_000);
  d.tick({ ...GPS, speedMph: 0 });
  assert.strictEqual(d.alertCount, 0);
});

test('no alert when the drop is under 15 mph', () => {
  const clock = makeClock();
  const d = new CutOffDetector(clock.getNow);
  d.tick({ ...GPS, speedMph: 40 });
  clock.advance(1_000);
  d.tick({ ...GPS, speedMph: 26 }); // 14 mph drop — below threshold
  assert.strictEqual(d.alertCount, 0);
});

test('trip reset zeroes the cooldown so a new trip can alert immediately', () => {
  const clock = makeClock();
  const d = new CutOffDetector(clock.getNow);

  hardBrake(d, clock);
  assert.strictEqual(d.alertCount, 1);

  d.resetTrip(); // trip ends — lastCutOffRef.current = 0

  // New trip starts seconds later; cooldown must not bleed across trips.
  clock.advance(2_000);
  hardBrake(d, clock);
  assert.strictEqual(d.alertCount, 2, 'reset cleared the cooldown for the next trip');
});
