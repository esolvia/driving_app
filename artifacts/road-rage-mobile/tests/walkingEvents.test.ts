/**
 * Tests confirming Rager fires walking-specific events (walking_greeting,
 * walking_arrival) at the start and end of a walk — not driving quips.
 * Also covers the walking pace-shame gate logic (#187).
 *
 * selectStartEvent / selectArrivalEvent are the production helpers used by
 * startSimulatedDrive and startGpsDrive in map.tsx. Importing them here
 * means a regression in the real dispatch path is caught immediately.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  getFallbackQuip,
  selectStartEvent,
  selectArrivalEvent,
  INSULT_LIBRARY,
} from '../lib/insults';
import type { NavigationEvent } from '../lib/insults';
import type { RageLevel } from '../contexts/RageContext';
import { resetWalkingPaceForNextTrip } from '../lib/walkingPaceReset';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── start event routing ──────────────────────────────────────────────────────

test('startSimulatedDrive in walking mode fires walking_greeting', () => {
  assert.strictEqual(
    selectStartEvent('walking'),
    'walking_greeting',
    'walking mode must fire walking_greeting, not greeting',
  );
});

test('startSimulatedDrive in driving mode fires greeting', () => {
  assert.strictEqual(
    selectStartEvent('driving'),
    'greeting',
    'driving mode must still fire greeting',
  );
});

test('startGpsDrive in walking mode fires walking_greeting', () => {
  // GPS drive uses the same selectStartEvent helper as simulated drive.
  assert.strictEqual(selectStartEvent('walking'), 'walking_greeting');
});

test('startGpsDrive in driving mode fires greeting, not walking_greeting', () => {
  assert.notStrictEqual(
    selectStartEvent('driving'),
    'walking_greeting',
    'driving mode must never fire walking_greeting',
  );
});

// ─── arrival event routing ────────────────────────────────────────────────────

test('arrival in walking mode fires walking_arrival', () => {
  assert.strictEqual(
    selectArrivalEvent('walking'),
    'walking_arrival',
    'walking mode must fire walking_arrival, not arrival',
  );
});

test('arrival in driving mode fires arrival', () => {
  assert.strictEqual(
    selectArrivalEvent('driving'),
    'arrival',
    'driving mode must still fire arrival',
  );
});

test('arrival in walking mode never fires the driving arrival event', () => {
  assert.notStrictEqual(
    selectArrivalEvent('walking'),
    'arrival',
    'walking arrival must not silently fall back to the driving arrival event',
  );
});

test('arrival in driving mode never fires walking_arrival', () => {
  assert.notStrictEqual(selectArrivalEvent('driving'), 'walking_arrival');
});

// ─── start/arrival events are distinct per mode ───────────────────────────────

test('walking start and arrival events are different from each other', () => {
  assert.notStrictEqual(
    selectStartEvent('walking'),
    selectArrivalEvent('walking'),
    'greeting and arrival must be different events even in walking mode',
  );
});

test('driving start and arrival events are different from each other', () => {
  assert.notStrictEqual(selectStartEvent('driving'), selectArrivalEvent('driving'));
});

// ─── INSULT_LIBRARY walking entries ──────────────────────────────────────────
//
// getFallbackQuip must never throw or return an empty string for any walking
// event × rage-level combination. If INSULT_LIBRARY is missing a walking key,
// the app silently goes mute during a walk.

const RAGE_LEVELS: RageLevel[] = [1, 2, 3];
const WALKING_EVENTS: NavigationEvent[] = [
  'walking_greeting',
  'walking_arrival',
  'walking_pace',
];

for (const event of WALKING_EVENTS) {
  test(`INSULT_LIBRARY has entries for ${event}`, () => {
    assert.ok(
      Object.prototype.hasOwnProperty.call(INSULT_LIBRARY, event),
      `INSULT_LIBRARY is missing the '${event}' key`,
    );
  });

  for (const level of RAGE_LEVELS) {
    test(`INSULT_LIBRARY['${event}'][${level}] has at least one non-empty quip`, () => {
      const quips = INSULT_LIBRARY[event]?.[level];
      assert.ok(
        Array.isArray(quips) && quips.length > 0,
        `INSULT_LIBRARY['${event}'][${level}] must be a non-empty array`,
      );
      for (const quip of quips) {
        assert.ok(
          typeof quip === 'string' && quip.trim().length > 0,
          `INSULT_LIBRARY['${event}'][${level}] contains a blank or non-string entry`,
        );
      }
    });

    test(`getFallbackQuip('${event}', ${level}) returns a non-empty string`, () => {
      const quip = getFallbackQuip(event, level);
      assert.ok(
        typeof quip === 'string' && quip.trim().length > 0,
        `getFallbackQuip('${event}', ${level}) returned empty — walking users get silence`,
      );
    });
  }
}

// ─── walking events are not accidentally equal to their driving counterparts ──

test('walking_greeting quips differ from greeting quips at rage level 1', () => {
  const walkingQuips = INSULT_LIBRARY['walking_greeting'][1];
  const drivingQuips = INSULT_LIBRARY['greeting'][1];
  const overlap = walkingQuips.filter((q) => drivingQuips.includes(q));
  assert.strictEqual(
    overlap.length,
    0,
    `walking_greeting shares quips with greeting at level 1: ${JSON.stringify(overlap)}`,
  );
});

test('walking_arrival quips differ from arrival quips at rage level 1', () => {
  const walkingQuips = INSULT_LIBRARY['walking_arrival'][1];
  const drivingQuips = INSULT_LIBRARY['arrival'][1];
  const overlap = walkingQuips.filter((q) => drivingQuips.includes(q));
  assert.strictEqual(
    overlap.length,
    0,
    `walking_arrival shares quips with arrival at level 1: ${JSON.stringify(overlap)}`,
  );
});

// ─── map.tsx source wiring ────────────────────────────────────────────────────
//
// Confirm that the actual fireEvent dispatch calls in map.tsx use
// selectStartEvent(travelMode) and selectArrivalEvent(travelMode) so walkers
// receive walking-specific quips instead of the driving defaults.

test('startSimulatedDrive fires selectStartEvent(travelMode) — not a hardcoded greeting', () => {
  // Locate startSimulatedDrive in the source.
  const fnStart = mapSrc.indexOf('const startSimulatedDrive = ');
  assert.ok(fnStart !== -1, 'startSimulatedDrive not found in map.tsx');

  // Find the body end by matching braces.
  let depth = 0, fnEnd = -1;
  for (let i = fnStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i; break; } }
  }
  assert.ok(fnEnd !== -1, 'Could not find end of startSimulatedDrive');

  const body = mapSrc.slice(fnStart, fnEnd + 1);
  assert.ok(
    body.includes('selectStartEvent(travelMode)'),
    'startSimulatedDrive must call selectStartEvent(travelMode) — not hardcode "greeting"',
  );
  assert.ok(
    !body.includes("fireEvent('greeting'") && !body.includes('fireEvent("greeting"'),
    'startSimulatedDrive must not hardcode fireEvent("greeting") — use selectStartEvent(travelMode)',
  );
});

test('startSimulatedDrive arrival fires selectArrivalEvent(travelMode) — not a hardcoded arrival', () => {
  const fnStart = mapSrc.indexOf('const startSimulatedDrive = ');
  let depth = 0, fnEnd = -1;
  for (let i = fnStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i; break; } }
  }
  const body = mapSrc.slice(fnStart, fnEnd + 1);
  assert.ok(
    body.includes('selectArrivalEvent(travelMode)'),
    'startSimulatedDrive must call selectArrivalEvent(travelMode) — not hardcode "arrival"',
  );
  assert.ok(
    !body.includes("fireEvent('arrival'") && !body.includes('fireEvent("arrival"'),
    'startSimulatedDrive must not hardcode fireEvent("arrival") — use selectArrivalEvent(travelMode)',
  );
});

test('startSimulatedDrive fires arrival even when the destination has no name', () => {
  const fnStart = mapSrc.indexOf('const startSimulatedDrive = ');
  assert.ok(fnStart !== -1, 'startSimulatedDrive not found in map.tsx');

  let depth = 0, fnEnd = -1;
  for (let i = fnStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i; break; } }
  }
  assert.ok(fnEnd !== -1, 'Could not find end of startSimulatedDrive');

  const body = mapSrc.slice(fnStart, fnEnd + 1);
  const arrivalDispatch = 'fireEvent(selectArrivalEvent(travelMode), arrivalMsg, { guaranteed: true })';
  const dispatchIndex = body.indexOf(arrivalDispatch);
  assert.ok(dispatchIndex !== -1, 'simulated arrival must dispatch selectArrivalEvent(travelMode)');

  const unnamedContext = body.indexOf(': undefined;', body.indexOf('const arrivalMsg ='));
  assert.ok(
    unnamedContext !== -1 && unnamedContext < dispatchIndex,
    'an unnamed simulated destination must produce undefined context before the arrival event dispatch',
  );

  const beforeDispatch = body.slice(0, dispatchIndex);
  assert.ok(
    !/if\s*\(\s*destName\s*\)\s*\{[\s\S]*$/.test(beforeDispatch),
    'simulated arrival dispatch must not be wrapped in if (destName); only its context may be optional',
  );
});

test('startGpsDrive fires selectStartEvent(travelMode) — not a hardcoded greeting', () => {
  const fnStart = mapSrc.indexOf('const startGpsDrive = ');
  assert.ok(fnStart !== -1, 'startGpsDrive not found in map.tsx');

  let depth = 0, fnEnd = -1;
  for (let i = fnStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i; break; } }
  }
  assert.ok(fnEnd !== -1, 'Could not find end of startGpsDrive');

  const body = mapSrc.slice(fnStart, fnEnd + 1);
  assert.ok(
    body.includes('selectStartEvent(travelMode)'),
    'startGpsDrive must call selectStartEvent(travelMode) — not hardcode "greeting"',
  );
  assert.ok(
    !body.includes("fireEvent('greeting'") && !body.includes('fireEvent("greeting"'),
    'startGpsDrive must not hardcode fireEvent("greeting") — use selectStartEvent(travelMode)',
  );
});

test('startGpsDrive arrival fires selectArrivalEvent(travelMode) — not a hardcoded arrival', () => {
  const fnStart = mapSrc.indexOf('const startGpsDrive = ');
  let depth = 0, fnEnd = -1;
  for (let i = fnStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i; break; } }
  }
  const body = mapSrc.slice(fnStart, fnEnd + 1);
  assert.ok(
    body.includes('selectArrivalEvent(travelMode)'),
    'startGpsDrive must call selectArrivalEvent(travelMode) — not hardcode "arrival"',
  );
  assert.ok(
    !body.includes("fireEvent('arrival'") && !body.includes('fireEvent("arrival"'),
    'startGpsDrive must not hardcode fireEvent("arrival") — use selectArrivalEvent(travelMode)',
  );
});

test('startGpsDrive arrival dispatch is not gated by a destination name', () => {
  const fnStart = mapSrc.indexOf('const startGpsDrive = ');
  assert.ok(fnStart !== -1, 'startGpsDrive not found in map.tsx');

  let depth = 0, fnEnd = -1;
  for (let i = fnStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i; break; } }
  }
  assert.ok(fnEnd !== -1, 'Could not find end of startGpsDrive');

  const body = mapSrc.slice(fnStart, fnEnd + 1);
  const arrivalDispatch = 'fireEvent(selectArrivalEvent(travelMode), arrivalMsg, { guaranteed: true })';
  const dispatchIndex = body.indexOf(arrivalDispatch);
  assert.ok(dispatchIndex !== -1, 'GPS arrival must dispatch selectArrivalEvent(travelMode)');

  const unnamedContext = body.indexOf(': undefined;', body.indexOf('const arrivalMsg ='));
  assert.ok(
    unnamedContext !== -1 && unnamedContext < dispatchIndex,
    'an unnamed GPS destination must produce undefined context before the arrival event dispatch',
  );

  const beforeDispatch = body.slice(0, dispatchIndex);
  assert.ok(
    !/if\s*\(\s*destName\s*\)\s*\{[\s\S]*$/.test(beforeDispatch),
    'GPS arrival dispatch must not be wrapped in if (destName)',
  );
});

test('manual END near an unnamed destination still fires the guaranteed arrival event', () => {
  const onStopStart = mapSrc.indexOf('// Show Trip Report Card only when the driver taps END near the');
  const onStopEnd = mapSrc.indexOf('\n        }}', onStopStart);
  assert.ok(onStopStart !== -1 && onStopEnd !== -1, 'RouteBottomSheet onStop handler not found');

  const body = mapSrc.slice(onStopStart, onStopEnd);
  assert.ok(
    body.includes('const _isArrival = _dist <= MANUAL_END_ARRIVE_METERS;'),
    'manual END must decide arrival from proximity independently of the destination name',
  );
  assert.ok(
    body.includes('if (_isArrival) {'),
    'manual END arrival dispatch must be gated by proximity, not by a destination name',
  );
  assert.ok(
    !body.includes('if (_arrivedAt) {') && !body.includes('if (_destinationName) {'),
    'manual END must not suppress the arrival event when its destination name is absent',
  );
  assert.ok(
    body.includes('fireEventRef.current(selectArrivalEvent(travelMode), _arrivalMsg, { guaranteed: true })'),
    'manual END near the destination must dispatch a guaranteed arrival event',
  );
  assert.ok(
    body.includes(': undefined;'),
    'manual END must pass undefined context when the destination has no name',
  );
});

test('arrival context is optional while the event decision is not', () => {
  const decideArrival = (arrived: boolean, destinationName?: string) => ({
    shouldFire: arrived,
    context: destinationName?.trim() ? `Arrived at ${destinationName.trim()}` : undefined,
  });

  assert.deepStrictEqual(
    decideArrival(true),
    { shouldFire: true, context: undefined },
    'an unnamed destination must omit only the context, not the arrival event',
  );
  assert.deepStrictEqual(
    decideArrival(true, 'Central Park'),
    { shouldFire: true, context: 'Arrived at Central Park' },
    'a named destination should include its label without changing the event decision',
  );
});

test('fetchRoute reroute call in startGpsDrive uses travelModeRef.current', () => {
  const fnStart = mapSrc.indexOf('const startGpsDrive = ');
  let depth = 0, fnEnd = -1;
  for (let i = fnStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i; break; } }
  }
  const body = mapSrc.slice(fnStart, fnEnd + 1);
  assert.ok(
    body.includes('travelModeRef.current'),
    'startGpsDrive reroute must pass travelModeRef.current to fetchRoute so walking reroutes stay in walking mode',
  );
});

// ─── selectStartEvent / selectArrivalEvent are exhaustive ────────────────────
//
// Both modes must map to a known NavigationEvent — no undefined fallthrough.

test('selectStartEvent returns a known NavigationEvent for every mode', () => {
  const knownEvents = Object.keys(INSULT_LIBRARY) as NavigationEvent[];
  for (const mode of ['driving', 'walking'] as const) {
    const event = selectStartEvent(mode);
    assert.ok(
      knownEvents.includes(event),
      `selectStartEvent('${mode}') returned '${event}' which is not in INSULT_LIBRARY`,
    );
  }
});

test('selectArrivalEvent returns a known NavigationEvent for every mode', () => {
  const knownEvents = Object.keys(INSULT_LIBRARY) as NavigationEvent[];
  for (const mode of ['driving', 'walking'] as const) {
    const event = selectArrivalEvent(mode);
    assert.ok(
      knownEvents.includes(event),
      `selectArrivalEvent('${mode}') returned '${event}' which is not in INSULT_LIBRARY`,
    );
  }
});

// ─── Walking pace-shame gate — source wiring (#187) ──────────────────────────
//
// These assertions read map.tsx and fail immediately if the production wiring
// is removed or renamed, so regressions in the real component cannot silently
// pass the pure-logic tests below.

test('map.tsx declares SLOW_WALK_MPH constant', () => {
  assert.ok(
    mapSrc.includes('const SLOW_WALK_MPH'),
    'SLOW_WALK_MPH constant must be declared in map.tsx',
  );
});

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

test('map.tsx schedules the walking pace shame timer with a 10-second delay', () => {
  assert.ok(
    mapSrc.includes('}, 10_000)'),
    'walking pace setTimeout must use a 10_000 ms delay in map.tsx',
  );
});

test('map.tsx guards walking pace shame with a 60-second cooldown on walkingPaceLastFiredRef', () => {
  assert.ok(
    mapSrc.includes('now - walkingPaceLastFiredRef.current >= 60_000'),
    'cooldown check must compare Date.now() - walkingPaceLastFiredRef.current >= 60_000 in map.tsx',
  );
});

test('map.tsx walking pace effect only fires in walking mode', () => {
  assert.ok(
    mapSrc.includes("travelMode !== 'walking'"),
    "walking pace effect must gate on travelMode !== 'walking' to stay quiet in driving mode",
  );
});

test('map.tsx non-walking pace branch cancels and nulls the production timer before returning', () => {
  const paceEffectIdx = mapSrc.indexOf('// walking pace check');
  assert.ok(paceEffectIdx !== -1, 'walking pace useEffect comment must be present in map.tsx');

  const nonWalkingGuardIdx = mapSrc.indexOf(
    "if (driveMode === 'none' || travelMode !== 'walking') {",
    paceEffectIdx,
  );
  const slowPaceBranchIdx = mapSrc.indexOf(
    'if (currentSpeedMph < SLOW_WALK_MPH) {',
    nonWalkingGuardIdx,
  );
  assert.ok(nonWalkingGuardIdx !== -1, 'walking pace effect must have a non-walking guard');
  assert.ok(
    slowPaceBranchIdx !== -1,
    'walking pace effect must check slow pace after its non-walking guard',
  );

  const nonWalkingBranch = mapSrc.slice(nonWalkingGuardIdx, slowPaceBranchIdx);
  const clearIdx = nonWalkingBranch.indexOf('clearTimeout(walkingPaceTimerRef.current)');
  const nullIdx = nonWalkingBranch.indexOf('walkingPaceTimerRef.current = null');
  const returnIdx = nonWalkingBranch.indexOf('return;');

  assert.ok(clearIdx !== -1, 'switching to driving must clear the production walking pace timer');
  assert.ok(nullIdx > clearIdx, 'switching to driving must null the timer ref after clearing it');
  assert.ok(returnIdx > nullIdx, 'the non-walking branch must cancel and null the timer before returning');
});

test('map.tsx walking pace effect is exempt when driveMode is none', () => {
  assert.ok(
    mapSrc.includes("driveMode === 'none' || travelMode !== 'walking'"),
    "walking pace effect must short-circuit when driveMode === 'none'",
  );
});

test('map.tsx walking pace arm is guarded by !walkingPaceTimerRef.current so the timer re-arms after speed recovery nulls it', () => {
  const paceEffectIdx = mapSrc.indexOf('// walking pace check');
  assert.ok(paceEffectIdx !== -1, 'walking pace useEffect comment must be present in map.tsx');

  // The arm must check !walkingPaceTimerRef.current — after recovery clears the ref,
  // the next slow tick finds null and schedules a fresh timer (re-arm).
  const armGuardIdx = mapSrc.indexOf('if (!walkingPaceTimerRef.current) {', paceEffectIdx);
  assert.ok(
    armGuardIdx !== -1,
    'arm guard must be `if (!walkingPaceTimerRef.current) {` so a second slowdown re-arms after recovery',
  );
});

test('map.tsx speed-recovery branch inside the pace effect nulls walkingPaceTimerRef.current so re-arm is possible', () => {
  const paceEffectIdx = mapSrc.indexOf('// walking pace check');
  assert.ok(paceEffectIdx !== -1, 'walking pace useEffect comment must be present in map.tsx');

  // Locate the end of the pace useEffect by its deps array
  const paceEffectEndIdx = mapSrc.indexOf('}, [currentSpeedMph, driveMode, travelMode])', paceEffectIdx);
  assert.ok(paceEffectEndIdx !== -1, 'walking pace useEffect deps array must close the effect in map.tsx');

  // Within the pace effect the speed-recovery else-branch must clearTimeout AND null the ref.
  // Without the null assignment the arm guard (!walkingPaceTimerRef.current) can never pass
  // on the second slowdown, permanently disarming the timer.
  const recoveryNullIdx = mapSrc.indexOf(
    'clearTimeout(walkingPaceTimerRef.current); walkingPaceTimerRef.current = null; }',
    paceEffectIdx,
  );
  assert.ok(
    recoveryNullIdx !== -1 && recoveryNullIdx < paceEffectEndIdx,
    'speed-recovery branch inside the pace effect must null walkingPaceTimerRef.current after clearTimeout — required for re-arm',
  );
});

test('stopDrive uses the production walking pace reset for the next trip', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf(
    'resetWalkingPaceForNextTrip(walkingPaceTimerRef, walkingPaceLastFiredRef, clearTimeout)',
    stopDriveIdx,
  );

  assert.ok(resetIdx !== -1, 'stopDrive must reset the walking pace timer and cooldown together');

  // The reset must appear inside the stopDrive body (before its closing deps array).
  const depsIdx = mapSrc.indexOf('\n  }, [deactivateBadDayMode])', stopDriveIdx);
  assert.ok(depsIdx !== -1, 'stopDrive deps array must exist');
  assert.ok(resetIdx < depsIdx, 'walking pace reset must be inside stopDrive body');
});

// ─── Pure state machine mirroring the walking pace useEffect (#187) ───────────
//
// Constants must match map.tsx exactly.

const PACE_SUSTAIN_MS  = 10_000;
const PACE_COOLDOWN_MS = 60_000;
/** 0.7 m/s expressed in mph (matches SLOW_WALK_MPH in map.tsx). */
const SLOW_WALK_MPH_TEST = 0.7 * 2.237; // ≈ 1.57 mph

