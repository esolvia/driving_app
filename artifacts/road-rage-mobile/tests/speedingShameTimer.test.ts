/**
 * Unit tests for the speeding shame timer logic.
 *
 * The speeding shame useEffect in app/map.tsx requires the driver to stay
 * 5+ mph over the limit for 5 continuous seconds before the rage event fires,
 * plus a 60-second cooldown between back-to-back shames.
 *
 * The tests call the production state machine from lib/speedingShameTimer.ts
 * with an injectable clock, so every timer interaction can be driven
 * synchronously without React, native modules, or mock.timers globals.
 *
 * Covers:
 *   - production map.tsx guard routes simulated drives into the 5-second timer path
 *   - event does NOT fire if speed drops before the 5-second window closes
 *   - event fires after 5 continuous seconds over the limit
 *   - 60-second cooldown prevents a second shame from firing too soon
 *   - cooldown expires and allows a second shame after 60 seconds
 *   - walking mode is always exempt
 *   - driveMode 'none' clears any pending timer
 *   - timer does not stack on repeated speed updates while already pending
 *   - trip-2 reset: firedThisRun is cleared so trip-2 shame is not silently blocked
 *   - trip-2 reset: lastFiredAt is zeroed so trip-1 cooldown does not bleed into trip-2
 *   - trip-2 reset: a mid-timer stopDrive leaves no pending timer at the start of trip-2
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SPEEDING_SHAME_SUSTAIN_MS,
  updateSpeedingShameTimer,
  type SpeedingShameClock,
  type SpeedingShameTimerInput,
} from '../lib/speedingShameTimer';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const helperSrc = readFileSync(join(__dir, '../lib/speedingShameTimer.ts'), 'utf8');

// ── Fake synchronous clock ────────────────────────────────────────────────────

/**
 * Minimal synchronous timer implementation.
 * tick(ms) fires all callbacks whose deadline has passed, in order.
 */
class FakeClock {
  private _now = 0;
  private _nextId = 1;
  private _pending: Array<{ id: number; fireAt: number; cb: () => void }> = [];

  now(): number { return this._now; }

  setTimeout(cb: () => void, delay: number): number {
    const id = this._nextId++;
    this._pending.push({ id, fireAt: this._now + delay, cb });
    return id;
  }

  clearTimeout(id: number | null): void {
    if (id === null) return;
    this._pending = this._pending.filter((t) => t.id !== id);
  }

  tick(ms: number): void {
    this._now += ms;
    // Fire all callbacks whose deadline has passed, in chronological order.
    // We re-check after each callback in case it schedules new ones.
    let safety = 1_000;
    while (safety-- > 0) {
      const due = this._pending
        .filter((t) => t.fireAt <= this._now)
        .sort((a, b) => a.fireAt - b.fireAt);
      if (!due.length) break;
      // Remove and fire the earliest one
      const [first, ...rest] = due;
      this._pending = this._pending.filter((t) => t.id !== first.id);
      first.cb();
    }
  }
}

interface SpeedingState {
  timerRef: { current: number | null };
  firedRef: { current: boolean };
  lastFiredRef: { current: number };
  timerHandle: number | null;
  firedThisRun: boolean;
  lastFiredAt: number;
  shameCount: number;
}

function makeState(): SpeedingState {
  // lastFiredAt uses -Infinity so the first cooldown check always passes,
  // mirroring production where speedingLastFiredRef starts at 0 and
  // Date.now() (a huge Unix timestamp) always clears the 60 s threshold.
  return {
    timerRef: { current: null },
    firedRef: { current: false },
    lastFiredRef: { current: -Infinity },
    get timerHandle() { return this.timerRef.current; },
    set timerHandle(value) { this.timerRef.current = value; },
    get firedThisRun() { return this.firedRef.current; },
    set firedThisRun(value) { this.firedRef.current = value; },
    get lastFiredAt() { return this.lastFiredRef.current; },
    set lastFiredAt(value) { this.lastFiredRef.current = value; },
    shameCount: 0,
  };
}

