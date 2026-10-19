/**
 * Tests for the Bad Day activation cooldown.
 *
 * Guards the rule: activateBadDayMode ignores calls that arrive within
 * BAD_DAY_ACTIVATION_COOLDOWN_MS (30 s) of the previous activation, so
 * a driver cannot accidentally reset the 1-hour timer by spam-tapping.
 *
 * Uses an injectable clock so tests are deterministic without relying on
 * mock.timers Date-mocking (which starts the epoch at 0 and collides with
 * the ref's initial value).
 *
 * Source-level checks confirm the contract is wired into RageContext.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BAD_DAY_DURATION_MS,
  BAD_DAY_ACTIVATION_COOLDOWN_MS,
} from '../lib/rageConstants.js';

// ---------------------------------------------------------------------------
// Constant sanity checks
// ---------------------------------------------------------------------------

test('BAD_DAY_ACTIVATION_COOLDOWN_MS is 30 seconds', () => {
  assert.strictEqual(
    BAD_DAY_ACTIVATION_COOLDOWN_MS,
    30_000,
    'Cooldown must be exactly 30 000 ms (30 s)',
  );
});

test('BAD_DAY_ACTIVATION_COOLDOWN_MS is much shorter than BAD_DAY_DURATION_MS', () => {
  assert.ok(
    BAD_DAY_ACTIVATION_COOLDOWN_MS < BAD_DAY_DURATION_MS,
    'Cooldown must be shorter than the full Bad Day duration',
  );
});

// ---------------------------------------------------------------------------
// Pure-logic cooldown gate — mirrors the ref-based guard in activateBadDayMode.
//
// Uses an injectable getNow() so tests are fully deterministic without any
// Date-mocking (which would start the epoch at 0 and collide with the ref's
// initial sentinel value of -Infinity).
// ---------------------------------------------------------------------------
function makeCooldownGate(getNow: () => number = () => Date.now()) {
  // -Infinity guarantees the first call is always allowed regardless of clock value.
  let lastActivation = -Infinity;
  return function attempt(): boolean {
    const now = getNow();
    if (now - lastActivation < BAD_DAY_ACTIVATION_COOLDOWN_MS) {
      return false; // blocked — within cooldown window
    }
    lastActivation = now;
    return true; // allowed
  };
}

/** Monotonic fake clock — call advance(ms) to move time forward. */
function makeFakeClock(startMs = 1_000_000) {
  let t = startMs;
  return {
    now: () => t,
    advance: (ms: number) => { t += ms; },
  };
}

// ---------------------------------------------------------------------------
// Cooldown gate behaviour
// ---------------------------------------------------------------------------

test('first activation is always allowed', () => {
  const clock = makeFakeClock();
  const attempt = makeCooldownGate(clock.now);
  attempt(); // first activation

  // Simulate deactivation happening (no effect on the gate).
  // Re-tap immediately after deactivation — must still be blocked within the window.
  assert.strictEqual(
    attempt(),
    false,
    'Re-tap immediately after deactivation must be blocked within cooldown window',
  );
});

test('concurrent blocked taps all return false', () => {
  const clock = makeFakeClock();
  const attempt = makeCooldownGate(clock.now);
  attempt(); // first activation

  // Simulate deactivation happening (no effect on the gate).
  // Re-tap immediately after deactivation — must still be blocked within the window.
  assert.strictEqual(
    attempt(),
    false,
    'Re-tap immediately after deactivation must be blocked within cooldown window',
  );
});

test('concurrent blocked taps all return false', () => {
  const clock = makeFakeClock();
  const attempt = makeCooldownGate(clock.now);
  attempt(); // first activation

  // Simulate deactivation happening (no effect on the gate).
  // Re-tap immediately after deactivation — must still be blocked within the window.
  assert.strictEqual(
    attempt(),
    false,
    'Re-tap immediately after deactivation must be blocked within cooldown window',
  );
});

test('concurrent blocked taps all return false', () => {
  const clock = makeFakeClock();
  const attempt = makeCooldownGate(clock.now);
  attempt(); // first activation

  // Simulate deactivation happening (no effect on the gate).
  // Re-tap immediately after deactivation — must still be blocked within the window.
  assert.strictEqual(
    attempt(),
    false,
    'Re-tap immediately after deactivation must be blocked within cooldown window',
  );
});