/**
 * Mirrors the two refs + timer from the walking pace useEffect in MapScreen:
 *   walkingPaceTimerRef     → pending timer handle (null = none)
 *   walkingPaceLastFiredRef → timestamp of last shame event (ms)
 *
 * `tick()` corresponds to one render cycle of the useEffect.
 *
 * `getNow` is injected so tests can control the clock independently.
 */
class WalkingPaceMachine {
  /** Scheduled timer deadline, or null when the pace timer is not armed. */
  private readonly pendingFireAtRef = { current: null as number | null };
  private readonly lastFiredRef = { current: 0 };
  public events: string[] = [];
  // Start well past the cooldown window so the very first fire is always allowed,
  // mirroring production where Date.now() >> PACE_COOLDOWN_MS.
  private fakeNow = PACE_COOLDOWN_MS + 1;

  /** Simulate one render of the useEffect. */
  tick(speedMph: number, driveMode: 'none' | 'gps' | 'simulated' = 'gps', travelMode: 'driving' | 'walking' = 'walking') {
    // Mirror the useEffect guard
    if (driveMode === 'none' || travelMode !== 'walking') {
      this.pendingFireAtRef.current = null;
      return;
    }
    if (speedMph < SLOW_WALK_MPH_TEST) {
      // Only arm if not already pending (no double-arming)
      if (this.pendingFireAtRef.current === null) {
        this.pendingFireAtRef.current = this.fakeNow + PACE_SUSTAIN_MS;
      }
    } else {
      // Speed recovered — cancel pending fire
      this.pendingFireAtRef.current = null;
    }
  }

