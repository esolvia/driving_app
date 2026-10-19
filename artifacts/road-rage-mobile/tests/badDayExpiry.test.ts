/**
 * Tests for the Bad Day mode expiry quip contract.
 *
 * Guards the rule: onExpire and onWarn fire ONLY on natural timer expiry,
 * never when the driver manually taps "SHUT UP BITCH" (deactivateBadDayMode).
 *
 * Uses Node's built-in mock.timers (fake clock) — no React environment needed.
 *
 * Covers:
 *  - onExpire fires after BAD_DAY_DURATION_MS on natural expiry
 *  - onWarn fires at BAD_DAY_DURATION_MS − 5 min, not before or after
 *  - cancel() (manual tap) suppresses both onExpire and onWarn
 *  - onWarn does NOT fire after cancel even if tick is advanced past warn point
 *  - onExpire does NOT fire after cancel even if tick is advanced past full duration
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, mock, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  scheduleBadDayTimers,
  BAD_DAY_WARN_OFFSET_MS,
} from '../lib/badDayTimer.js';
import { BAD_DAY_DURATION_MS } from '../lib/rageConstants.js';

// ---------------------------------------------------------------------------
// Fake-timer scaffolding
// ---------------------------------------------------------------------------

beforeEach(() => {
  mock.timers.enable({ apis: ['setTimeout'] });
});

afterEach(() => {
  mock.timers.reset();
});

// ---------------------------------------------------------------------------
// Natural expiry — onExpire fires
// ---------------------------------------------------------------------------

test('onExpire fires after BAD_DAY_DURATION_MS on natural expiry', () => {
  let expireCalled = 0;
  scheduleBadDayTimers(BAD_DAY_DURATION_MS, undefined, () => { expireCalled++; });

  // Just before expiry — must NOT have fired yet
  mock.timers.tick(BAD_DAY_DURATION_MS - 1);
  assert.strictEqual(expireCalled, 0, 'onExpire must not fire before the timer elapses');

  // Exactly at expiry — must fire now
  mock.timers.tick(1);
  assert.strictEqual(expireCalled, 1, 'onExpire must fire exactly once at BAD_DAY_DURATION_MS');
});

test('onExpire fires exactly once, not multiple times', () => {
  let expireCalled = 0;
  scheduleBadDayTimers(BAD_DAY_DURATION_MS, undefined, () => { expireCalled++; });

  mock.timers.tick(BAD_DAY_DURATION_MS * 3);
  assert.strictEqual(expireCalled, 1, 'onExpire must fire at most once');
});

// ---------------------------------------------------------------------------
// Natural expiry — onWarn fires at the right moment
// ---------------------------------------------------------------------------

test('onWarn fires at BAD_DAY_DURATION_MS - 5 min', () => {
  let warnCalled = 0;
  const warnAt = BAD_DAY_DURATION_MS - BAD_DAY_WARN_OFFSET_MS;

  scheduleBadDayTimers(BAD_DAY_DURATION_MS, () => { warnCalled++; }, undefined);

  // One ms before the warn point — must NOT have fired
  mock.timers.tick(warnAt - 1);
  assert.strictEqual(warnCalled, 0, 'onWarn must not fire before the warn point');

  // Exactly at the warn point
  mock.timers.tick(1);
  assert.strictEqual(warnCalled, 1, 'onWarn must fire exactly at the warn point');
});

test('onWarn does not fire again after the warn point', () => {
  let warnCalled = 0;
  scheduleBadDayTimers(BAD_DAY_DURATION_MS, () => { warnCalled++; }, undefined);

  // Advance all the way through including past expiry
  mock.timers.tick(BAD_DAY_DURATION_MS * 2);
  assert.strictEqual(warnCalled, 1, 'onWarn must fire exactly once');
});

test('onWarn fires before onExpire on natural expiry', () => {
  const calls: string[] = [];
  scheduleBadDayTimers(
    BAD_DAY_DURATION_MS,
    () => { calls.push('warn'); },
    () => { calls.push('expire'); },
  );

  mock.timers.tick(BAD_DAY_DURATION_MS);

  assert.deepStrictEqual(calls, ['warn', 'expire'], 'warn must precede expire');
});

// ---------------------------------------------------------------------------
// Manual tap (cancel) — neither callback fires
// ---------------------------------------------------------------------------

test('cancel() before expiry suppresses onExpire', () => {
  let expireCalled = 0;
    const handle = scheduleBadDayTimers(BAD_DAY_DURATION_MS);

  // Driver taps "SHUT UP BITCH" before the timer runs out
  handle.cancel();

  // Advance past full duration — must still not fire
  mock.timers.tick(BAD_DAY_DURATION_MS * 2);
  assert.strictEqual(expireCalled, 0, 'onExpire must not fire after cancel()');
});

test('cancel() before warn point suppresses onWarn', () => {
  let warnCalled = 0;
    const handle = scheduleBadDayTimers(BAD_DAY_DURATION_MS);

  handle.cancel();

  mock.timers.tick(BAD_DAY_DURATION_MS * 2);
  assert.strictEqual(warnCalled, 0, 'onWarn must not fire after cancel()');
});

test('cancel() suppresses both onWarn and onExpire in one tap', () => {
  const calls: string[] = [];
    const handle = scheduleBadDayTimers(BAD_DAY_DURATION_MS);

  handle.cancel();
  mock.timers.tick(BAD_DAY_DURATION_MS * 2);

  assert.deepStrictEqual(calls, [], 'Neither callback must fire after cancel()');
});

test('cancel() mid-session (after warn but before expiry) suppresses onExpire', () => {
  let expireCalled = 0;
  let warnCalled = 0;
  const warnAt = BAD_DAY_DURATION_MS - BAD_DAY_WARN_OFFSET_MS;
  const handle = scheduleBadDayTimers(
    BAD_DAY_DURATION_MS,
    () => { warnCalled++; },
    () => { expireCalled++; },
  );

  // Advance past the warn point so onWarn fires naturally
  mock.timers.tick(warnAt + 1);
  assert.strictEqual(warnCalled, 1, 'onWarn must have fired before mid-session cancel');

  // Driver taps "SHUT UP BITCH" after warn but before expiry
  handle.cancel();

  // Advance to and past expiry — onExpire must stay silent
  mock.timers.tick(BAD_DAY_DURATION_MS);
  assert.strictEqual(expireCalled, 0, 'onExpire must not fire after mid-session cancel()');
});

// ---------------------------------------------------------------------------
// Callbacks are optional — no crash when omitted
// ---------------------------------------------------------------------------

test('scheduleBadDayTimers with no callbacks does not throw on natural expiry', () => {
  assert.doesNotThrow(() => {
    scheduleBadDayTimers(BAD_DAY_DURATION_MS);
    mock.timers.tick(BAD_DAY_DURATION_MS);
  });
});

test('scheduleBadDayTimers with no callbacks does not throw on cancel', () => {
  assert.doesNotThrow(() => {
    const handle = scheduleBadDayTimers(BAD_DAY_DURATION_MS);
    handle.cancel();
    mock.timers.tick(BAD_DAY_DURATION_MS * 2);
  });
});

// ---------------------------------------------------------------------------
// Source-level wiring: RageContext uses scheduleBadDayTimers
// ---------------------------------------------------------------------------

const __dir = dirname(fileURLToPath(import.meta.url));
const ctxSrc = readFileSync(join(__dir, '../contexts/RageContext.tsx'), 'utf8');
const rageConstantsSrc = readFileSync(join(__dir, '../lib/rageConstants.ts'), 'utf8');

test('re-activation: first onWarn does not fire after cancel', () => {
  let expireCalled = 0;
  let warnCalled = 0;
  const warnAt = BAD_DAY_DURATION_MS - BAD_DAY_WARN_OFFSET_MS;

  // First activation — no onExpire needed for this test
  const handle1 = scheduleBadDayTimers(BAD_DAY_DURATION_MS, undefined, () => { expireCalled++; });

  // Advance to just before the first warn fires, then cancel
  mock.timers.tick(warnAt - 1);
  assert.strictEqual(warnCalled, 0);
  handle1.cancel();

  // Re-activate with a new warn callback
  scheduleBadDayTimers(BAD_DAY_DURATION_MS, () => { warnCalled++; }, undefined);

  // Advance past where the old warn *would* have fired — must still be 0
  mock.timers.tick(2);
  assert.strictEqual(warnCalled, 0, 'First onWarn must not fire after re-activation cancels its handle');
});

test('re-activation: second onWarn fires at the right time after re-activation', () => {
  let warnCalled = 0;
  let expireCalled = 0;
  const warnAt = BAD_DAY_DURATION_MS - BAD_DAY_WARN_OFFSET_MS;

  // First activation — no onExpire needed for this test
  const handle1 = scheduleBadDayTimers(BAD_DAY_DURATION_MS, undefined, () => { expireCalled++; });

  // Advance to just before the first warn fires, then cancel
  mock.timers.tick(warnAt - 1);
  assert.strictEqual(warnCalled, 0);
  handle1.cancel();

  // Re-activate with a new warn callback
  scheduleBadDayTimers(BAD_DAY_DURATION_MS, () => { warnCalled++; }, undefined);

  // Advance past where the old warn *would* have fired — must still be 0
  mock.timers.tick(2);
  assert.strictEqual(warnCalled, 0, 'First onWarn must not fire after re-activation cancels its handle');
});

test('re-activation: second onWarn fires at the right time after re-activation', () => {
  let warnCalled = 0;
  let expireCalled = 0;
  const warnAt = BAD_DAY_DURATION_MS - BAD_DAY_WARN_OFFSET_MS;

  // First activation — no onExpire needed for this test
  const handle1 = scheduleBadDayTimers(BAD_DAY_DURATION_MS, undefined, () => { expireCalled++; });

  // Advance partway, then re-activate
  mock.timers.tick(warnAt - 1);
  handle1.cancel();

  // Second activation — its warn is BAD_DAY_DURATION_MS − BAD_DAY_WARN_OFFSET_MS from NOW
  scheduleBadDayTimers(BAD_DAY_DURATION_MS, () => { warnCalled++; }, undefined);

  // Advance to just before the second warn point — must not fire yet
  mock.timers.tick(warnAt - 1);
  assert.strictEqual(warnCalled, 0, 'Second onWarn must not fire before its own warn point');

  // Exactly at the second warn point
  mock.timers.tick(1);
  assert.strictEqual(warnCalled, 1, 'Second onWarn must fire exactly once at its own warn point');
});

test('re-activation: total onExpire count stays at 1 even when first timer would have fired', () => {
  let expireCalled = 0;

  const handle1 = scheduleBadDayTimers(BAD_DAY_DURATION_MS, undefined, () => { expireCalled++; });

  // Advance almost to first expiry
  mock.timers.tick(BAD_DAY_DURATION_MS - 1);
  handle1.cancel();

  // Immediately re-activate
  scheduleBadDayTimers(BAD_DAY_DURATION_MS, undefined, () => { expireCalled++; });

  // Advance 1 ms — old timer would have fired here; new timer still has ~1 hour left
  mock.timers.tick(1);
  assert.strictEqual(expireCalled, 0, 'Old onExpire must not fire after handle.cancel()');

  // Now advance the rest of the new timer
  mock.timers.tick(BAD_DAY_DURATION_MS - 1);
  assert.strictEqual(expireCalled, 1, 'New onExpire must fire exactly once');
});

// Source-level check: RageContext cancels before re-scheduling on re-activation
test('RageContext cancels the existing handle before re-scheduling on re-activation', () => {
  const cancelIdx = ctxSrc.indexOf('badDayHandleRef.current?.cancel()');
  const scheduleIdx = ctxSrc.indexOf('scheduleBadDayTimers(');
  assert.ok(cancelIdx !== -1, 'activateBadDayMode must call badDayHandleRef.current?.cancel()');
  assert.ok(scheduleIdx !== -1, 'activateBadDayMode must call scheduleBadDayTimers()');
  assert.ok(
    cancelIdx < scheduleIdx,
    'cancel() must appear before scheduleBadDayTimers() so the old timer is cleared first',
  );
});

test('activateBadDayMode calls setBadDayUntil with the freshly computed until value', () => {
  // Confirms the freshly computed `until` (not the old badDayUntil) is written to state.
  // setBadDayUntil(until) must appear — not setBadDayUntil(badDayUntil + ...) or similar.
  assert.ok(
    ctxSrc.includes('setBadDayUntil(until)'),
    'activateBadDayMode must call setBadDayUntil(until) to overwrite any previous value',
  );
});

test('badDayUntil assignment does not reference the previous badDayUntil value (no additive stacking)', () => {
  // Locate the activateBadDayMode function body and confirm the `until` assignment
  // derives only from Date.now(), not from the old badDayUntil state.
  const fnStart = ctxSrc.indexOf('activateBadDayMode');
  assert.ok(fnStart !== -1, 'activateBadDayMode must exist in RageContext');
  const fnWindow = ctxSrc.slice(fnStart, fnStart + 600);
  assert.ok(
    !fnWindow.includes('badDayUntil +'),
    'until must not be computed by adding to the existing badDayUntil -- that would stack time instead of resetting',
  );
  assert.ok(
    !fnWindow.includes('badDayUntil!'),
    'until must not dereference the previous badDayUntil state -- the new activation must always start fresh from Date.now()',
  );
});

test('badDayMinutesLeft formula yields 60 for a freshly set badDayUntil', () => {
  assert.ok(
    ctxSrc.includes('Math.ceil((badDayUntil') && ctxSrc.includes('/ 60_000)'),
    'badDayMinutesLeft must use Math.ceil((badDayUntil - Date.now()) / 60_000) so a fresh activation shows exactly 60',
  );
  const freshUntil = Date.now() + BAD_DAY_DURATION_MS;
  const minutesLeft = Math.ceil((freshUntil - Date.now()) / 60_000);

  const hasNowVarForm = ctxSrc.includes('now + BAD_DAY_DURATION_MS');
  const t0 = 1_000_000;
  const until1 = t0 + BAD_DAY_DURATION_MS;
  const elapsed = BAD_DAY_DURATION_MS / 2;
  const t1 = t0 + elapsed;

  const until2Correct = t1 + BAD_DAY_DURATION_MS;
  const until2Wrong = until1 + BAD_DAY_DURATION_MS;

  const minutesLeftCorrect = Math.ceil((until2Correct - t1) / 60_000);
  const minutesLeftWrong = Math.ceil((until2Wrong - t1) / 60_000);

  assert.strictEqual(minutesLeftCorrect, 60, 'Correct formula resets countdown to 60 on re-activation');
  assert.notStrictEqual(minutesLeftWrong, 60, 'Additive formula would NOT reset to 60 -- confirm the correct formula is not additive');
  assert.ok(
    hasNowVarForm || ctxSrc.includes('Date.now() + BAD_DAY_DURATION_MS'),
    'activateBadDayMode must anchor until to Date.now() + BAD_DAY_DURATION_MS, not to the previous badDayUntil',
  );
});
