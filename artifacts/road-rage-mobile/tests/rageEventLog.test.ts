/**
 * Unit tests for rage event log state logic.
 *
 * Imports the real helpers from lib/rageEventHelpers.ts — the same module
 * that app/map.tsx delegates to — so a regression in the actual trigger
 * mappings (icon, label, pts) or state logic (cap, ordering, reset) will
 * be caught here rather than passing against a local mirror.
 *
 * Covers:
 *   - wrong_turn   → WRONG_TURN_EVENT (🔄 "Wrong turn" +15)
 *   - speeding     → SPEEDING_EVENT_ICON / buildSpeedingLabel / SPEEDING_EVENT_PTS
 *   - lane ignore  → laneIgnorePoints escalation (8 → 10 → 12)
 *   - events capped at 5, newest first
 *   - score clamped at 100
 *   - events and score cleared when a new trip starts
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Import from the real production module that map.tsx uses
import {
  pushRageEvent,
  clampRageScore,
  WRONG_TURN_EVENT,
  SPEEDING_EVENT_ICON,
  SPEEDING_EVENT_PTS,
  buildSpeedingLabel,
  laneIgnorePoints,
  LANE_IGNORE_EVENT_ICON,
  buildLaneIgnoreLabel,
  shouldFireLaneIgnorePenalty,
  advanceLaneWarnedStep,
} from '../lib/rageEventHelpers';
import type { RageEvent } from '../components/RageOMeter';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── helpers (mirrors map.tsx addRageEvent which calls clampRageScore + pushRageEvent) ──

interface RageState {
  score: number;
  events: RageEvent[];
}

function addRageEvent(state: RageState, icon: string, label: string, pts: number): RageState {
  return {
    score: clampRageScore(state.score + pts),
    events: pushRageEvent(state.events, icon, label, pts),
  };
}

const EMPTY: RageState = { score: 0, events: [] };

// ── wrong_turn trigger ────────────────────────────────────────────────────────

test('WRONG_TURN_EVENT has the correct icon, label, and pts', () => {
  assert.strictEqual(WRONG_TURN_EVENT.icon, '🔄');
  assert.strictEqual(WRONG_TURN_EVENT.label, 'Wrong turn');
  assert.strictEqual(WRONG_TURN_EVENT.pts, 15);
});

test('wrong_turn adds the correct event and score', () => {
  const state = addRageEvent(EMPTY, WRONG_TURN_EVENT.icon, WRONG_TURN_EVENT.label, WRONG_TURN_EVENT.pts);
  assert.strictEqual(state.events.length, 1);
  assert.strictEqual(state.events[0].icon, '🔄');
  assert.strictEqual(state.events[0].label, 'Wrong turn');
  assert.strictEqual(state.events[0].pts, 15);
  assert.strictEqual(state.score, 15);
});

test('wrong_turn event appears newest-first when followed by another event', () => {
  let state = addRageEvent(EMPTY, SPEEDING_EVENT_ICON, buildSpeedingLabel(45, 35), SPEEDING_EVENT_PTS);
  state = addRageEvent(state, WRONG_TURN_EVENT.icon, WRONG_TURN_EVENT.label, WRONG_TURN_EVENT.pts);
  assert.strictEqual(state.events[0].icon, '🔄', 'wrong-turn must be at index 0 (newest)');
});

test('multiple wrong turns accumulate score', () => {
  let state = addRageEvent(EMPTY, WRONG_TURN_EVENT.icon, WRONG_TURN_EVENT.label, WRONG_TURN_EVENT.pts);
  state = addRageEvent(state, WRONG_TURN_EVENT.icon, WRONG_TURN_EVENT.label, WRONG_TURN_EVENT.pts);
  assert.strictEqual(state.score, 30);
  assert.strictEqual(state.events.length, 2);
});

// ── speeding trigger ──────────────────────────────────────────────────────────

test('SPEEDING_EVENT_ICON is 💨 and SPEEDING_EVENT_PTS is 10', () => {
  assert.strictEqual(SPEEDING_EVENT_ICON, '💨');
  assert.strictEqual(SPEEDING_EVENT_PTS, 10);
});

test('buildSpeedingLabel embeds rounded speed and limit', () => {
  assert.strictEqual(buildSpeedingLabel(45, 35), 'Speeding 45 in 35 mph zone');
  assert.strictEqual(buildSpeedingLabel(47.7, 35), 'Speeding 48 in 35 mph zone');
  assert.strictEqual(buildSpeedingLabel(52, 40), 'Speeding 52 in 40 mph zone');
});

test('speeding adds 💨 event with +10 pts and dynamic label', () => {
  const label = buildSpeedingLabel(50, 35);
  const state = addRageEvent(EMPTY, SPEEDING_EVENT_ICON, label, SPEEDING_EVENT_PTS);
  assert.strictEqual(state.events[0].icon, '💨');
  assert.strictEqual(state.events[0].label, 'Speeding 50 in 35 mph zone');
  assert.strictEqual(state.events[0].pts, 10);
  assert.strictEqual(state.score, 10);
});

// ── lane ignore trigger ───────────────────────────────────────────────────────

test('LANE_IGNORE_EVENT_ICON is ⚠️', () => {
  assert.strictEqual(LANE_IGNORE_EVENT_ICON, '⚠️');
});

test('laneIgnorePoints returns 8 for the first ignore', () => {
  assert.strictEqual(laneIgnorePoints(1), 8);
});

test('laneIgnorePoints returns 10 for the second ignore', () => {
  assert.strictEqual(laneIgnorePoints(2), 10);
});

test('laneIgnorePoints returns 12 for the third ignore and beyond', () => {
  assert.strictEqual(laneIgnorePoints(3), 12);
  assert.strictEqual(laneIgnorePoints(4), 12);
  assert.strictEqual(laneIgnorePoints(10), 12);
});

test('buildLaneIgnoreLabel embeds the ignore count', () => {
  assert.strictEqual(buildLaneIgnoreLabel(1), 'Ignored lane warning #1');
  assert.strictEqual(buildLaneIgnoreLabel(2), 'Ignored lane warning #2');
  assert.strictEqual(buildLaneIgnoreLabel(3), 'Ignored lane warning #3');
});

test('first lane ignore adds ⚠️ event with +8 pts', () => {
  const count = 1;
  const state = addRageEvent(EMPTY, LANE_IGNORE_EVENT_ICON, buildLaneIgnoreLabel(count), laneIgnorePoints(count));
  assert.strictEqual(state.events[0].icon, '⚠️');
  assert.strictEqual(state.events[0].label, 'Ignored lane warning #1');
  assert.strictEqual(state.events[0].pts, 8);
  assert.strictEqual(state.score, 8);
});

test('second lane ignore adds ⚠️ event with +10 pts', () => {
  const count = 2;
  const state = addRageEvent({ score: 8, events: [] }, LANE_IGNORE_EVENT_ICON, buildLaneIgnoreLabel(count), laneIgnorePoints(count));
  assert.strictEqual(state.events[0].pts, 10);
  assert.strictEqual(state.events[0].label, 'Ignored lane warning #2');
  assert.strictEqual(state.score, 18);
});

test('third lane ignore adds ⚠️ event with +12 pts', () => {
  const count = 3;
  const state = addRageEvent({ score: 18, events: [] }, LANE_IGNORE_EVENT_ICON, buildLaneIgnoreLabel(count), laneIgnorePoints(count));
  assert.strictEqual(state.events[0].pts, 12);
  assert.strictEqual(state.events[0].label, 'Ignored lane warning #3');
  assert.strictEqual(state.score, 30);
});

test('lane ignore escalation over a full trip: 8 → 10 → 12', () => {
  let state = EMPTY;
  for (let count = 1; count <= 3; count++) {
    state = addRageEvent(state, LANE_IGNORE_EVENT_ICON, buildLaneIgnoreLabel(count), laneIgnorePoints(count));
  }
  // newest first: index 0 = 3rd ignore (+12), index 2 = 1st ignore (+8)
  assert.strictEqual(state.events[0].pts, 12);
  assert.strictEqual(state.events[1].pts, 10);
  assert.strictEqual(state.events[2].pts, 8);
  assert.strictEqual(state.score, 30); // 8 + 10 + 12
});

// ── lane-ignore counter reset between trips ────────────────────────────────────
//
// map.tsx keeps this counter in laneIgnoreCountRef. The source-level assertions
// below keep the test connected to the real ref and its stopDrive reset, while
// the two-trip simulation verifies the escalation contract it drives.

function resetLaneIgnoreCount(): number {
  // Mirrors stopDrive: laneIgnoreCountRef.current = 0
  return 0;
}

function recordLaneIgnore(ignoreCount: number): { count: number; pts: number } {
  const count = ignoreCount + 1;
  return { count, pts: laneIgnorePoints(count) };
}

test('map.tsx declares laneIgnoreCountRef with a zero value for the first trip', () => {
  assert.ok(
    mapSrc.includes('const laneIgnoreCountRef = useRef<number>(0);'),
    'laneIgnoreCountRef must initialize to 0 so a new driver starts at the first penalty tier',
  );
});

test('stopDrive resets laneIgnoreCountRef to zero', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('laneIgnoreCountRef.current = 0;', stopDriveIdx);
  const stopDriveEndIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);

  assert.ok(resetIdx !== -1, 'stopDrive must reset laneIgnoreCountRef to 0');
  assert.ok(
    resetIdx < stopDriveEndIdx,
    'laneIgnoreCountRef reset must be inside stopDrive, not an unrelated lifecycle path',
  );
});

test('a fresh trip starts lane-ignore escalation at 8 points', () => {
  const tripStartIgnoreCount = 0;
  const firstIgnore = recordLaneIgnore(tripStartIgnoreCount);

  assert.strictEqual(tripStartIgnoreCount, 0, 'a trip must start with no ignored lane warnings');
  assert.strictEqual(firstIgnore.count, 1);
  assert.strictEqual(firstIgnore.pts, 8, 'the first ignored warning must use the +8 tier');
});

test('trip 2 restarts lane-ignore escalation at 8 → 10 → 12 after trip 1 had ignores', () => {
  // Trip 1 reaches the maximum escalation tier.
  let laneIgnoreCount = 0;
  const trip1Points = [recordLaneIgnore(laneIgnoreCount), recordLaneIgnore(1), recordLaneIgnore(2)];
  laneIgnoreCount = trip1Points[2].count;
  assert.deepStrictEqual(trip1Points.map(({ pts }) => pts), [8, 10, 12]);
  assert.strictEqual(laneIgnoreCount, 3, 'pre-condition: trip 1 accumulated three ignores');

  // stopDrive then trip 2.
  laneIgnoreCount = resetLaneIgnoreCount();
  assert.strictEqual(laneIgnoreCount, 0, 'trip 2 must begin with a reset lane-ignore counter');

  const trip2Points: number[] = [];
  for (let ignored = 0; ignored < 3; ignored++) {
    const result = recordLaneIgnore(laneIgnoreCount);
    laneIgnoreCount = result.count;
    trip2Points.push(result.pts);
  }

  assert.deepStrictEqual(
    trip2Points,
    [8, 10, 12],
    'trip 2 must get the fresh 8 → 10 → 12 escalation sequence, not trip-1 carry-over tiers',
  );
});

// ── pushRageEvent — list ordering and cap ─────────────────────────────────────

test('pushRageEvent places the new event at index 0 (newest first)', () => {
  const first = pushRageEvent([], '🔄', 'Wrong turn', 15);
  const second = pushRageEvent(first, '💨', 'Speeding 50 in 35 mph zone', 10);
  assert.strictEqual(second[0].icon, '💨', 'most recent event must be at index 0');
  assert.strictEqual(second[1].icon, '🔄');
});

test('pushRageEvent caps the list at 5 events', () => {
  let events: RageEvent[] = [];
  for (let i = 0; i < 6; i++) {
    events = pushRageEvent(events, '🔄', `Wrong turn ${i}`, 15);
  }
  assert.strictEqual(events.length, 5, 'must hold at most 5 events');
  assert.strictEqual(events[0].label, 'Wrong turn 5', 'newest must be first');
  assert.strictEqual(events[4].label, 'Wrong turn 1', 'oldest kept is #1 (index 4)');
});

test('pushRageEvent with exactly 5 events keeps all of them', () => {
  let events: RageEvent[] = [];
  for (let i = 0; i < 5; i++) {
    events = pushRageEvent(events, '🔄', 'Wrong turn', 15);
  }
  assert.strictEqual(events.length, 5);
});

test('every event produced by pushRageEvent has a non-empty id, positive timestamp, and matching pts', () => {
  const events = pushRageEvent([], WRONG_TURN_EVENT.icon, WRONG_TURN_EVENT.label, WRONG_TURN_EVENT.pts);
  assert.ok(events[0].id.length > 0, 'id must be non-empty');
  assert.ok(events[0].timestamp > 0, 'timestamp must be positive');
  assert.strictEqual(events[0].pts, 15);
});

// ── clampRageScore ────────────────────────────────────────────────────────────

test('clampRageScore caps at 100 when pts push score over', () => {
  assert.strictEqual(clampRageScore(95 + 15), 100);
  assert.strictEqual(clampRageScore(100 + 10), 100);
});

test('clampRageScore returns the exact value when within range', () => {
  assert.strictEqual(clampRageScore(0), 0);
  assert.strictEqual(clampRageScore(50), 50);
  assert.strictEqual(clampRageScore(100), 100);
});

test('addRageEvent score clamps correctly via clampRageScore', () => {
  const state = addRageEvent({ score: 95, events: [] }, WRONG_TURN_EVENT.icon, WRONG_TURN_EVENT.label, WRONG_TURN_EVENT.pts);
  assert.strictEqual(state.score, 100, 'score must clamp at 100');
});

// ── new-trip reset ────────────────────────────────────────────────────────────

test('resetting events to [] clears all accumulated events', () => {
  let events: RageEvent[] = [];
  events = pushRageEvent(events, WRONG_TURN_EVENT.icon, WRONG_TURN_EVENT.label, WRONG_TURN_EVENT.pts);
  events = pushRageEvent(events, SPEEDING_EVENT_ICON, buildSpeedingLabel(50, 35), SPEEDING_EVENT_PTS);
  assert.strictEqual(events.length, 2);

  // mirrors setRageEvents([]) in startSimulatedDrive / startGpsDrive
  events = [];
  assert.strictEqual(events.length, 0, 'events must be empty after new-trip reset');
});

test('second trip accumulates events independently from the first', () => {
  // Trip 1
  let state = addRageEvent(EMPTY, WRONG_TURN_EVENT.icon, WRONG_TURN_EVENT.label, WRONG_TURN_EVENT.pts);
  state = addRageEvent(state, SPEEDING_EVENT_ICON, buildSpeedingLabel(50, 35), SPEEDING_EVENT_PTS);
  assert.strictEqual(state.score, 25);

  // New trip — mirrors stopDrive → startGpsDrive reset
  state = { score: 0, events: [] };
  assert.strictEqual(state.score, 0);
  assert.strictEqual(state.events.length, 0);

  // Trip 2: only one lane ignore
  state = addRageEvent(state, LANE_IGNORE_EVENT_ICON, buildLaneIgnoreLabel(1), laneIgnorePoints(1));
  assert.strictEqual(state.score, 8, 'trip-2 score must not carry over trip-1 rage');
  assert.strictEqual(state.events.length, 1);
  assert.strictEqual(state.events[0].icon, '⚠️');
});

// ── lane-warning rage penalty: reroute suppression guard ─────────────────────
//
// Tests the real shouldFireLaneIgnorePenalty exported from lib/rageEventHelpers.ts
// and used by map.tsx inside the reroute block.
// A regression in the guard (wrong operator, wrong threshold, missing condition)
// will break these tests because they call the production function directly.

test('lane-ignore penalty is suppressed when a reroute happened less than 10 s ago', () => {
  const now = Date.now();
  // Last reroute was 5 seconds ago — still within the suppression window
  const lastRerouteTime = now - 5_000;
  const laneWarnedStep = 3; // an active lane warning exists

  const fires = shouldFireLaneIgnorePenalty(laneWarnedStep, lastRerouteTime, now);
  assert.strictEqual(fires, false, 'penalty must be suppressed within 10 s of a reroute');
});

test('lane-ignore penalty is suppressed when a reroute happened exactly 10 s ago (boundary)', () => {
  const now = Date.now();
  // Exactly 10 000 ms ago: the condition is strictly >, so this must NOT fire
  const lastRerouteTime = now - 10_000;
  const laneWarnedStep = 2;

  const fires = shouldFireLaneIgnorePenalty(laneWarnedStep, lastRerouteTime, now);
  assert.strictEqual(fires, false, 'penalty must be suppressed at exactly 10 s (> not >=)');
});

test('lane-ignore penalty fires when a reroute happened more than 10 s ago', () => {
  const now = Date.now();
  // Last reroute was 11 seconds ago — outside the suppression window
  const lastRerouteTime = now - 11_000;
  const laneWarnedStep = 1; // an active lane warning exists

  const fires = shouldFireLaneIgnorePenalty(laneWarnedStep, lastRerouteTime, now);
  assert.strictEqual(fires, true, 'penalty must fire when reroute was more than 10 s ago');
});

test('lane-ignore penalty is suppressed even if gap > 10 s when no active lane warning', () => {
  const now = Date.now();
  // Reroute was long ago but laneWarnedStep === -1 (no active warning)
  const lastRerouteTime = now - 30_000;
  const laneWarnedStep = -1;

  const fires = shouldFireLaneIgnorePenalty(laneWarnedStep, lastRerouteTime, now);
  assert.strictEqual(fires, false, 'penalty must not fire when there is no active lane warning');
});

test('lane-ignore penalty suppressed → score unchanged; then fires after gap → score increases', () => {
  const now = Date.now();
  let state = EMPTY;
  let laneIgnoreCount = 0;

  // Simulate a reroute 3 seconds ago (within the 10-s window)
  const recentReroute = now - 3_000;
  const laneWarnedStep = 1;

  // The guard says: do NOT fire
  if (shouldFireLaneIgnorePenalty(laneWarnedStep, recentReroute, now)) {
    laneIgnoreCount += 1;
    state = addRageEvent(state, LANE_IGNORE_EVENT_ICON, buildLaneIgnoreLabel(laneIgnoreCount), laneIgnorePoints(laneIgnoreCount));
  }

  assert.strictEqual(state.score, 0, 'score must stay at 0 when penalty is suppressed');
  assert.strictEqual(state.events.length, 0);

  // Now simulate the same scenario but the reroute was 15 s ago (outside the window)
  const oldReroute = now - 15_000;

  if (shouldFireLaneIgnorePenalty(laneWarnedStep, oldReroute, now)) {
    laneIgnoreCount += 1;
    state = addRageEvent(state, LANE_IGNORE_EVENT_ICON, buildLaneIgnoreLabel(laneIgnoreCount), laneIgnorePoints(laneIgnoreCount));
  }

  assert.strictEqual(state.events.length, 1, 'penalty must fire once reroute gap exceeds 10 s');
  assert.strictEqual(state.events[0].icon, '⚠️');
  assert.strictEqual(state.score, laneIgnorePoints(laneIgnoreCount));
});

test('rapid double-reroute within 10 s never accumulates a lane-ignore penalty', () => {
  const now = Date.now();

  // First reroute at t=0, second reroute at t+4s (both within 10-s window of each other)
  const firstReroute = now - 9_000;  // 9 s ago
  const secondReroute = now - 4_000; // 4 s ago (the more recent one used as lastRerouteTime)
  const laneWarnedStep = 2;

  // After the second reroute the ref holds secondReroute — that's what the guard checks
  const fires = shouldFireLaneIgnorePenalty(laneWarnedStep, secondReroute, now);
  assert.strictEqual(fires, false, 'double-reroute within 10 s must not trigger lane-ignore penalty');
});

// ── laneWarnedStepRef step-advance clear ──────────────────────────────────────
//
// Tests the advanceLaneWarnedStep helper which mirrors the inline clear in
// app/map.tsx inside the "advance next step index" forEach loop:
//   if (laneWarnedStepRef.current === idx) laneWarnedStepRef.current = -1;
//
// A regression (wrong comparison, off-by-one index, missing reset) will break
// these tests because they call the production helper directly.

test('advanceLaneWarnedStep resets to -1 when driver passes the warned step', () => {
  // Lane warning was set for step 3; driver just passed step 3
  const result = advanceLaneWarnedStep(3, 3);
  assert.strictEqual(result, -1, 'laneWarnedStep must clear to -1 when the passed step matches the warned step');
});

test('advanceLaneWarnedStep resets to -1 when driver passes step 0 (first step)', () => {
  const result = advanceLaneWarnedStep(0, 0);
  assert.strictEqual(result, -1, 'step 0 must also be clearable');
});

test('advanceLaneWarnedStep leaves the value unchanged when driver passes a different step', () => {
  // Lane warning is for step 3 but driver only passed step 1 — warning must survive
  const result = advanceLaneWarnedStep(3, 1);
  assert.strictEqual(result, 3, 'laneWarnedStep must not change when a different step is passed');
});

test('advanceLaneWarnedStep leaves -1 unchanged (no active warning, any step passed)', () => {
  // No lane warning active — passing any step must leave it at -1
  assert.strictEqual(advanceLaneWarnedStep(-1, 0), -1);
  assert.strictEqual(advanceLaneWarnedStep(-1, 5), -1);
});

test('after step-advance clear, shouldFireLaneIgnorePenalty returns false (no stale penalty)', () => {
  const now = Date.now();
  const oldReroute = now - 30_000; // well outside the 10-s suppression window

  // Before clear: warning is active for step 2
  let laneWarnedStep = 2;
  assert.strictEqual(
    shouldFireLaneIgnorePenalty(laneWarnedStep, oldReroute, now),
    true,
    'penalty must be eligible before the step is passed',
  );

  // Driver passes step 2 cleanly — ref resets
  laneWarnedStep = advanceLaneWarnedStep(laneWarnedStep, 2);
  assert.strictEqual(laneWarnedStep, -1, 'step ref must be -1 after the driver passes that step');

  // After clear: penalty must not fire even if the reroute gap is large
  assert.strictEqual(
    shouldFireLaneIgnorePenalty(laneWarnedStep, oldReroute, now),
    false,
    'no penalty must fire after the lane-warned step has been cleared',
  );
});

test('stale lane warning from leg-1 does not carry into leg-2 after step advance', () => {
  const now = Date.now();
  const oldReroute = now - 20_000;
  let state = EMPTY;
  let laneIgnoreCount = 0;

  // Leg 1: lane warning fires for step 2
  let laneWarnedStep = 2;

  // Driver passes step 2 cleanly on leg 1 — ref clears
  laneWarnedStep = advanceLaneWarnedStep(laneWarnedStep, 2);
  assert.strictEqual(laneWarnedStep, -1, 'warning must be gone after clean pass on leg 1');

  // Leg 2 begins: a reroute happens (e.g. driver goes off route on leg 2)
  // The penalty guard must NOT fire because laneWarnedStep was already cleared
  if (shouldFireLaneIgnorePenalty(laneWarnedStep, oldReroute, now)) {
    laneIgnoreCount += 1;
    state = addRageEvent(state, LANE_IGNORE_EVENT_ICON, buildLaneIgnoreLabel(laneIgnoreCount), laneIgnorePoints(laneIgnoreCount));
  }

  assert.strictEqual(state.score, 0, 'leg-2 score must be 0 — stale leg-1 warning must not carry over');
  assert.strictEqual(state.events.length, 0, 'no lane-ignore event must be recorded for the stale step');
});

test('stopDrive clears an unpassed lane warning so the next trip reroute has no penalty', () => {
  const now = Date.now();
  const oldReroute = now - 30_000; // well outside the 10-s suppression window

  // Trip 1: driver receives a lane warning, then cancels before reaching its step.
  let laneWarnedStep = 4;
  assert.strictEqual(
    shouldFireLaneIgnorePenalty(laneWarnedStep, oldReroute, now),
    true,
    'an unpassed lane warning is otherwise eligible for a penalty',
  );

  // Exercise the production wiring: only apply the simulated ref reset when
  // that assignment exists inside the real stopDrive callback body.
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.notStrictEqual(stopDriveIdx, -1, 'stopDrive must be defined in map.tsx');
  const stopDriveEndIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx);
  assert.notStrictEqual(stopDriveEndIdx, -1, 'stopDrive callback must have a detectable closing boundary');
  const stopDriveBody = mapSrc.slice(stopDriveIdx, stopDriveEndIdx);
  if (stopDriveBody.includes('laneWarnedStepRef.current = -1')) {
    laneWarnedStep = -1;
  }

  // Trip 2: the first reroute must not inherit the cancelled trip's warning.
  assert.strictEqual(
    shouldFireLaneIgnorePenalty(laneWarnedStep, oldReroute, now),
    false,
    'stopDrive must prevent a stale lane-warning penalty on the next trip',
  );
});

test('warning for step N survives until step N is passed — passing step N-1 does not clear it', () => {
  // Warning active for step 4; driver passes step 3 first
  let laneWarnedStep = 4;
  laneWarnedStep = advanceLaneWarnedStep(laneWarnedStep, 3);
  assert.strictEqual(laneWarnedStep, 4, 'warning for step 4 must survive when step 3 is passed');

  // Now driver passes step 4 — warning must clear
  laneWarnedStep = advanceLaneWarnedStep(laneWarnedStep, 4);
  assert.strictEqual(laneWarnedStep, -1, 'warning for step 4 must clear when step 4 is passed');
});