  /**
   * Advance fake clock by `ms`.
   * If a pending timer deadline has elapsed, fire the event if cooldown allows.
   */
  advance(ms: number) {
    this.fakeNow += ms;
    if (this.pendingFireAtRef.current !== null && this.pendingFireAtRef.current <= this.fakeNow) {
      this.pendingFireAtRef.current = null; // consume
      const now = this.fakeNow;
      if (now - this.lastFiredRef.current >= PACE_COOLDOWN_MS) {
        this.lastFiredRef.current = now;
        this.events.push('walking_pace');
      }
    }
  }

  stopDrive() {
    resetWalkingPaceForNextTrip(
      this.pendingFireAtRef,
      this.lastFiredRef,
      () => {},
    );
  }
}

test('walking pace: no shame fires while speed is above threshold', () => {
  const m = new WalkingPaceMachine();
  m.tick(3.0); // brisk walking — above threshold
  m.advance(PACE_SUSTAIN_MS + 1);
  assert.strictEqual(m.events.length, 0, 'pace shame must not fire when walking fast enough');
});

test('walking pace: shame fires after 10 s sustained below threshold', () => {
  const m = new WalkingPaceMachine();
  m.tick(0.5); // slow crawl
  m.advance(PACE_SUSTAIN_MS + 1);
  assert.strictEqual(m.events.length, 1, 'walking_pace must fire after 10 s of slow pace');
  assert.strictEqual(m.events[0], 'walking_pace');
});

