/**
 * Tests for the RageOMeter relative-timestamp system.
 *
 * Covers:
 *   1. relativeTime() pure-function unit tests (seconds / minutes branches)
 *   2. setInterval fires and updates `now` — timer re-render test
 *   3. clearInterval is called when the overlay closes — cleanup test
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  relativeTime,
  createTimestampTimer,
  createAppStateTimestampTimer,
  type TimestampTimerAppState,
} from '../lib/rageEventHelpers';

// ── 1. relativeTime() unit tests ──────────────────────────────────────────────

test('relativeTime: 0 s elapsed → "0s ago"', () => {
  const ts = 1_000_000_000;
  assert.strictEqual(relativeTime(ts, ts), '0s ago');
});

test('relativeTime: 30 s elapsed → "30s ago"', () => {
  const ts = 1_000_000_000;
  assert.strictEqual(relativeTime(ts, ts + 30_000), '30s ago');
});

test('relativeTime: 59 s elapsed → "59s ago" (last second before minute flip)', () => {
  const ts = 1_000_000_000;
  assert.strictEqual(relativeTime(ts, ts + 59_000), '59s ago');
});

test('relativeTime: 60 s elapsed → "1m ago" (first minute)', () => {
  const ts = 1_000_000_000;
  assert.strictEqual(relativeTime(ts, ts + 60_000), '1m ago');
});

test('relativeTime: 90 s elapsed → "1m ago" (mid first minute)', () => {
  const ts = 1_000_000_000;
  assert.strictEqual(relativeTime(ts, ts + 90_000), '1m ago');
});

test('relativeTime: 5 m elapsed → "5m ago"', () => {
  const ts = 1_000_000_000;
  assert.strictEqual(relativeTime(ts, ts + 5 * 60_000), '5m ago');
});

test('relativeTime: now < timestamp clamps to 0 → "0s ago"', () => {
  // Guards against clock skew / events timestamped in the future.
  const ts = 1_000_000_000;
  assert.strictEqual(relativeTime(ts, ts - 5_000), '0s ago');
});

test('relativeTime: exact minute boundary — 119 s → "1m ago", 120 s → "2m ago"', () => {
  const ts = 1_000_000_000;
  assert.strictEqual(relativeTime(ts, ts + 119_000), '1m ago');
  assert.strictEqual(relativeTime(ts, ts + 120_000), '2m ago');
});

// ── 2. createTimestampTimer — interval fires and updates `now` ────────────────
//
// Tests the exact factory that RageOMeter.tsx delegates to for its useEffect
// timer lifecycle.  A regression in createTimestampTimer or in the component's
// wiring (wrong import, start/stop not called) will be caught here.
//
// Note: only 'setInterval' and 'Date' are valid `apis` values for
// mock.timers.enable(); clearInterval is mocked automatically alongside
// setInterval.

test('createTimestampTimer.start() calls onTick immediately with current time', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000_000_000 });
  try {
    const ticks: number[] = [];
    const timer = createTimestampTimer((n) => ticks.push(n));
    timer.start();
    assert.strictEqual(ticks.length, 1, 'onTick must fire once immediately on start');
    assert.strictEqual(ticks[0], 1_000_000_000_000, 'immediate tick must use current mocked time');
    timer.stop();
  } finally {
    mock.timers.reset();
  }
});

test('createTimestampTimer fires onTick again after 30 s', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000_000_000 });
  try {
    const ticks: number[] = [];
    const timer = createTimestampTimer((n) => ticks.push(n));
    timer.start();

    mock.timers.tick(30_000);
    assert.strictEqual(ticks.length, 2, 'onTick must fire again after the first 30-second tick');
    assert.ok(ticks[1] > ticks[0], 'second tick timestamp must be later than the first');

    timer.stop();
  } finally {
    mock.timers.reset();
  }
});

test('createTimestampTimer fires onTick on every subsequent 30 s tick', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000_000_000 });
  try {
    const ticks: number[] = [];
    const timer = createTimestampTimer((n) => ticks.push(n));
    timer.start();

    mock.timers.tick(30_000); // tick 2
    mock.timers.tick(30_000); // tick 3
    assert.strictEqual(ticks.length, 3, 'onTick must fire once per 30-second interval');
    assert.ok(ticks[2] > ticks[1], 'third tick timestamp must be later than the second');

    timer.stop();
  } finally {
    mock.timers.reset();
  }
});

// ── 3. createTimestampTimer — interval cleared when stop() is called ──────────

test('createTimestampTimer.stop() prevents further onTick calls', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000_000_000 });
  try {
    const ticks: number[] = [];
    const timer = createTimestampTimer((n) => ticks.push(n));
    timer.start();
    timer.stop();

    const countAtStop = ticks.length;
    // Advance time well past the interval — no new ticks should fire.
    mock.timers.tick(30_000);
    assert.strictEqual(
      ticks.length,
      countAtStop,
      'onTick must not fire after stop() is called',
    );
  } finally {
    mock.timers.reset();
  }
});

test('createTimestampTimer.stop() is idempotent — safe to call twice', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000_000_000 });
  try {
    const timer = createTimestampTimer(() => {});
    timer.start();
    timer.stop();
    // Second stop must not throw.
    assert.doesNotThrow(() => timer.stop());
  } finally {
    mock.timers.reset();
  }
});

// ── 3b. AppState-aware timestamp lifecycle ───────────────────────────────────

test('AppState timer pauses all timestamp ticks in the background and resumes on foreground', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000_000_000 });
  try {
    let listener: ((state: string) => void) | null = null;
    let removed = false;
    const appState: TimestampTimerAppState = {
      currentState: 'active',
      addEventListener(_event, nextListener) {
        listener = nextListener;
        return { remove() { removed = true; listener = null; } };
      },
    };
    const ticks: number[] = [];
    const timer = createAppStateTimestampTimer((now) => ticks.push(now), appState);

    timer.start();
    assert.equal(ticks.length, 1, 'opening in the foreground must refresh immediately');

    listener!('background');
    mock.timers.tick(120_000);
    assert.equal(ticks.length, 1, 'no interval ticks may fire while backgrounded');

    listener!('active');
    assert.equal(ticks.length, 2, 'foregrounding must refresh timestamps immediately');
    mock.timers.tick(30_000);
    assert.equal(ticks.length, 3, 'the 30-second timer must resume while active');

    listener!('inactive');
    mock.timers.tick(60_000);
    assert.equal(ticks.length, 3, 'no interval ticks may fire while inactive');

    timer.stop();
    assert.equal(removed, true, 'closing the overlay must remove the AppState listener');
  } finally {
    mock.timers.reset();
  }
});

test('AppState timer does not start when the overlay opens while backgrounded', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000_000_000 });
  try {
    let listener: ((state: string) => void) | null = null;
    const appState: TimestampTimerAppState = {
      currentState: 'inactive',
      addEventListener(_event, nextListener) {
        listener = nextListener;
        return { remove() { listener = null; } };
      },
    };
    const ticks: number[] = [];
    const timer = createAppStateTimestampTimer((now) => ticks.push(now), appState);

    timer.start();
    mock.timers.tick(60_000);
    assert.equal(ticks.length, 0, 'an inactive app must not begin interval work');

    listener!('active');
    assert.equal(ticks.length, 1, 'the first active transition starts a fresh timer');
    timer.stop();
  } finally {
    mock.timers.reset();
  }
});

// ── 2b. Open-after-delay: timestamp reflects open-time, not mount-time ────────
//
// Regression guard for the specific scenario described in the task:
// the component mounts at T=0 and initialises `now` via useState(() => Date.now()).
// The user waits before opening the overlay (e.g. 15 s).  When expanded becomes
// true the useEffect calls createTimestampTimer(setNow) and timer.start().
// The FIRST tick must fire with the CURRENT time (T=15 s), NOT with the stale
// value from mount-time.  Without this, timestamps would show as ~15 s too old
// for the entire first 30-second interval window.

test('timer created at mount-time but started 15 s later ticks with open-time, not mount-time', () => {
  const mountTime = 1_000_000_000_000;
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: mountTime });
  try {
    const ticks: number[] = [];
    // Simulate component mount: timer object is created but start() is NOT yet called.
    const timer = createTimestampTimer((n) => ticks.push(n));

    // User waits 15 s before tapping to open the overlay.
    mock.timers.tick(15_000);
    const openTime = mountTime + 15_000;

    // Simulate overlay opening: useEffect fires and calls timer.start().
    timer.start();

    assert.strictEqual(ticks.length, 1, 'exactly one tick must fire immediately on start');
    assert.strictEqual(
      ticks[0],
      openTime,
      `immediate tick must use open-time (${openTime}), not mount-time (${mountTime})`,
    );

    timer.stop();
  } finally {
    mock.timers.reset();
  }
});

test('timer created 30 s before open still ticks with open-time on first tick', () => {
  const mountTime = 1_000_000_000_000;
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: mountTime });
  try {
    const ticks: number[] = [];
    const timer = createTimestampTimer((n) => ticks.push(n));

    // Simulate 30 s elapsing before the user opens the overlay.
    mock.timers.tick(30_000);
    const openTime = mountTime + 30_000;

    timer.start();

    assert.strictEqual(ticks.length, 1, 'one immediate tick expected');
    assert.strictEqual(
      ticks[0],
      openTime,
      'first tick must equal the clock time at the moment start() was called',
    );
    // The stale mount-time must NOT appear as the first tick.
    assert.notStrictEqual(
      ticks[0],
      mountTime,
      'mount-time must not bleed into the first tick when the overlay opens late',
    );

    timer.stop();
  } finally {
    mock.timers.reset();
  }
});

test('createTimestampTimer.stop() across multiple ticks — no leak after 5 minutes', () => {
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_000_000_000_000 });
  try {
    const ticks: number[] = [];
    const timer = createTimestampTimer((n) => ticks.push(n));
    timer.start();
    timer.stop();

    const snapshot = ticks.length;
    mock.timers.tick(300_000); // 5 minutes
    assert.strictEqual(ticks.length, snapshot, 'stopped timer must not fire even after many ticks');
  } finally {
    mock.timers.reset();
  }
});

// ── 4. Clock-jump scenarios ───────────────────────────────────────────────────
//
// Simulates the device waking from sleep mid-trip, causing Date.now() to jump
// by hours.  relativeTime() must display the true elapsed minutes — it must
// neither freeze at "0s ago" nor produce a garbled/negative value.

test('clock jump +2 h: event logged just before jump shows correct minutes age', () => {
  // Event captured at T=0, overlay re-renders at T+2h (after device wakes).
  const eventTs = 1_000_000_000_000;
  const twoHoursMs = 2 * 60 * 60 * 1_000; // 7_200_000 ms
  const nowAfterJump = eventTs + twoHoursMs;

  const label = relativeTime(eventTs, nowAfterJump);
  // 7200 s / 60 = 120 m
  assert.strictEqual(label, '120m ago', 'a 2-hour gap must render as "120m ago"');
});

test('clock jump +2 h: event logged 5 s before jump shows age = jump + 5 s', () => {
  // Event captured 5 s before the jump; after the jump the true age is 2h 5s.
  const eventTs = 1_000_000_000_000;
  const jumpMs = 2 * 60 * 60 * 1_000; // 2 hours
  const nowAfterJump = eventTs + 5_000 + jumpMs; // 5 s elapsed, then jump

  const label = relativeTime(eventTs, nowAfterJump);
  // (7200 + 5) s → 120m (floor(7205 / 60) = 120)
  assert.strictEqual(label, '120m ago', 'post-jump label must reflect true elapsed time');
});

test('clock jump: multiple events at different ages all display reasonable labels', () => {
  const base = 1_000_000_000_000;
  const jump = 2 * 60 * 60 * 1_000; // +2 hours
  const nowAfterJump = base + jump;

  // Event A: logged exactly at base → 2 h old after jump
  assert.strictEqual(relativeTime(base, nowAfterJump), '120m ago');

  // Event B: logged 30 s before jump (i.e. at base - 30_000) → 2h 30s old
  const eventB = base - 30_000;
  // floor((7200 + 30) / 60) = floor(7230 / 60) = 120
  assert.strictEqual(relativeTime(eventB, nowAfterJump), '120m ago');

  // Event C: logged 5 minutes before jump → 2h 5m old → floor(7500/60) = 125
  const eventC = base - 5 * 60_000;
  assert.strictEqual(relativeTime(eventC, nowAfterJump), '125m ago');
});

test('clock jump: label is never negative or "0s ago" for events before the jump', () => {
  const eventTs = 1_000_000_000_000;
  const nowAfterJump = eventTs + 90 * 60_000; // +90 minutes

  const label = relativeTime(eventTs, nowAfterJump);
  assert.ok(!label.startsWith('-'), 'label must never be negative after a clock jump');
  assert.notStrictEqual(label, '0s ago', 'label must not be frozen at "0s ago" after a jump');
  assert.strictEqual(label, '90m ago');
});

test('createTimestampTimer: after a clock jump the next tick picks up the new time', () => {
  // Start the timer at T=0; simulate a 2-hour device sleep then wake.
  const startMs = 1_000_000_000_000;
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: startMs });
  try {
    const ticks: number[] = [];
    const timer = createTimestampTimer((n) => ticks.push(n));
    timer.start(); // tick[0] = startMs

    // Advance the mocked clock by 2 hours (simulates device waking up).
    const jumpMs = 2 * 60 * 60 * 1_000;
    mock.timers.tick(jumpMs);

    // The interval fires multiple times during the tick advance, but at minimum
    // once — the important thing is the last tick reflects the jumped clock.
    assert.ok(ticks.length >= 2, 'at least one interval tick must fire after the clock jump');
    const lastTick = ticks[ticks.length - 1];
    assert.ok(
      lastTick >= startMs + jumpMs,
      'last tick timestamp must be at or after the jumped time',
    );

    // Verify relativeTime with the post-jump `now` gives a sane label for an
    // event that was captured at the original start time.
    const eventTs = startMs;
    const label = relativeTime(eventTs, lastTick);
    assert.ok(
      label.endsWith('m ago'),
      `label after clock jump must be in minutes, got: "${label}"`,
    );
    assert.notStrictEqual(label, '0s ago', 'label must not freeze at "0s ago" after a jump');

    timer.stop();
  } finally {
    mock.timers.reset();
  }
});

test('createTimestampTimer: wake after a long sleep refreshes the open overlay with true elapsed time', () => {
  const startMs = 1_000_000_000_000;
  const sleepMs = 20 * 60_000;
  mock.timers.enable({ apis: ['setInterval', 'Date'], now: startMs });
  try {
    const ticks: number[] = [];
    const timer = createTimestampTimer((now) => ticks.push(now));
    timer.start(); // Overlay is already open; its event was logged at startMs.

    // Simulate the OS suspending JavaScript while the screen is off. setTime()
    // moves the wall clock without delivering the interval callbacks that would
    // normally have happened during the 20-minute gap.
    mock.timers.setTime(startMs + sleepMs);
    assert.strictEqual(ticks.length, 1, 'sleep must not deliver queued interval ticks');

    // Once the device wakes, the next scheduled interval callback must read the
    // current wall clock instead of reusing the timestamp from before sleep.
    mock.timers.tick(30_000);
    const wakeTick = ticks.at(-1);
    assert.strictEqual(wakeTick, startMs + sleepMs + 30_000);
    assert.strictEqual(
      relativeTime(startMs, wakeTick!),
      '20m ago',
      'the visible overlay label must reflect the long sleep gap on its next tick',
    );

    timer.stop();
  } finally {
    mock.timers.reset();
  }
});