/**
 * Mirrors the stopDrive reset block in app/map.tsx (~lines 1946–1949):
 *
 *   speedingEventsRef.current   = 0;
 *   speedingFiredRef.current    = false;
 *   if (speedingTimerRef.current) { clearTimeout(…); speedingTimerRef.current = null; }
 *   speedingLastFiredRef.current = 0;
 *
 * In production speedingLastFiredRef resets to 0 (epoch).  Date.now() is always
 * far above 60 000 ms past epoch, so the cooldown check immediately passes on
 * the next trip.  In the FakeClock world, clock.now() starts at 0 for each new
 * clock instance and we represent "no prior shame" with -Infinity, which likewise
 * always passes the cooldown check.  The reset therefore sets lastFiredAt to
 * -Infinity to preserve that invariant across trips without needing a new clock.
 */
function resetState(state: SpeedingState, clock: SpeedingShameClock<number>): void {
  state.shameCount   = 0;          // mirrors speedingEventsRef.current = 0
  state.firedThisRun = false;      // mirrors speedingFiredRef.current   = false
  if (state.timerHandle !== null) clock.clearTimeout(state.timerHandle);
  state.timerHandle  = null;       // mirrors speedingTimerRef.current   = null
  state.lastFiredAt  = -Infinity;  // mirrors speedingLastFiredRef.current = 0 (epoch → always past cooldown)
}

function handleSpeedUpdate(
  state: SpeedingState,
  clock: SpeedingShameClock<number>,
  opts: SpeedingShameTimerInput,
): void {
  updateSpeedingShameTimer(
    {
      timer: state.timerRef,
      firedThisRun: state.firedRef,
      lastFiredAt: state.lastFiredRef,
    },
    opts,
    () => { state.shameCount += 1; },
    clock,
  );
}

// ── Tests ─────────────────────────────────────────────────────────────────────