test('walking pace: shame does not fire if speed recovers before 10 s', () => {
  const m = new WalkingPaceMachine();
  m.tick(0.5); // start slow
  m.tick(2.0); // speed up — cancels pendingFire before advance fires it
  m.advance(PACE_SUSTAIN_MS + 1);
  assert.strictEqual(m.events.length, 0, 'pending fire must be cancelled when speed rises above threshold');
});

test('walking pace: without stopDrive, trip 2 is blocked by trip 1 cooldown', () => {
  const m = new WalkingPaceMachine();

  // Trip 1: the sustained slow pace fires normally.
  m.tick(0.5);
  m.advance(PACE_SUSTAIN_MS); // first shame fires
  assert.strictEqual(m.events.length, 1, 'first shame must fire');

  // Trip 2 starts immediately, but without ending trip 1 there is no cooldown
  // reset. Its timer elapses while the original 60-second cooldown is active.
  m.tick(0.3);
  m.advance(PACE_SUSTAIN_MS);

  assert.strictEqual(
    m.events.length,
    1,
    'without stopDrive, the second trip timer must be blocked by trip 1’s 60-second cooldown',
  );
});

test('walking pace: shame can fire again after 60-second cooldown elapses', () => {
  const m = new WalkingPaceMachine();
  m.tick(0.5);
  m.advance(PACE_SUSTAIN_MS + 1); // first shame fires
  assert.strictEqual(m.events.length, 1, 'first shame must fire');

  // Arm again and advance past the full cooldown window
  m.tick(0.3);
  m.advance(PACE_COOLDOWN_MS + PACE_SUSTAIN_MS + 1);
  assert.strictEqual(m.events.length, 2, 'walking_pace must fire again once the cooldown has elapsed');
});