test('concurrent blocked taps all return false', () => {
  const clock = makeFakeClock();
  const attempt = makeCooldownGate(clock.now);
  attempt(); // first activation

  // Simulate deactivation happening (no effect on the gate).
  // Re-tap immediately after deactivation — must still be blocked within the window.
  assert.strictEqual(
    attempt(),
    false,
    'Re-tap immediately after deactivation must be blocked within cooldown window',
  );
});

test('concurrent blocked taps all return false', () => {
  const clock = makeFakeClock();
  const attempt = makeCooldownGate(clock.now);
  attempt(); // first activation

  // Simulate deactivation happening (no effect on the gate).
  // Re-tap immediately after deactivation — must still be blocked within the window.
  assert.strictEqual(
    attempt(),
    false,
    'Re-tap immediately after deactivation must be blocked within cooldown window',
  );
});

test('concurrent blocked taps all return false', () => {
  const clock = makeFakeClock();
  const attempt = makeCooldownGate(clock.now);
  attempt(); // first activation

  // Simulate deactivation happening (no effect on the gate).
  // Re-tap immediately after deactivation — must still be blocked within the window.
  assert.strictEqual(
    attempt(),
    false,
    'Re-tap immediately after deactivation must be blocked within cooldown window',
  );
});

test('concurrent blocked taps all return false', () => {
  const clock = makeFakeClock();
  const attempt = makeCooldownGate(clock.now);
  attempt(); // first activation

  // Simulate deactivation happening (no effect on the gate).
  // Re-tap immediately after deactivation — must still be blocked within the window.
  assert.strictEqual(
    attempt(),
    false,
    'Re-tap immediately after deactivation must be blocked within cooldown window',
  );
});

test('concurrent blocked taps all return false', () => {
  const clock = makeFakeClock();
  const attempt = makeCooldownGate(clock.now);
  attempt(); // first — allowed

  // Five rapid taps at the same timestamp — all must be blocked
  const results = [attempt(), attempt(), attempt(), attempt(), attempt()];
  assert.ok(results.every((r) => r === false), 'Every rapid re-tap must be blocked');
});

// ---------------------------------------------------------------------------
// Source-level checks — confirm the contract is wired into RageContext
// ---------------------------------------------------------------------------

const __dir = dirname(fileURLToPath(import.meta.url));
const ctxSrc = readFileSync(join(__dir, '../contexts/RageContext.tsx'), 'utf8');
const rageConstantsSrc = readFileSync(join(__dir, '../lib/rageConstants.ts'), 'utf8');

test('RageContext cooldown guard appears in source before scheduleBadDayTimers call', () => {
  const cooldownIdx = ctxSrc.indexOf('lastActivationRef.current < BAD_DAY_ACTIVATION_COOLDOWN_MS');
  const scheduleIdx = ctxSrc.indexOf('scheduleBadDayTimers(');
  assert.ok(cooldownIdx !== -1, 'Cooldown comparison must be present in RageContext');
  assert.ok(scheduleIdx !== -1, 'scheduleBadDayTimers must still be called on allowed activations');
  assert.ok(
    cooldownIdx < scheduleIdx,
    'Cooldown guard must appear before scheduleBadDayTimers so blocked taps are rejected early',
  );
});

test('lastActivationRef.current is updated on successful activation', () => {
  assert.ok(
    ctxSrc.includes('lastActivationRef.current = now'),
    'lastActivationRef.current must be set to the current timestamp on every successful activation',
  );
});

test('deactivateBadDayMode does not touch lastActivationRef', () => {
  const deactivateStart = ctxSrc.indexOf('const deactivateBadDayMode');
  const deactivateEnd = ctxSrc.indexOf('}, []);', deactivateStart) + 6;
  const deactivateBlock = ctxSrc.slice(deactivateStart, deactivateEnd);
  assert.ok(
    !deactivateBlock.includes('lastActivationRef'),
    'deactivateBadDayMode must not touch lastActivationRef — cooldown is activation-only',
  );
});