test('production speeding guard sends simulated drives into the 5-second shame path', () => {
  const speedingEffectStart = mapSrc.indexOf('// speeding check');
  const walkingEffectStart = mapSrc.indexOf('// walking pace check', speedingEffectStart);

  assert.ok(speedingEffectStart >= 0, 'production speeding effect must exist in map.tsx');
  assert.ok(walkingEffectStart > speedingEffectStart, 'production speeding effect must end before walking pace logic');

  const speedingEffect = mapSrc.slice(speedingEffectStart, walkingEffectStart);

  assert.match(
    helperSrc,
    /if \(!speedLimitMph \|\| driveMode === 'none' \|\| travelMode === 'walking'\) \{/,
    "production helper must clear the timer only for no limit, driveMode 'none', or walking",
  );
  assert.doesNotMatch(
    helperSrc,
    /driveMode\s*(?:===\s*['"]simulated['"]|!==\s*['"]gps['"])/,
    'production speeding helper must not exempt simulated drives',
  );
  assert.match(
    speedingEffect,
    /updateSpeedingShameTimer\([\s\S]*?\{ currentSpeedMph, speedLimitMph, driveMode, travelMode \},[\s\S]*?SYSTEM_SPEEDING_SHAME_CLOCK,/,
    'production effect must delegate simulated-eligible state to the speeding timer helper',
  );
  assert.match(
    helperSrc,
    /\}, SPEEDING_SHAME_SUSTAIN_MS\);/,
    'production helper must retain the sustained-speed delay',
  );
});

test('shame does NOT fire if speed drops before the 5-second window closes', () => {
  const clock = new FakeClock();
  const state = makeState();

  // Start speeding — timer should now be pending
  handleSpeedUpdate(state, clock, { currentSpeedMph: 45, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.ok(state.timerHandle !== null, 'timer must be pending while speeding');

  // Speed drops at 4 900 ms — just before the 5-second window closes
  clock.tick(4_900);
  handleSpeedUpdate(state, clock, { currentSpeedMph: 38, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.strictEqual(state.timerHandle, null, 'timer must be cancelled after speed drops');

  // Let the remainder of the original window pass — shame must NOT fire
  clock.tick(1_000);
  assert.strictEqual(state.shameCount, 0, 'shame must not fire if speed dropped before 5 s elapsed');
});

test('shame fires after 5 continuous seconds over the limit', () => {
  const clock = new FakeClock();
  const state = makeState();

  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.ok(state.timerHandle !== null, 'timer must start while speeding');

  // Advance exactly 5 seconds — callback fires
  clock.tick(5_000);

  assert.strictEqual(state.shameCount, 1,    'shame must fire exactly once after 5 s sustained speeding');
  assert.strictEqual(state.timerHandle, null, 'timer handle must be cleared after callback runs');
  assert.ok(state.firedThisRun,               'firedThisRun latch must be set after shame fires');
});

test('simulated drive starts and retains the speeding timer instead of clearing it like none', () => {
  const clock = new FakeClock();
  const state = makeState();

  handleSpeedUpdate(state, clock, {
    currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'simulated', travelMode: 'driving',
  });
  const timerStartedForSimulation = state.timerHandle;
  assert.ok(timerStartedForSimulation !== null, 'simulated drive must start the 5-second speeding timer');

  // A subsequent simulated location update must leave the pending timer alone.
  // If simulated is accidentally folded into the "none" guard, this becomes null.
  handleSpeedUpdate(state, clock, {
    currentSpeedMph: 52, speedLimitMph: 35, driveMode: 'simulated', travelMode: 'driving',
  });
  assert.strictEqual(
    state.timerHandle,
    timerStartedForSimulation,
    'simulated drive must not clear the timer as driveMode none does',
  );
});

test('simulated drive fires speeding shame after 5 sustained seconds', () => {
  const clock = new FakeClock();
  const state = makeState();

  handleSpeedUpdate(state, clock, {
    currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'simulated', travelMode: 'driving',
  });
  assert.ok(state.timerHandle !== null, 'simulated drive must have a pending speeding timer');

  clock.tick(SPEEDING_SHAME_SUSTAIN_MS);

  assert.strictEqual(state.shameCount, 1, 'simulated drive must receive shame after 5 sustained seconds');
  assert.strictEqual(state.timerHandle, null, 'timer must clear only after simulated-drive shame fires');
  assert.ok(state.firedThisRun, 'simulated-drive shame must set the fired latch');
});

test('a cooldown-blocked timer does not inflate the trip report speeding count', () => {
  const clock = new FakeClock();
  const state = makeState();

  // First shame — sustained for 5 s
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 1, 'first shame must fire');

  // Speed briefly dips, then climbs again — resets firedThisRun so a new timer can start
  handleSpeedUpdate(state, clock, { currentSpeedMph: 38, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.ok(state.timerHandle !== null, 'new timer must start after speed bounces');

  // The second timer fires, but only 5 s have passed since the first shame.
  // The cooldown must prevent this callback from adding a trip-report event.
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 1, 'cooldown-blocked shame must not add a second trip-report speeding event');
  assert.strictEqual(state.lastFiredAt, 5_000, 'cooldown-blocked timer must not replace the first shame timestamp');
  assert.strictEqual(state.firedThisRun, false, 'cooldown-blocked timer must not latch as a fired shame');
});

test('the trip report speeding count reaches two at the exact 60-second cooldown boundary', () => {
  const clock = new FakeClock();
  const state = makeState();

  // First shame — sustained for 5 s
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 1, 'first shame must fire');

  // Speed dips — resets firedThisRun latch
  handleSpeedUpdate(state, clock, { currentSpeedMph: 38, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });

  // The first shame fired at 5 s. Start a new 5-second sustained-speed timer
  // 55 seconds later, so its callback runs exactly 60 seconds after that event.
  clock.tick(55_000);

  // Speed climbs again — new timer starts
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.ok(state.timerHandle !== null, 'timer must restart after cooldown expires');

  // Sustain for 5 s — second shame must now fire
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 2, 'trip report must count a second speeding event at the 60-second cooldown boundary');
});

test('production trip report count increment remains inside the speeding cooldown guard', () => {
  const testDir = dirname(fileURLToPath(import.meta.url));
  const helperSource = readFileSync(resolve(testDir, '../lib/speedingShameTimer.ts'), 'utf8');
  const mapSource = readFileSync(resolve(testDir, '../app/map.tsx'), 'utf8');

  const cooldownGuard = helperSource.indexOf(
    'if (now - refs.lastFiredAt.current >= SPEEDING_SHAME_COOLDOWN_MS) {',
  );
  const guardedCallback = helperSource.indexOf('onShame(currentSpeedMph, speedLimitMph);', cooldownGuard);
  const guardClose = helperSource.indexOf('\n        }', guardedCallback);
  assert.ok(cooldownGuard >= 0, 'production timer helper must retain its 60-second cooldown guard');
  assert.ok(guardedCallback > cooldownGuard, 'production helper must invoke onShame after the cooldown guard begins');
  assert.ok(guardedCallback < guardClose, 'production helper must invoke onShame before the cooldown guard closes');

  const helperCall = mapSource.indexOf('updateSpeedingShameTimer(');
  const callbackStart = mapSource.indexOf('(speedAtStartMph, speedLimitAtStartMph) => {', helperCall);
  const countIncrement = mapSource.indexOf('speedingEventsRef.current += 1;', callbackStart);
  const callbackEnd = mapSource.indexOf('\n      },', callbackStart);
  assert.ok(helperCall >= 0, 'map.tsx must use the guarded production timer helper');
  assert.ok(countIncrement > callbackStart, 'trip report speeding count must be incremented inside onShame');
  assert.ok(countIncrement < callbackEnd, 'trip report speeding count must remain inside onShame');
});

test('walking mode is always exempt — no timer starts regardless of speed', () => {
  const clock = new FakeClock();
  const state = makeState();

  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'walking' });
  assert.strictEqual(state.timerHandle, null, 'timer must not start in walking mode');

  clock.tick(10_000);
  assert.strictEqual(state.shameCount, 0, 'shame must never fire in walking mode');
});

test('driveMode none clears any pending timer and prevents shame', () => {
  const clock = new FakeClock();
  const state = makeState();

  // Start speeding
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.ok(state.timerHandle !== null, 'timer must be pending while driving');

  // Drive ends 2 s into the 5-second window
  clock.tick(2_000);
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'none', travelMode: 'driving' });
  assert.strictEqual(state.timerHandle, null, 'timer must be cancelled when drive ends');

  // Remaining time passes — shame must not fire
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 0, 'shame must not fire after drive ends');
});