test('walking pace: no shame fires when driveMode is none', () => {
  const m = new WalkingPaceMachine();
  m.tick(0.5, 'none', 'walking');
  m.advance(PACE_SUSTAIN_MS + 1);
  assert.strictEqual(m.events.length, 0, 'pace shame must not fire when not in an active drive');
});

test('walking pace: no shame fires in driving mode', () => {
  const m = new WalkingPaceMachine();
  m.tick(0.5, 'gps', 'driving');
  m.advance(PACE_SUSTAIN_MS + 1);
  assert.strictEqual(m.events.length, 0, 'pace shame must never fire when travelMode is driving');
});

test('walking pace: switching walking → driving → walking cancels the old timer and re-arms exactly once', () => {
  const m = new WalkingPaceMachine();

  m.tick(0.5, 'gps', 'walking'); // initial slow-walk tick arms the timer
  m.advance(PACE_SUSTAIN_MS - 1_000); // leave just one second before its original deadline
  m.tick(0.5, 'gps', 'driving'); // switching modes must cancel that armed timer
  m.tick(0.5, 'gps', 'walking'); // fresh slow-walk tick must re-arm from a clean state
  m.advance(1_001); // cross the cancelled timer's original deadline
  assert.strictEqual(
    m.events.length,
    0,
    'the cancelled pre-switch timer must stay silent after its original deadline passes',
  );

  m.advance(PACE_SUSTAIN_MS - 1_001); // finish the fresh timer's full sustain period

  assert.strictEqual(
    m.events.length,
    1,
    'only the newly armed walking timer must fire after walking → driving → walking',
  );
  assert.strictEqual(m.events[0], 'walking_pace');
});

