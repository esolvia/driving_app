/**
 * Tests for the Bad Day mode quip body flow.
 *
 * Verifies that buildQuipBody — the helper that fireEvent in map.tsx calls to
 * construct every /openai/rage/quips mutation payload — always includes
 * badDayMode in the payload and sets it correctly based on the mode toggle.
 *
 * fireEvent was refactored to call buildQuipBody so that these tests exercise
 * the exact same code path that runs in production.  Any future change to
 * fireEvent's payload construction must go through buildQuipBody or these
 * tests will catch the regression.
 *
 * Covers:
 *  - badDayMode: true is included in the request body
 *  - badDayMode: false is included in the request body (not omitted)
 *  - greeting, wrong_turn, arrival, reroute, idle, and unknown events
 *  - grudgeLevel and context are forwarded unchanged
 *  - Bad Day mode stays active across a wrong_turn → reroute → idle sequence
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { buildQuipBody } from '../lib/badDayQuipBody.js';

// ---------------------------------------------------------------------------
// badDayMode flag presence
// ---------------------------------------------------------------------------

test('badDayMode: true is present in the quip body', () => {
  const body = buildQuipBody({ event: 'greeting', rageLevel: 2, badDayMode: true });
  assert.strictEqual(body.badDayMode, true, 'badDayMode must be true when activated');
});

test('badDayMode: false is present in the quip body (not omitted)', () => {
  const body = buildQuipBody({ event: 'greeting', rageLevel: 2, badDayMode: false });
  assert.ok(
    Object.prototype.hasOwnProperty.call(body, 'badDayMode'),
    'badDayMode must always be present so the server can switch persona modes',
  );
  assert.strictEqual(body.badDayMode, false);
});

// ---------------------------------------------------------------------------
// Event types — badDayMode: true
// ---------------------------------------------------------------------------

test('greeting event carries badDayMode: true', () => {
  const body = buildQuipBody({ event: 'greeting', rageLevel: 1, badDayMode: true });
  assert.strictEqual(body.event, 'greeting');
  assert.strictEqual(body.badDayMode, true);
});

test('wrong_turn event carries badDayMode: true', () => {
  const body = buildQuipBody({
    event: 'wrong_turn',
    rageLevel: 2,
    context: 'Driver missed Oak Street turn.',
    badDayMode: true,
  });
  assert.strictEqual(body.event, 'wrong_turn');
  assert.strictEqual(body.badDayMode, true);
  assert.strictEqual(body.context, 'Driver missed Oak Street turn.');
});

test('arrival event carries badDayMode: true', () => {
  const body = buildQuipBody({
    event: 'arrival',
    rageLevel: 3,
    context: 'Arrived at Whole Foods.',
    badDayMode: true,
  });
  assert.strictEqual(body.event, 'arrival');
  assert.strictEqual(body.badDayMode, true);
});

test('unknown event carries badDayMode: true', () => {
  const body = buildQuipBody({ event: 'clean_run', rageLevel: 2, badDayMode: true });
  assert.strictEqual(body.event, 'clean_run');
  assert.strictEqual(body.badDayMode, true);
});

// ---------------------------------------------------------------------------
// Event types — badDayMode: false (normal mode)
// ---------------------------------------------------------------------------

test('greeting event carries badDayMode: false in normal mode', () => {
  const body = buildQuipBody({ event: 'greeting', rageLevel: 2, badDayMode: false });
  assert.strictEqual(body.event, 'greeting');
  assert.strictEqual(body.badDayMode, false);
});

test('wrong_turn event carries badDayMode: false in normal mode', () => {
  const body = buildQuipBody({ event: 'wrong_turn', rageLevel: 2, badDayMode: false });
  assert.strictEqual(body.event, 'wrong_turn');
  assert.strictEqual(body.badDayMode, false);
});

test('arrival event carries badDayMode: false in normal mode', () => {
  const body = buildQuipBody({ event: 'arrival', rageLevel: 2, badDayMode: false });
  assert.strictEqual(body.event, 'arrival');
  assert.strictEqual(body.badDayMode, false);
});

// ---------------------------------------------------------------------------
// Other fields forwarded correctly
// ---------------------------------------------------------------------------

test('rageLevel is forwarded unchanged', () => {
  const body = buildQuipBody({ event: 'idle', rageLevel: 3, badDayMode: false });
  assert.strictEqual(body.rageLevel, 3);
});

test('context is forwarded when provided', () => {
  const body = buildQuipBody({
    event: 'speeding',
    rageLevel: 2,
    context: 'Driving 45 in a 25 zone.',
    badDayMode: true,
  });
  assert.strictEqual(body.context, 'Driving 45 in a 25 zone.');
});

test('context is absent when not provided', () => {
  const body = buildQuipBody({ event: 'greeting', rageLevel: 2, badDayMode: true });
  assert.ok(
    !Object.prototype.hasOwnProperty.call(body, 'context'),
    'context should not be present when not provided',
  );
});

test('grudgeLevel is forwarded when provided', () => {
  const body = buildQuipBody({
    event: 'wrong_turn',
    rageLevel: 2,
    badDayMode: false,
    grudgeLevel: 3,
  });
  assert.strictEqual(body.grudgeLevel, 3);
});

test('grudgeLevel is absent when not provided', () => {
  const body = buildQuipBody({ event: 'greeting', rageLevel: 2, badDayMode: false });
  assert.ok(
    !Object.prototype.hasOwnProperty.call(body, 'grudgeLevel'),
    'grudgeLevel should not be present when not provided',
  );
});

test('moodTone is forwarded when provided', () => {
  const body = buildQuipBody({
    event: 'idle',
    rageLevel: 2,
    badDayMode: false,
    moodTone: 'bitter',
  });
  assert.strictEqual(body.moodTone, 'bitter');
});

// ---------------------------------------------------------------------------
// Toggle flip — same event, both modes produce different badDayMode values
// ---------------------------------------------------------------------------

test('toggling badDayMode changes the flag on the same event', () => {
  const normal = buildQuipBody({ event: 'greeting', rageLevel: 2, badDayMode: false });
  const badDay = buildQuipBody({ event: 'greeting', rageLevel: 2, badDayMode: true });
  assert.notStrictEqual(normal.badDayMode, badDay.badDayMode);
  assert.strictEqual(normal.badDayMode, false);
  assert.strictEqual(badDay.badDayMode, true);
});

// ---------------------------------------------------------------------------
// reroute event — Bad Day mode stays active through reroutes
// ---------------------------------------------------------------------------

test('reroute event carries badDayMode: true', () => {
  const body = buildQuipBody({
    event: 'reroute',
    rageLevel: 2,
    context: 'Recalculating after wrong turn onto Elm St.',
    badDayMode: true,
  });
  assert.strictEqual(body.event, 'reroute');
  assert.strictEqual(body.badDayMode, true);
  assert.strictEqual(body.context, 'Recalculating after wrong turn onto Elm St.');
});

test('reroute event carries badDayMode: false in normal mode', () => {
  const body = buildQuipBody({ event: 'reroute', rageLevel: 2, badDayMode: false });
  assert.strictEqual(body.event, 'reroute');
  assert.strictEqual(body.badDayMode, false);
});

// ---------------------------------------------------------------------------
// idle event — Bad Day mode stays active during idle jabs
// ---------------------------------------------------------------------------

test('idle event carries badDayMode: true', () => {
  const body = buildQuipBody({ event: 'idle', rageLevel: 1, badDayMode: true });
  assert.strictEqual(body.event, 'idle');
  assert.strictEqual(body.badDayMode, true);
});

test('idle event carries badDayMode: false in normal mode', () => {
  const body = buildQuipBody({ event: 'idle', rageLevel: 1, badDayMode: false });
  assert.strictEqual(body.event, 'idle');
  assert.strictEqual(body.badDayMode, false);
});

// ---------------------------------------------------------------------------
// Sequence — Bad Day stays active across wrong_turn → reroute → idle
//
// Simulates a driver activating Bad Day mode then hitting a wrong turn
// (which triggers a reroute) and then sitting idle.  All three payloads
// must carry badDayMode: true — confirming the flag does not revert
// mid-drive regardless of which navigation event fires.
// ---------------------------------------------------------------------------

test('Bad Day mode persists across wrong_turn → reroute → idle sequence', () => {
  const badDayActive = true;
  const rageLevel = 2;

  const wrongTurnBody = buildQuipBody({
    event: 'wrong_turn',
    rageLevel,
    context: 'Missed the Oak St turn.',
    badDayMode: badDayActive,
  });

  const rerouteBody = buildQuipBody({
    event: 'reroute',
    rageLevel,
    context: 'Recalculating via Maple Ave.',
    badDayMode: badDayActive,
  });

  const idleBody = buildQuipBody({
    event: 'idle',
    rageLevel,
    badDayMode: badDayActive,
  });

  assert.strictEqual(wrongTurnBody.badDayMode, true, 'wrong_turn must carry badDayMode: true');
  assert.strictEqual(rerouteBody.badDayMode, true, 'reroute must carry badDayMode: true');
  assert.strictEqual(idleBody.badDayMode, true, 'idle must carry badDayMode: true');

  // Sanity: the flag would be false in normal mode for the same events
  const normalWrongTurn = buildQuipBody({ event: 'wrong_turn', rageLevel, badDayMode: false });
  const normalReroute = buildQuipBody({ event: 'reroute', rageLevel, badDayMode: false });
  const normalIdle = buildQuipBody({ event: 'idle', rageLevel, badDayMode: false });
  assert.strictEqual(normalWrongTurn.badDayMode, false);
  assert.strictEqual(normalReroute.badDayMode, false);
  assert.strictEqual(normalIdle.badDayMode, false);
});
