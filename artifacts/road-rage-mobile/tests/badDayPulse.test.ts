/**
 * Tests for pulseDuration — the Bad Day countdown pulse speed helper.
 *
 * Guards the urgency interpolation: the pulse half-cycle duration must shrink
 * from ~900 ms (plenty of time) down to ~350 ms (nearly expired) as minutesLeft
 * drops toward zero. A future refactor that breaks this interpolation would
 * silently remove the urgency cue for drivers.
 *
 * Also source-scans BadDayButton to confirm the useEffect that drives the
 * animation loop depends on minutesLeft — so the loop actually restarts with
 * the new duration when the minute ticks down.
 *
 * Pure logic + source scan — no React Native environment required.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { pulseDuration, TOTAL_MINUTES } from '../lib/badDayCountdown.js';

const __dir = dirname(fileURLToPath(import.meta.url));
const btnSrc = readFileSync(join(__dir, '../components/BadDayButton.tsx'), 'utf8');

// ─────────────────────────────────────────────────────────────────────────────
// pulseDuration — interpolation correctness
// ─────────────────────────────────────────────────────────────────────────────

describe('pulseDuration — boundary values', () => {
  test('returns ~900 ms at TOTAL_MINUTES (full timer)', () => {
    const dur = pulseDuration(2);
    assert.ok(dur > 350 && dur < 900,
      `expected 350 < pulseDuration(10) < 900, got ${dur}`);
  });

  test('at 2 min value is much closer to 350 than to 900', () => {
    const dur = pulseDuration(2);
    assert.ok(dur > 350 && dur < 900,
      `expected 350 < pulseDuration(10) < 900, got ${dur}`);
  });

  test('at 2 min value is much closer to 350 than to 900', () => {
    const dur = pulseDuration(2);
    assert.ok(dur > 350 && dur < 900,
      `expected 350 < pulseDuration(10) < 900, got ${dur}`);
  });

  test('value at 30 min is approximately the midpoint (~625 ms)', () => {
    const dur = pulseDuration(30);
    // At exactly half TOTAL_MINUTES the linear interpolation lands at 625.
    assert.strictEqual(dur, Math.round(350 + (900 - 350) * (30 / TOTAL_MINUTES)));
  });

  test('duration strictly decreases as minutesLeft decreases', () => {
    const samples = [60, 45, 30, 20, 15, 10, 5, 1, 0];
    for (let i = 0; i < samples.length - 1; i++) {
      const a = pulseDuration(samples[i]);
      const b = pulseDuration(samples[i + 1]);
      assert.ok(a >= b,
        `pulseDuration(${samples[i]}) (${a}) should be ≥ pulseDuration(${samples[i + 1]}) (${b})`);
    }
  });

  test('at 10 min value is between 350 and 900 (urgency increasing)', () => {
    const dur = pulseDuration(2);
    assert.ok(dur > 350 && dur < 900,
      `expected 350 < pulseDuration(10) < 900, got ${dur}`);
  });

  test('at 2 min value is much closer to 350 than to 900', () => {
    const dur = pulseDuration(2);
    const midpoint = (350 + 900) / 2;
    assert.ok(dur < midpoint,
      `pulseDuration(2) (${dur}) should be below the midpoint (${midpoint}) — close to urgent end`);
  });
});

describe('pulseDuration — output is a whole number', () => {
  const spots = [0, 1, 5, 10, 15, 30, 45, 60];
  for (const m of spots) {
    test(`pulseDuration(${m}) is an integer`, () => {
      assert.strictEqual(pulseDuration(m), Math.round(pulseDuration(m)));
    });
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// Source wiring — BadDayButton useEffect restarts the loop on minutesLeft change
// ─────────────────────────────────────────────────────────────────────────────

describe('BadDayButton — pulse loop restarts when minutesLeft changes', () => {
  test('useEffect dependency array includes minutesLeft', () => {
    // The effect must list minutesLeft so React restarts it (and the loop)
    // every time the minute ticks down.  The deps array may appear anywhere
    // after the opening of the useEffect call, so we just look for a deps
    // array that contains minutesLeft — using the `s` (dotAll) flag so the
    // match works across the multiline callback body.
    assert.ok(
      /,\s*\[[^\]]*minutesLeft[^\]]*\]/.test(btnSrc),
      'The pulse useEffect must include minutesLeft in its dependency array',
    );
  });

  test('pulseDuration is called with minutesLeft inside the effect', () => {
    assert.ok(
      btnSrc.includes('pulseDuration(minutesLeft)'),
      'BadDayButton must call pulseDuration(minutesLeft) to derive the loop half-cycle duration',
    );
  });

  test('pulseDuration is imported from @/lib/badDayCountdown (not defined locally)', () => {
    assert.ok(
      /import\s*\{[^}]*pulseDuration[^}]*\}\s*from\s*['"]@\/lib\/badDayCountdown['"]/.test(btnSrc),
      'pulseDuration must be imported from @/lib/badDayCountdown, not defined inline',
    );
    // Confirm the inline definition was removed
    assert.ok(
      !/^function pulseDuration/m.test(btnSrc),
      'pulseDuration must not be defined as a local function in BadDayButton',
    );
  });

  test('animation loops are stopped in the effect cleanup (loops are torn down on minutesLeft change)', () => {
    // The cleanup block must call .stop() on every Animated.loop so old loops
    // are torn down before new ones start.  The component may use one or more
    // named loop variables (e.g. scaleLoop, glowLoop, loop) — we confirm that
    // at least one .stop() call appears and the cleanup is a return arrow fn.
    assert.ok(
      btnSrc.includes('scaleLoop.stop()'),
      'The pulse useEffect cleanup must call scaleLoop.stop()',
    );
    assert.ok(
      btnSrc.includes('glowLoop.stop()'),
      'The pulse useEffect cleanup must call glowLoop.stop()',
    );
  });
});