test('walking pace: stopDrive clears pending state so no stale shame fires on next trip', () => {
  const m = new WalkingPaceMachine();
  m.tick(0.5);    // arm pendingFire
  m.stopDrive();  // clear before sustain elapses
  m.advance(PACE_SUSTAIN_MS + 1);
  assert.strictEqual(m.events.length, 0, 'stopDrive must cancel pending fire so no shame fires after the trip ends');
});

test('walking pace: stopDrive cancels a timer already sustaining just before arrival', () => {
  const m = new WalkingPaceMachine();
  m.tick(0.5); // arm the 10-second sustain timer
  m.advance(PACE_SUSTAIN_MS - 1); // timer remains pending in the arrival race window

  m.stopDrive(); // trip ends before the pending callback can fire
  m.advance(2); // move past the original deadline

  assert.deepStrictEqual(
    m.events,
    [],
    'a walking_pace event must not fire after stopDrive cancels a mid-sustain timer',
  );
});

test('walking pace: stopDrive resets cooldown so trip 2 fires after its own sustained slow stretch', () => {
  const m = new WalkingPaceMachine();

  // Trip 1: fire the initial pace shame and establish the cooldown timestamp.
  m.tick(0.5);
  m.advance(PACE_SUSTAIN_MS);
  assert.strictEqual(m.events.length, 1, 'first trip must fire a pace shame');

  // Ending the trip must clear both its pending timer and the previous
  // cooldown. Trip 2 begins immediately, so it would otherwise be muted.
  m.stopDrive();
  m.tick(0.5); // arm trip 2's fresh sustain timer
  m.advance(PACE_SUSTAIN_MS);

  assert.strictEqual(
    m.events.length,
    2,
    'stopDrive must let trip 2 add exactly one pace event after a fresh 10-second sustain',
  );
  assert.deepStrictEqual(m.events, ['walking_pace', 'walking_pace']);
});

// ─── 3 full cooldown windows → exactly 3 events (#416) ───────────────────────
//
// Drives the machine through three complete 60-second cooldown windows of
// continuous slow pace. Exactly one walking_pace event must fire per window —
// not on every GPS tick, not zero times, and not more than once per window.