test('an unknown speed limit cancels a pending shame and allows a fresh timer when the limit returns', () => {
  const clock = new FakeClock();
  const state = makeState();

  // Start speeding in a mapped zone.
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  const firstHandle = state.timerHandle;
  assert.ok(firstHandle !== null, 'timer must start while the speed limit is known');

  // Leave the mapped zone before the five-second sustained-speed window closes.
  clock.tick(2_000);
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: null, driveMode: 'gps', travelMode: 'driving' });
  assert.strictEqual(state.timerHandle, null, 'timer must be cancelled when the speed limit becomes unknown');

  // The cancelled timer must remain quiet even after its original deadline passes.
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 0, 'shame must not fire after the speed limit becomes unknown');

  // Re-entering a mapped zone while still speeding starts a new full timer.
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.ok(state.timerHandle !== null, 'a new timer must start when a speed limit becomes known again');
  assert.notStrictEqual(state.timerHandle, firstHandle, 'the restarted timer must not reuse the cancelled handle');

  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 1, 'shame must fire only after a new full sustained-speed window');
});

test('timer does not stack — a second speed update while timer is pending does not add another timer', () => {
  const clock = new FakeClock();
  const state = makeState();

  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  const firstHandle = state.timerHandle;
  assert.ok(firstHandle !== null, 'initial timer must be set');

  // GPS polls again with higher speed while timer is still pending
  clock.tick(1_000);
  handleSpeedUpdate(state, clock, { currentSpeedMph: 55, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.strictEqual(state.timerHandle, firstHandle, 'handle must not change — only one timer allowed at a time');

  // Full 5 s from the first update fires the original timer
  clock.tick(4_000);
  assert.strictEqual(state.shameCount, 1, 'shame must fire exactly once despite multiple speed updates');
});

// ── Trip-reset tests ───────────────────────────────────────────────────────────
//
// These mirror the stopDrive reset block in app/map.tsx (~lines 1946–1949) and
// verify that state from trip 1 cannot silently immunise trip 2.

test('trip-2 reset: firedThisRun is cleared so a speeding driver on trip-2 is not silently blocked', () => {
  const clock = new FakeClock();
  const state = makeState();

  // ── Trip 1: shame fires ──
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 1,  'trip-1 shame must fire');
  assert.ok(state.firedThisRun,            'firedThisRun must be set after trip-1 shame');

  // ── stopDrive is called — mirrors the production reset ──
  resetState(state, clock);
  assert.strictEqual(state.firedThisRun, false, 'firedThisRun must be false after reset');
  assert.strictEqual(state.timerHandle,  null,  'timerHandle must be null after reset');

  // ── Trip 2: driver immediately speeds — timer must start (not be blocked by stale firedThisRun) ──
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.ok(state.timerHandle !== null, 'trip-2 timer must start — firedThisRun must not carry over');

  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 1, 'trip-2 shame must fire (shameCount restarts from 0 after reset)');
});