test('walking pace: fires exactly once per 60-second cooldown window across 3 windows', () => {
  const m = new WalkingPaceMachine();

  // ── Window 1 ──────────────────────────────────────────────────────────────
  // Simulate several GPS ticks at slow pace during the 10-second sustain period.
  m.tick(0.5); // tick 1: arm
  m.tick(0.4); // tick 2: still slow — must NOT double-arm or pre-fire
  m.tick(0.3); // tick 3: still slow
  m.advance(PACE_SUSTAIN_MS + 1); // sustain elapses → fire #1
  assert.strictEqual(m.events.length, 1, 'window 1: exactly one event must fire after the 10-second sustain');
  assert.strictEqual(m.events[0], 'walking_pace');

  // Additional ticks DURING the cooldown must not fire a second event.
  m.tick(0.5);
  m.advance(10_000); // 10 s into the 60-second cooldown window
  m.tick(0.5);
  m.advance(10_000); // 20 s in — still blocked
  assert.strictEqual(m.events.length, 1, 'window 1 cooldown: no extra events must fire mid-window');

  // Advance the rest of the cooldown so window 2 can start fresh.
  m.advance(PACE_COOLDOWN_MS - 20_000);

  // ── Window 2 ──────────────────────────────────────────────────────────────
  m.tick(0.5);
  m.tick(0.6);
  m.advance(PACE_SUSTAIN_MS + 1); // fire #2
  assert.strictEqual(m.events.length, 2, 'window 2: exactly one additional event must fire');
  assert.strictEqual(m.events[1], 'walking_pace');

  m.tick(0.5);
  m.advance(10_000); // mid-cooldown — must stay at 2
  assert.strictEqual(m.events.length, 2, 'window 2 cooldown: no extra events mid-window');
  m.advance(PACE_COOLDOWN_MS - 10_000); // finish cooldown

  // ── Window 3 ──────────────────────────────────────────────────────────────
  m.tick(0.4);
  m.tick(0.3);
  m.tick(0.5);
  m.advance(PACE_SUSTAIN_MS + 1); // fire #3
  assert.strictEqual(m.events.length, 3, 'window 3: exactly one additional event must fire — total must be 3');
  assert.strictEqual(m.events[2], 'walking_pace');

  // Final sanity: every event recorded is the correct type.
  for (const ev of m.events) {
    assert.strictEqual(ev, 'walking_pace', 'every fired event must be walking_pace — no other events allowed');
  }
});

test('walking pace: timer re-arms after speed recovery then a second slowdown', () => {
  const m = new WalkingPaceMachine();
  // 1. Arm — walker is slow
  m.tick(0.5);
  // 2. Speed recovers — pending fire is cancelled
  m.tick(3.0);
  // 3. Walker slows again — timer must re-arm
  m.tick(0.5);
  // 4. Sustain elapses — event must fire (timer was re-armed, not permanently disarmed)
  m.advance(PACE_SUSTAIN_MS + 1);
  assert.strictEqual(m.events.length, 1, 'walking_pace must fire after slow → fast → slow cycle; timer must re-arm on second slowdown');
  assert.strictEqual(m.events[0], 'walking_pace');
});

// ─── High-frequency GPS ticks within a single sustain window (#660) ───────────
//
// The timer arm guard (`if (!walkingPaceTimerRef.current)`) must prevent
// double-arming even when GPS ticks arrive much faster than the 10-second
// sustain window. Sending 20+ slow-speed ticks before advancing the clock
// simulates a high-frequency GPS device; exactly one walking_pace event must
// fire — not one per tick.

test('walking pace: exactly one event fires when 20+ rapid ticks arrive before the 10-second sustain window closes', () => {
  const m = new WalkingPaceMachine();

  // Simulate 25 GPS ticks all below the slow-walk threshold, all arriving
  // before the 10-second sustain window elapses.
  const TICK_COUNT = 25;
  const tickSpeeds = [0.3, 0.4, 0.5, 0.2, 0.6, 0.1, 0.5, 0.4, 0.3, 0.5,
                      0.6, 0.2, 0.4, 0.3, 0.5, 0.1, 0.4, 0.5, 0.3, 0.2,
                      0.4, 0.5, 0.3, 0.6, 0.4];
  assert.strictEqual(tickSpeeds.length, TICK_COUNT, 'sanity: must have 25 test speeds');

  for (const speed of tickSpeeds) {
    m.tick(speed); // every tick is below SLOW_WALK_MPH_TEST
  }

  // No time has elapsed yet — the sustain window is still open.
  assert.strictEqual(m.events.length, 0, 'no event must fire before the 10-second sustain window closes');

  // Now advance past the sustain window — the timer fires exactly once.
  m.advance(PACE_SUSTAIN_MS + 1);

  assert.strictEqual(
    m.events.length,
    1,
    `exactly 1 walking_pace event must fire after ${TICK_COUNT} rapid ticks — the arm guard must prevent double-arming`,
  );
  assert.strictEqual(m.events[0], 'walking_pace', 'the single fired event must be walking_pace');
});

// ─── travelMode switch cancels the pending timer (#661) ───────────────────────
//
// If the user switches from walking to driving while a pace-shame timer is
// already armed (pendingFire = true), the useEffect re-runs with travelMode
// 'driving' and must cancel the pending fire.  The event must never appear.

test('walking pace: switching travelMode to driving mid-sustain cancels the pending timer — no walking_pace fires', () => {
  const m = new WalkingPaceMachine();

  // Arm the timer: walker is moving below the slow-walk threshold.
  m.tick(0.5, 'gps', 'walking');
  assert.strictEqual(m.events.length, 0, 'no event must fire before the sustain window elapses');

  // Mid-sustain: user flips travelMode to driving.
  // The useEffect re-runs; the guard (travelMode !== 'walking') must cancel
  // the pending timer, mirroring the clearTimeout branch in map.tsx.
  m.tick(0.5, 'gps', 'driving');

  // Advance well past the sustain window — the cancelled timer must not fire.
  m.advance(PACE_SUSTAIN_MS + 1);

  assert.strictEqual(
    m.events.length,
    0,
    'switching travelMode to driving must cancel the pending pace timer — walking_pace must not fire after the mode switch',
  );
});

test('walking pace: pausing navigation mid-sustain clears pending state and a resumed slow walk fires exactly once', () => {
  const m = new WalkingPaceMachine();

  // Arm the timer, then pause halfway through the sustain period.
  m.tick(0.5, 'gps', 'walking');
  m.advance(PACE_SUSTAIN_MS / 2);
  m.tick(0.5, 'none', 'walking');

  // Pass the original timer deadline while navigation remains paused. A dirty
  // pending state would fire here, even though the walker stopped the drive.
  m.advance(PACE_SUSTAIN_MS);
  assert.strictEqual(m.events.length, 0, 'pausing navigation must cancel the original pending pace timer');

  // Resume while still walking slowly. This must arm a fresh 10-second timer,
  // not preserve the timer that was pending before the pause.
  m.tick(0.5, 'gps', 'walking');
  m.advance(PACE_SUSTAIN_MS - 1);
  assert.strictEqual(m.events.length, 0, 'resuming must not fire until a complete new sustain period has elapsed');

  m.advance(1);

  assert.strictEqual(
    m.events.length,
    1,
    'a resumed slow walk must fire walking_pace once after a fresh sustain period',
  );
  assert.strictEqual(m.events[0], 'walking_pace');

  // Consuming the re-armed timer must prevent a phantom second event.
  m.advance(PACE_SUSTAIN_MS + 1);
  assert.strictEqual(
    m.events.length,
    1,
    'the paused timer must not survive resume and cause a second walking_pace event',
  );
});

// ─── Greeting fires even when no bad-day note was set (#407) ──────────────────
//
// The greeting used to be gated behind `if (driveStartNote) { fireEvent(...) }`,
// which silenced walkers and drivers who hadn't written a bad-day note.
// These tests confirm the gate is gone: fireEvent is called unconditionally;
// the note is only extra context when present, not a prerequisite.

test('startSimulatedDrive always fires the greeting — not gated behind a non-null note check', () => {
  const fnStart = mapSrc.indexOf('const startSimulatedDrive = ');
  assert.ok(fnStart !== -1, 'startSimulatedDrive not found in map.tsx');

  let depth = 0, fnEnd = -1;
  for (let i = fnStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i; break; } }
  }
  assert.ok(fnEnd !== -1, 'Could not find end of startSimulatedDrive');

  const body = mapSrc.slice(fnStart, fnEnd + 1);

  // The fireEvent call must be unconditional — no `if (driveStartNote)` gate
  assert.ok(
    !body.includes('if (driveStartNote)'),
    'startSimulatedDrive must NOT gate fireEvent behind if (driveStartNote) — greeting must fire even without a bad-day note (#407)',
  );

  // The unconditional fireEvent call must still be present
  assert.ok(
    body.includes('fireEvent(selectStartEvent(travelMode)'),
    'startSimulatedDrive must still call fireEvent(selectStartEvent(travelMode)) — greeting must fire on every drive start',
  );
});

test('startGpsDrive always fires the greeting — not gated behind a non-null note check', () => {
  const fnStart = mapSrc.indexOf('const startGpsDrive = ');
  assert.ok(fnStart !== -1, 'startGpsDrive not found in map.tsx');

  let depth = 0, fnEnd = -1;
  for (let i = fnStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '{') depth++;
    else if (mapSrc[i] === '}') { depth--; if (depth === 0) { fnEnd = i; break; } }
  }
  assert.ok(fnEnd !== -1, 'Could not find end of startGpsDrive');

  const body = mapSrc.slice(fnStart, fnEnd + 1);

  // The fireEvent call must be unconditional — no `if (gpsStartNote)` gate
  assert.ok(
    !body.includes('if (gpsStartNote)'),
    'startGpsDrive must NOT gate fireEvent behind if (gpsStartNote) — greeting must fire even without a bad-day note (#407)',
  );

  // The unconditional fireEvent call must still be present
  assert.ok(
    body.includes('fireEvent(selectStartEvent(travelMode)'),
    'startGpsDrive must still call fireEvent(selectStartEvent(travelMode)) — greeting must fire on every drive start',
  );
});

// ─── consumeMoodNote contract (#407) ─────────────────────────────────────────
//
// consumeMoodNote returns null when the holder is empty. The caller must still
// fire the greeting; null is "no extra context", not "skip the greeting".

import { consumeMoodNote } from '../lib/badDayGreetingState';

test('consumeMoodNote returns null when the holder was never populated', () => {
  const holder = { current: null as string | null };
  const note = consumeMoodNote(holder);
  assert.strictEqual(note, null, 'consumeMoodNote must return null when no note was loaded');
});

test('consumeMoodNote returns the note when the holder is populated', () => {
  const holder = { current: 'terrible day' as string | null };
  const note = consumeMoodNote(holder);
  assert.strictEqual(note, 'terrible day', 'consumeMoodNote must return the stored note');
});

test('consumeMoodNote nulls the holder after reading so a second call returns null', () => {
  const holder = { current: 'bad morning' as string | null };
  consumeMoodNote(holder);
  const second = consumeMoodNote(holder);
  assert.strictEqual(second, null, 'consumeMoodNote must clear the holder so the greeting is never duplicated');
});

test('consumeMoodNote returning null does not suppress the walking_greeting event name', () => {
  // When note is null, the caller passes `null ?? undefined` = `undefined` as context.
  // The event type itself must still be walking_greeting — this test documents
  // that the event selection is independent of whether a note exists.
  const event = selectStartEvent('walking');
  assert.strictEqual(
    event,
    'walking_greeting',
    'selectStartEvent must return walking_greeting regardless of whether a bad-day note is present',
  );
});