test('trip-2 reset: lastFiredAt is zeroed so trip-1 cooldown does not bleed into trip-2', () => {
  const clock = new FakeClock();
  const state = makeState();

  // ── Trip 1: shame fires near the end of the clock window ──
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 1, 'trip-1 shame must fire');
  // lastFiredAt is now 5 000 ms — only 5 s have elapsed since shame

  // ── stopDrive called immediately after (e.g. driver arrives at destination) ──
  resetState(state, clock);
  assert.strictEqual(state.lastFiredAt, -Infinity,
    'lastFiredAt must be reset to -Infinity so the trip-1 cooldown cannot carry over');

  // ── Trip 2: speed immediately over limit, timer runs for 5 s ──
  // Without the reset, now (5 000 ms) - lastFiredAt (5 000 ms) = 0 < 60 000,
  // so shame would be suppressed.  With the reset it must fire.
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 1,
    'trip-2 shame must fire — trip-1 cooldown must not bleed into trip-2');
});

test('trip-2 reset: a mid-timer stopDrive leaves no pending timer at the start of trip-2', () => {
  const clock = new FakeClock();
  const state = makeState();

  // ── Trip 1: driver starts speeding but trip ends mid-timer (2 s in) ──
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.ok(state.timerHandle !== null, 'timer must be pending during trip-1 speeding');

  clock.tick(2_000);
  // stopDrive fires before the 5-second window closes
  resetState(state, clock);

  assert.strictEqual(state.timerHandle,  null,  'timerHandle must be null after mid-trip stopDrive');
  assert.strictEqual(state.firedThisRun, false, 'firedThisRun must be false after mid-trip stopDrive');

  // ── Remaining time from the original timer passes — shame must NOT fire ──
  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 0,
    'cancelled trip-1 timer must not fire after reset — trip-2 starts with a clean slate');

  // ── Trip 2: driver speeds from scratch — must get a fresh 5-second window ──
  handleSpeedUpdate(state, clock, { currentSpeedMph: 50, speedLimitMph: 35, driveMode: 'gps', travelMode: 'driving' });
  assert.ok(state.timerHandle !== null, 'trip-2 must get a fresh timer — no stale carry-over');

  clock.tick(5_000);
  assert.strictEqual(state.shameCount, 1, 'trip-2 shame must fire after a full 5-second window');
});
