/**
 * Tests for the destination-revisit insult (#46 / #84).
 *
 * Verifies three things:
 *   1. The memory quip IS scheduled (at exactly REVISIT_DELAY_MS) when the
 *      driver returns to a destination visited in the last 7 days.
 *   2. The quip is NOT scheduled when the destination has never been visited.
 *   3. The quip is NOT scheduled when the only matching trip is older than
 *      7 days.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  scheduleRevisitInsult,
  scheduleGuardedRevisitQuip,
  buildRevisitContext,
  REVISIT_DELAY_MS,
  REVISIT_RETRY_INTERVAL_MS,
  REVISIT_RETRY_DEADLINE_MS,
} from '../lib/revisitInsult';
import {
  saveTripSummary,
  _setStorageForTesting,
  findRecentTrip,
} from '../lib/tripHistory';
import type { TripSummary } from '../lib/tripHistory';

// ─── in-memory AsyncStorage mock ────────────────────────────────────────────

const store: Record<string, string> = {};
const mockStorage = {
  getItem: async (k: string) => store[k] ?? null,
  setItem: async (k: string, v: string) => { store[k] = v; },
};

before(() => {
  _setStorageForTesting(mockStorage);
});

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
});

// ─── helpers ─────────────────────────────────────────────────────────────────

const fakeTrip = (overrides: Partial<TripSummary> = {}): TripSummary => ({
  id: `${Date.now()}-${Math.random()}`,
  date: new Date().toISOString(),
  destinationName: 'Starbucks',
  distanceMeters: 5000,
  durationSeconds: 600,
  rageScore: 25,
  rageLevel: 2,
  wrongTurns: 0,
  speedingEvents: 0,
  finalVerdict: 'Adequate.',
  ...overrides,
});

/**
 * Lightweight fake scheduler — records every setTimeout call without
 * advancing any real clock.  Returns a list of { delayMs, fired } records
 * so tests can assert on both the delay and whether the callback fires.
 */
function makeScheduler() {
  const calls: Array<{ fn: () => void; delayMs: number }> = [];
  const schedule = (fn: () => void, ms: number) => {
    calls.push({ fn, delayMs: ms });
    return 0 as unknown as ReturnType<typeof setTimeout>;
  };
  const fireAll = () => calls.forEach((c) => c.fn());
  return { calls, schedule, fireAll };
}

// ─── REVISIT_DELAY_MS constant ────────────────────────────────────────────────

test('REVISIT_DELAY_MS is 3500 ms (product spec)', () => {
  assert.strictEqual(REVISIT_DELAY_MS, 3_500);
});

// ─── scheduleRevisitInsult: quip fires for a recently visited destination ─────

test('scheduleRevisitInsult fires after REVISIT_DELAY_MS when destination was visited this week', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Whole Foods', wrongTurns: 1 }));

  const { calls, schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  const timer = await scheduleRevisitInsult('Whole Foods', (ctx) => fired.push(ctx), {
    schedule,
  });

  assert.ok(timer !== null, 'timer ID must be returned when a recent trip exists');
  assert.strictEqual(calls.length, 1, 'exactly one setTimeout call expected');
  assert.strictEqual(calls[0]!.delayMs, REVISIT_DELAY_MS, `delay must be ${REVISIT_DELAY_MS} ms`);

  // quip hasn't fired yet (timer hasn't elapsed)
  assert.strictEqual(fired.length, 0, 'quip must not fire synchronously');

  // simulate timer elapsing
  fireAll();
  assert.strictEqual(fired.length, 1, 'quip must fire exactly once after delay');
});

test('scheduleRevisitInsult context string mentions the destination name', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Target', wrongTurns: 0, speedingEvents: 0 }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Target', (ctx) => fired.push(ctx), { schedule });
  fireAll();

  assert.strictEqual(fired.length, 1);
  assert.ok(fired[0]!.includes('Target'), `context must mention destination: ${fired[0]}`);
});

test('scheduleRevisitInsult context includes wrong-turn detail when past trip had wrong turns', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Gym', wrongTurns: 2 }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Gym', (ctx) => fired.push(ctx), { schedule });
  fireAll();

  assert.ok(fired[0]!.includes('missed 2 turns'), `expected turn count in context: ${fired[0]}`);
});

test('scheduleRevisitInsult context includes speeding detail when past trip had speeding events', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Work', speedingEvents: 3 }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Work', (ctx) => fired.push(ctx), { schedule });
  fireAll();

  assert.ok(fired[0]!.includes('sped 3 times'), `expected speeding count in context: ${fired[0]}`);
});

test('scheduleRevisitInsult context uses generic phrasing when past trip had no mistakes', async () => {
  await saveTripSummary(fakeTrip({
    destinationName: 'Library',
    wrongTurns: 0,
    speedingEvents: 0,
  }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Library', (ctx) => fired.push(ctx), { schedule });
  fireAll();

  assert.ok(
    fired[0]!.includes("you already suffered through that trip"),
    `expected generic phrasing when no mistakes: ${fired[0]}`,
  );
});

// ─── scheduleRevisitInsult: quip does NOT fire for unknown destinations ────────

test('scheduleRevisitInsult returns null and skips setTimeout for an unvisited destination', async () => {
  // Empty history — destination has never been visited.
  const { calls, schedule } = makeScheduler();
  const fired: string[] = [];

  const timer = await scheduleRevisitInsult('New Place', (ctx) => fired.push(ctx), { schedule });

  assert.strictEqual(timer, null, 'must return null when no recent trip found');
  assert.strictEqual(calls.length, 0, 'setTimeout must NOT be called for an unvisited destination');
  assert.strictEqual(fired.length, 0, 'quip must not fire for an unvisited destination');
});

test('scheduleRevisitInsult skips quip when history has a different destination only', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Starbucks' }));

  const { calls, schedule } = makeScheduler();
  const fired: string[] = [];

  const timer = await scheduleRevisitInsult('McDonald\'s', (ctx) => fired.push(ctx), { schedule });

  assert.strictEqual(timer, null, 'must return null when searched destination was never visited');
  assert.strictEqual(calls.length, 0, 'setTimeout must not be called for a different destination');
  assert.strictEqual(fired.length, 0);
});

test('scheduleRevisitInsult skips quip for an early-cancel trip stored as "Unknown destination"', async () => {
  // saveTripSummary normalises empty destinationName to 'Unknown destination'
  await saveTripSummary(fakeTrip({ destinationName: '' }));

  const { calls, schedule } = makeScheduler();

  const timer = await scheduleRevisitInsult('Unknown destination', () => {}, { schedule });

  assert.strictEqual(timer, null, '"Unknown destination" must never trigger a revisit quip');
  assert.strictEqual(calls.length, 0);
});

// ─── scheduleRevisitInsult: quip does NOT fire for trips older than 7 days ────

test('scheduleRevisitInsult returns null and skips setTimeout for a trip 8 days old', async () => {
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  await saveTripSummary(fakeTrip({ destinationName: 'Coffee Shop', date: eightDaysAgo }));

  const { calls, schedule } = makeScheduler();
  const fired: string[] = [];

  const timer = await scheduleRevisitInsult('Coffee Shop', (ctx) => fired.push(ctx), { schedule });

  assert.strictEqual(timer, null, 'must return null when the only matching trip is older than 7 days');
  assert.strictEqual(calls.length, 0, 'setTimeout must NOT be called when trip is outside the 7-day window');
  assert.strictEqual(fired.length, 0, 'quip must not fire for a stale trip');
});

test('scheduleRevisitInsult skips quip for a trip at the exact 7-day boundary (exclusive)', async () => {
  // A trip at exactly 7 days old sits ON the boundary — the window is strictly
  // greater than sevenDaysAgo, so this trip must NOT match.
  const exactlySevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  await saveTripSummary(fakeTrip({ destinationName: 'Grocery Store', date: exactlySevenDaysAgo }));

  const { calls, schedule } = makeScheduler();

  const timer = await scheduleRevisitInsult('Grocery Store', () => {}, { schedule });

  assert.strictEqual(timer, null, 'trip at exactly 7 days old must not trigger revisit quip');
  assert.strictEqual(calls.length, 0);
});

test('scheduleRevisitInsult fires when trip is 1 second inside the 7-day window', async () => {
  const justInside7Days = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000 + 1000).toISOString();
  await saveTripSummary(fakeTrip({ destinationName: 'Grocery Store', date: justInside7Days }));

  const { calls, schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  const timer = await scheduleRevisitInsult('Grocery Store', (ctx) => fired.push(ctx), { schedule });

  assert.ok(timer !== null, 'trip 1 second inside 7-day window must trigger revisit quip');
  assert.strictEqual(calls.length, 1);
  fireAll();
  assert.strictEqual(fired.length, 1);
});

test('scheduleRevisitInsult ignores stale trip but fires for a recent trip to the same destination', async () => {
  // An old entry (>7 days) plus a recent entry — should fire for the recent one.
  const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
  await saveTripSummary(fakeTrip({ id: 'old', destinationName: 'Library', date: tenDaysAgo }));
  await saveTripSummary(fakeTrip({ id: 'recent', destinationName: 'Library' }));

  const { calls, schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Library', (ctx) => fired.push(ctx), { schedule });
  fireAll();

  assert.strictEqual(calls.length, 1, 'must fire for the recent trip despite stale sibling');
  assert.strictEqual(fired.length, 1);
});

// ─── Cancellation: clearTimeout on the returned ID suppresses the quip ────────

/**
 * A scheduler whose timer IDs can actually be cancelled.
 * `cancel(id)` removes the entry so `fireAll` skips it — mirrors the real
 * clearTimeout contract without touching the Node timer queue.
 */
function makeCancellableScheduler() {
  let nextId = 1;
  const pending = new Map<number, { fn: () => void; delayMs: number }>();

  const schedule = (fn: () => void, ms: number) => {
    const id = nextId++;
    pending.set(id, { fn, delayMs: ms });
    return id as unknown as ReturnType<typeof setTimeout>;
  };

  const cancel = (id: ReturnType<typeof setTimeout>) => {
    pending.delete(id as unknown as number);
  };

  const fire = (id: ReturnType<typeof setTimeout>) => {
    const numericId = id as unknown as number;
    const timer = pending.get(numericId);
    if (!timer) return;
    // A real timeout leaves the queue before its callback executes. This lets
    // a callback schedule a distinct retry that tests can cancel independently.
    pending.delete(numericId);
    timer.fn();
  };

  const fireAll = () => {
    for (const id of [...pending.keys()]) fire(id as unknown as ReturnType<typeof setTimeout>);
  };

  return { schedule, cancel, fire, fireAll, get size() { return pending.size; } };
}

test('quip is silently skipped when the driver clears the destination immediately after picking it', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Target' }));

  const { schedule, cancel, fireAll } = makeCancellableScheduler();
  const fired: string[] = [];

  const timer = await scheduleRevisitInsult('Target', (ctx) => fired.push(ctx), { schedule });
  assert.ok(timer !== null, 'timer must be returned for a known destination');

  // Simulate: driver immediately clears destination → pickDestination calls clearTimeout
  cancel(timer!);

  // 3 500 ms elapses — stale callback must not fire
  fireAll();

  assert.strictEqual(fired.length, 0, 'quip must be silently skipped after the timer is cancelled');
});

test('quip fires for destination B, not A, when the driver picks B immediately after A', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Target' }));
  await saveTripSummary(fakeTrip({ destinationName: 'Walmart' }));

  const { schedule, cancel, fireAll } = makeCancellableScheduler();
  const firedForA: string[] = [];
  const firedForB: string[] = [];

  // Pick A → schedule its revisit timer
  const timerA = await scheduleRevisitInsult('Target', (ctx) => firedForA.push(ctx), { schedule });
  assert.ok(timerA !== null, 'timer A must be scheduled');

  // Pick B → caller cancels A's timer then schedules B
  cancel(timerA!);
  await scheduleRevisitInsult('Walmart', (ctx) => firedForB.push(ctx), { schedule });

  // 3 500 ms elapses
  fireAll();

  assert.strictEqual(firedForA.length, 0, 'quip for A must not fire after its timer was cancelled');
  assert.strictEqual(firedForB.length, 1, 'quip for B must fire exactly once');
  assert.ok(firedForB[0]!.includes('Walmart'), `context must reference destination B: ${firedForB[0]}`);
});

test('cancelling the queued retry after navigation ends prevents a ghost revisit quip', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Target' }));

  const scheduler = makeCancellableScheduler();
  const fired: string[] = [];
  let currentGeneration = 1;
  const scheduledGeneration = currentGeneration;

  const initialTimer = await scheduleRevisitInsult('Target', (ctx) => fired.push(ctx), {
    schedule: scheduler.schedule,
    // The initial timer reaches a busy channel and queues its 500 ms retry.
    isBusy: () => true,
    shouldAbort: () => currentGeneration !== scheduledGeneration,
  });
  assert.ok(initialTimer !== null, 'initial revisit timer must be scheduled');

  scheduler.fire(initialTimer!);
  assert.strictEqual(
    scheduler.size,
    1,
    'only the pending retry should remain after the initial timer fires',
  );

  // Mirror stopDrive while the retry is pending: it clears the returned timer
  // (already elapsed) and bumps the generation so the queued retry is stale.
  scheduler.cancel(initialTimer!);
  currentGeneration += 1;
  scheduler.fireAll();

  assert.strictEqual(fired.length, 0, 'a cancelled retry must never fire after navigation ends');
  assert.strictEqual(scheduler.size, 0, 'no retry timer should remain after cancellation');
});

// ─── Async-race wiring guard: generation token in map.tsx ─────────────────────
// These source-code guards confirm that map.tsx uses a generation counter so
// that a slow trip-history lookup which resolves AFTER stopDrive or a second
// pickDestination cannot store a timer for a destination the driver is no
// longer navigating to.

test('map.tsx declares revisitGenRef to guard against async lookup races', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  assert.ok(
    src.includes('revisitGenRef'),
    'map.tsx must declare revisitGenRef to guard the async revisit lookup',
  );
});

test('map.tsx guards the .then callback with a generation comparison', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  assert.ok(
    src.includes('revisitGenRef.current !== revisitGen'),
    'map.tsx .then must bail out when revisitGenRef.current !== revisitGen (async cancel guard)',
  );
});

test('map.tsx increments revisitGenRef in stopDrive to invalidate in-flight lookups', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  // The stopDrive body must contain revisitGenRef.current++ (or += 1)
  assert.ok(
    /revisitGenRef\.current\+\+/.test(src) || /revisitGenRef\.current\s*\+=\s*1/.test(src),
    'map.tsx stopDrive must increment revisitGenRef.current to cancel in-flight lookups',
  );
});

// ─── buildRevisitContext: pure-function snapshot tests ───────────────────────

test('buildRevisitContext returns non-empty string', () => {
  const trip = fakeTrip({ destinationName: 'Park', wrongTurns: 0, speedingEvents: 0 });
  const ctx = buildRevisitContext(trip);
  assert.ok(ctx.length > 0, 'context must be non-empty');
});

test('buildRevisitContext references the destination name', () => {
  const trip = fakeTrip({ destinationName: 'Airport' });
  const ctx = buildRevisitContext(trip);
  assert.ok(ctx.includes('Airport'), `destination name missing from context: ${ctx}`);
});

test('buildRevisitContext pluralises "turn" correctly for one wrong turn', () => {
  const trip = fakeTrip({ destinationName: 'Mall', wrongTurns: 1 });
  const ctx = buildRevisitContext(trip);
  assert.ok(ctx.includes('missed 1 turn'), ctx);
  assert.ok(!ctx.includes('missed 1 turns'), ctx);
});

test('buildRevisitContext pluralises "time" correctly for one speeding event', () => {
  const trip = fakeTrip({ destinationName: 'Mall', speedingEvents: 1 });
  const ctx = buildRevisitContext(trip);
  assert.ok(ctx.includes('sped 1 time'), ctx);
  assert.ok(!ctx.includes('sped 1 times'), ctx);
});

test('buildRevisitContext labels the trip "today" when date is now', () => {
  const trip = fakeTrip({ destinationName: 'Coffee Shop', date: new Date().toISOString() });
  const ctx = buildRevisitContext(trip);
  assert.ok(ctx.includes('today'), `expected "today" in context: ${ctx}`);
});

test('buildRevisitContext labels the trip "yesterday" when date is ~1 day ago', () => {
  const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const trip = fakeTrip({ destinationName: 'Diner', date: yesterday });
  const ctx = buildRevisitContext(trip);
  assert.ok(ctx.includes('yesterday'), `expected "yesterday" in context: ${ctx}`);
});

test('buildRevisitContext uses "<N> days ago" for trips 3+ days old', () => {
  const threeDaysAgo = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000).toISOString();
  const trip = fakeTrip({ destinationName: 'Gym', date: threeDaysAgo });
  const ctx = buildRevisitContext(trip);
  assert.ok(ctx.includes('days ago'), `expected "days ago" in context: ${ctx}`);
});

// ─── driverName personalisation ──────────────────────────────────────────────

test('buildRevisitContext with driverName differs from generic version', () => {
  const trip = fakeTrip({ destinationName: 'Coffee Shop', wrongTurns: 1 });
  const generic = buildRevisitContext(trip);
  const named   = buildRevisitContext(trip, 'Karen');
  assert.notEqual(named, generic, 'context with driverName must differ from generic context');
  assert.ok(named.includes('Karen'), `driver name must appear in named context: ${named}`);
  assert.ok(!generic.includes('Karen'), `driver name must NOT appear in generic context: ${generic}`);
});

test('buildRevisitContext with driverName includes name-address hint', () => {
  const trip = fakeTrip({ destinationName: 'Gym', wrongTurns: 0, speedingEvents: 0 });
  const ctx = buildRevisitContext(trip, 'Dave');
  assert.ok(ctx.includes('Dave'), `driver name must be in context: ${ctx}`);
});

test('buildRevisitContext without driverName produces unchanged output (no name hint)', () => {
  const trip = fakeTrip({ destinationName: 'Park', wrongTurns: 0, speedingEvents: 0 });
  const ctx = buildRevisitContext(trip);
  assert.ok(!ctx.includes("Driver's name"), `no name hint expected when driverName is omitted: ${ctx}`);
});

test('buildRevisitContext treats an empty driverName as the generic context', () => {
  const trip = fakeTrip({ destinationName: 'Park', wrongTurns: 0, speedingEvents: 0 });
  const generic = buildRevisitContext(trip, undefined);
  const blankName = buildRevisitContext(trip, '');

  assert.strictEqual(
    blankName,
    generic,
    `an empty driver name must not produce a blank address hint: ${blankName}`,
  );
});

test('scheduleRevisitInsult passes driverName into context when provided', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Gym', wrongTurns: 1 }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Gym', (ctx) => fired.push(ctx), { driverName: 'Karen', schedule });
  fireAll();

  assert.strictEqual(fired.length, 1);
  assert.ok(fired[0]!.includes('Karen'), `driver name must appear in fired context: ${fired[0]}`);
});

test('scheduleRevisitInsult without driverName produces generic context', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Mall', wrongTurns: 0 }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Mall', (ctx) => fired.push(ctx), { schedule });
  fireAll();

  assert.strictEqual(fired.length, 1);
  assert.ok(!fired[0]!.includes("Driver's name"), `no name hint expected in generic context: ${fired[0]}`);
});

// ─── isBusy guard: speak-channel suppression ─────────────────────────────────

test('scheduleRevisitInsult suppresses the quip when isBusy returns true at fire time', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Coffee Shop' }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  // isBusy always returns true — channel is occupied
  await scheduleRevisitInsult('Coffee Shop', (ctx) => fired.push(ctx), {
    schedule,
    isBusy: () => true,
  });

  fireAll(); // timer elapses while channel is busy

  assert.strictEqual(fired.length, 0, 'quip must be suppressed when isBusy returns true at fire time');
});

test('scheduleRevisitInsult fires the quip when isBusy returns false at fire time', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Gym' }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Gym', (ctx) => fired.push(ctx), {
    schedule,
    isBusy: () => false,
  });

  fireAll();

  assert.strictEqual(fired.length, 1, 'quip must fire when isBusy returns false');
});

test('scheduleRevisitInsult fires the quip when isBusy is not supplied (default is not busy)', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Library' }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  // No isBusy supplied — should behave as if channel is free
  await scheduleRevisitInsult('Library', (ctx) => fired.push(ctx), { schedule });

  fireAll();

  assert.strictEqual(fired.length, 1, 'quip must fire when isBusy is omitted');
});

test('scheduleRevisitInsult isBusy is checked at fire time, not at schedule time', async () => {
  // Channel starts busy but becomes free before the timer fires.
  await saveTripSummary(fakeTrip({ destinationName: 'Mall' }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  let busy = true;
  await scheduleRevisitInsult('Mall', (ctx) => fired.push(ctx), {
    schedule,
    isBusy: () => busy,
  });

  // Channel clears before the timer fires
  busy = false;
  fireAll();

  assert.strictEqual(fired.length, 1, 'quip must fire when isBusy was true at schedule time but false at fire time');
});

test('scheduleRevisitInsult still returns a timer ID even when isBusy will suppress the quip', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Target' }));

  const { schedule } = makeScheduler();

  const timer = await scheduleRevisitInsult('Target', () => {}, {
    schedule,
    isBusy: () => true,
  });

  // The timer is scheduled (returning a non-null ID) regardless of isBusy;
  // isBusy is only consulted at fire time.
  assert.ok(timer !== null, 'timer ID must be returned even when isBusy will suppress the quip');
});

test('scheduleRevisitInsult suppresses quip when both driverName and isBusy are set and channel is busy', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Airport', wrongTurns: 1 }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Airport', (ctx) => fired.push(ctx), {
    driverName: 'Dave',
    schedule,
    isBusy: () => true,
  });

  fireAll();

  assert.strictEqual(fired.length, 0, 'quip must be suppressed even when driverName is set, if channel is busy');
});

test('scheduleRevisitInsult fires with driverName when isBusy returns false', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Airport', wrongTurns: 1 }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Airport', (ctx) => fired.push(ctx), {
    driverName: 'Dave',
    schedule,
    isBusy: () => false,
  });

  fireAll();

  assert.strictEqual(fired.length, 1, 'quip must fire when driverName is set and channel is free');
  assert.ok(fired[0]!.includes('Dave'), `driver name must appear in context: ${fired[0]}`);
});

test('scheduleGuardedRevisitQuip fires only once when isBusy flickers free twice', () => {
  const calls: Array<{ fn: () => void; delayMs: number }> = [];
  const schedule = (fn: () => void, ms: number) => {
    calls.push({ fn, delayMs: ms });
    return 0 as unknown as ReturnType<typeof setTimeout>;
  };
  const fired: string[] = [];
  let poll = 0;

  scheduleGuardedRevisitQuip('Back again.', (context) => fired.push(context), {
    schedule,
    // The channel flickers free on polls 2 and 4. The free result on poll 2
    // must end the retry loop, so poll 4 cannot queue a duplicate quip.
    isBusy: () => ![2, 4].includes(++poll),
  });

  calls[0]!.fn(); // poll 1: busy → schedule a retry
  assert.strictEqual(calls.length, 2, 'a busy initial poll must schedule one retry');

  calls[1]!.fn(); // poll 2: free → fire once and stop retrying

  assert.strictEqual(fired.length, 1, 'the first free poll must fire exactly one quip');
  assert.strictEqual(poll, 2, 'the retry loop must stop after the first free poll');
  assert.strictEqual(calls.length, 2, 'a fired quip must not schedule later retries');
});

// ─── shouldAbort cancellation guard ──────────────────────────────────────────

test('scheduleRevisitInsult aborts at fire time when shouldAbort returns true', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Coffee Shop' }));

  const { schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  await scheduleRevisitInsult('Coffee Shop', (ctx) => fired.push(ctx), {
    schedule,
    shouldAbort: () => true, // destination changed before timer fires
  });

  fireAll();

  assert.strictEqual(fired.length, 0, 'quip must be abandoned when shouldAbort is true at fire time');
});

test('scheduleRevisitInsult aborts a retry when shouldAbort turns true mid-retry', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Coffee Shop' }));

  const calls: Array<{ fn: () => void; delayMs: number }> = [];
  const schedule = (fn: () => void, ms: number) => {
    calls.push({ fn, delayMs: ms });
    return 0 as unknown as ReturnType<typeof setTimeout>;
  };
  const fired: string[] = [];

  let aborted = false;
  let pollCount = 0;
  // channel is always busy, abort becomes true on the second poll
  await scheduleRevisitInsult('Coffee Shop', (ctx) => fired.push(ctx), {
    schedule,
    isBusy: () => true,
    shouldAbort: () => {
      // abort after the first retry tick fires (i.e. at the second isBusy check)
      return ++pollCount > 1;
    },
  });

  // Fire initial timer → busy, shouldAbort false → retry scheduled
  calls[0]!.fn();
  assert.strictEqual(fired.length, 0);
  assert.strictEqual(calls.length, 2, 'one retry must be scheduled');

  // Fire retry → shouldAbort is now true → bail out without firing or scheduling more
  calls[1]!.fn();
  assert.strictEqual(fired.length, 0, 'quip must not fire after shouldAbort turns true mid-retry');
  assert.strictEqual(calls.length, 2, 'no further retries must be scheduled after shouldAbort');
});

// ─── source-code wiring guards ────────────────────────────────────────────────

test('map.tsx wires isBusy using navSpeakBusyRef, voiceTurnBusyRef, and avatarActiveRef', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  assert.ok(
    src.includes('isBusy:'),
    'map.tsx must pass an isBusy option to scheduleRevisitInsult',
  );
  assert.ok(
    src.includes('navSpeakBusyRef.current'),
    'map.tsx isBusy must check navSpeakBusyRef.current',
  );
});

test('map.tsx wires shouldAbort using the revisitGen generation counter', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  assert.ok(
    src.includes('shouldAbort:'),
    'map.tsx must pass a shouldAbort option to scheduleRevisitInsult',
  );
  assert.ok(
    src.includes('revisitGenRef.current !== revisitGen'),
    'map.tsx shouldAbort must compare revisitGenRef.current to the captured revisitGen',
  );
});

test('map.tsx increments revisitGen before visitedYesterday — stale retry for A cannot fire when driver picks B via yesterday path', () => {
  // Guard: the generation bump must appear BEFORE the visitedYesterday branch so that
  // a pending retry for destination A is cancelled even when destination B takes the
  // fast-path (visitedYesterday) that skips scheduleRevisitInsult entirely.
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  const genBumpIdx = src.indexOf('revisitGen = ++revisitGenRef.current');
  const visitedYesterdayIdx = src.indexOf('visitedYesterday(place, freshSaved)');

  assert.ok(genBumpIdx !== -1, 'revisitGen bump must exist in map.tsx');
  assert.ok(visitedYesterdayIdx !== -1, 'visitedYesterday branch must exist in map.tsx');
  assert.ok(
    genBumpIdx < visitedYesterdayIdx,
    'revisitGen must be incremented BEFORE the visitedYesterday branch so a retry for ' +
    'the previous destination is cancelled even on the yesterday fast-path',
  );
});

// ─── isBusy retry loop ────────────────────────────────────────────────────────

test('scheduleRevisitInsult retries and fires on the second poll when isBusy clears after the first attempt', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Coffee Shop' }));

  const calls: Array<{ fn: () => void; delayMs: number }> = [];
  const schedule = (fn: () => void, ms: number) => {
    calls.push({ fn, delayMs: ms });
    return 0 as unknown as ReturnType<typeof setTimeout>;
  };
  const fired: string[] = [];

  let pollCount = 0;
  // busy on the first isBusy check (initial fire), free on the second (first retry)
  await scheduleRevisitInsult('Coffee Shop', (ctx) => fired.push(ctx), {
    schedule,
    isBusy: () => pollCount++ === 0,
  });

  // Fire the initial REVISIT_DELAY_MS timer — channel is busy → retry is scheduled
  assert.strictEqual(calls.length, 1, 'only the initial timer must be scheduled before it fires');
  calls[0]!.fn();

  assert.strictEqual(fired.length, 0, 'quip must not fire when channel is busy on the first poll');
  assert.strictEqual(calls.length, 2, 'a retry timer must be scheduled after the first busy poll');
  assert.strictEqual(calls[1]!.delayMs, REVISIT_RETRY_INTERVAL_MS,
    `retry interval must be ${REVISIT_RETRY_INTERVAL_MS} ms`);

  // Fire the retry timer — channel is now free → quip fires
  calls[1]!.fn();
  assert.strictEqual(fired.length, 1, 'quip must fire on the second poll when the channel clears');
});

test('scheduleRevisitInsult abandons the quip after the deadline if isBusy never clears', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Coffee Shop' }));

  const calls: Array<{ fn: () => void; delayMs: number }> = [];
  const schedule = (fn: () => void, ms: number) => {
    calls.push({ fn, delayMs: ms });
    return 0 as unknown as ReturnType<typeof setTimeout>;
  };
  const fired: string[] = [];

  await scheduleRevisitInsult('Coffee Shop', (ctx) => fired.push(ctx), {
    schedule,
    isBusy: () => true, // channel never clears
  });

  // Drain every timer the retry loop schedules until no new ones are added
  let i = 0;
  while (i < calls.length) {
    calls[i]!.fn();
    i++;
  }

  assert.strictEqual(fired.length, 0, 'quip must be abandoned after the deadline when isBusy never clears');

  // The loop must terminate: at most 1 initial + ceil(deadline / interval) + 1 calls
  const maxCalls = 1 + Math.ceil(REVISIT_RETRY_DEADLINE_MS / REVISIT_RETRY_INTERVAL_MS) + 1;
  assert.ok(
    calls.length <= maxCalls,
    `retry loop must be bounded by the deadline — got ${calls.length} calls, max ${maxCalls}`,
  );
});

// ─── driverName passthrough guard ─────────────────────────────────────────────
// Confirm map.tsx passes `driverName || undefined` so a set name reaches
// buildRevisitContext. A bare call or an empty-string passthrough would
// silently suppress the name hint without any visible error.

test('map.tsx calls scheduleRevisitInsult with { driverName: driverName || undefined }', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  assert.ok(
    src.includes('driverName: driverName || undefined'),
    'map.tsx must pass { driverName: driverName || undefined } to scheduleRevisitInsult ' +
    'so an empty string never silently suppresses the driver\'s name',
  );
});

test('map.tsx reads the live driverName from useRage at the top of MapScreen', () => {
  const src = readMapSource();
  const mapScreenStart = src.indexOf('export default function MapScreen()');
  const rageHookEnd = src.indexOf('} = useRage();', mapScreenStart);

  assert.ok(mapScreenStart !== -1, 'map.tsx must define MapScreen');
  assert.ok(rageHookEnd !== -1, 'MapScreen must read its live rage state from useRage()');

  const rageHookFields = src.slice(mapScreenStart, rageHookEnd);
  assert.match(
    rageHookFields,
    /\bdriverName,\s*\n\s*setDriverName,/,
    'MapScreen must destructure driverName directly from useRage() so context re-renders ' +
    'supply the live name to the revisit scheduler instead of a mount-time snapshot',
  );
  assert.ok(
    !rageHookFields.includes('driverNameRef'),
    'MapScreen must not substitute a stale driverName ref for the live useRage() value',
  );
});

// ─── source-code wiring guard ─────────────────────────────────────────────────
// Verify that map.tsx still delegates to scheduleRevisitInsult rather than
// having reverted to its own inline setTimeout block.

test('map.tsx imports and calls scheduleRevisitInsult (not inlined setTimeout)', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  assert.ok(
    src.includes("from '@/lib/revisitInsult'") || src.includes('from "@/lib/revisitInsult"'),
    'map.tsx must import from @/lib/revisitInsult',
  );
  assert.ok(
    src.includes('scheduleRevisitInsult('),
    'map.tsx must call scheduleRevisitInsult()',
  );
  // The raw inline pattern must be gone
  assert.ok(
    !src.includes("setTimeout(() => fireEvent('destination_revisit'"),
    'map.tsx must not contain the old inline setTimeout for destination_revisit',
  );
});

// ─── X/END cancel-flow wiring guard (#599) ────────────────────────────────────
// The driver taps the X ("END") button mid-route → RouteBottomSheet fires its
// onStop prop → map.tsx's onStop handler calls stopDrive → stopDrive clears
// revisitTimerRef via clearTimeout before the 3 500 ms window can elapse.
// These guards lock in each link of that chain at the source level.

function readMobileSource(rel: string): string {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  return readFileSync(join(dir, rel), 'utf8');
}

test('RouteBottomSheet X/END button (testID "stop-drive") invokes the onStop prop', () => {
  const src = readMobileSource('../components/RouteBottomSheet.tsx');
  const btnIdx = src.indexOf('testID="stop-drive"');
  assert.ok(btnIdx !== -1, 'RouteBottomSheet must render the stop-drive END button');
  const window = src.slice(btnIdx, btnIdx + 200);
  assert.ok(
    window.includes('onPress={onStop}'),
    `stop-drive button must wire onPress to the onStop prop: ${window}`,
  );
});

test('map.tsx wires RouteBottomSheet onStop to stopDrive', () => {
  const src = readMobileSource('../app/map.tsx');
  const onStopIdx = src.indexOf('onStop={');
  assert.ok(onStopIdx !== -1, 'map.tsx must pass an onStop prop to RouteBottomSheet');
  // The handler body (a short inline callback) must reach stopDrive.
  const handlerWindow = src.slice(onStopIdx, onStopIdx + 2000);
  assert.ok(
    handlerWindow.includes('stopDrive('),
    'map.tsx onStop handler must call stopDrive so the X/END tap reaches the timer cleanup',
  );
});

test('stopDrive clears revisitTimerRef with clearTimeout before the 3.5 s window elapses', () => {
  const src = readMobileSource('../app/map.tsx');
  const start = src.indexOf('const stopDrive = useCallback');
  assert.ok(start !== -1, 'map.tsx must declare stopDrive via useCallback');
  // stopDrive's body ends before the unmount-ref mirror that follows it.
  const end = src.indexOf('stopDriveOnUnmountRef', start);
  const body = src.slice(start, end === -1 ? undefined : end);
  assert.ok(
    body.includes('clearTimeout(revisitTimerRef.current)'),
    'stopDrive must call clearTimeout on revisitTimerRef so a cleared destination never fires a ghost revisit quip',
  );
  assert.ok(
    body.includes('revisitTimerRef.current = null'),
    'stopDrive must null out revisitTimerRef after clearing it',
  );
  assert.ok(
    /revisitGenRef\.current\+\+|revisitGenRef\.current\s*\+=\s*1/.test(body),
    'stopDrive must also bump revisitGenRef so an in-flight async lookup cannot re-arm the timer',
  );
});

// ─── #604: visitedYesterday fast path must not talk over the route announcement ─

test('scheduleGuardedRevisitQuip fires the given context after REVISIT_DELAY_MS when channel free', () => {
  const { calls, schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  scheduleGuardedRevisitQuip('Back again? Yesterday.', (ctx) => fired.push(ctx), { schedule });

  assert.strictEqual(calls.length, 1, 'exactly one setTimeout call expected');
  assert.strictEqual(calls[0]!.delayMs, REVISIT_DELAY_MS, `delay must be ${REVISIT_DELAY_MS} ms`);
  assert.strictEqual(fired.length, 0, 'quip must not fire synchronously');

  fireAll();
  assert.deepStrictEqual(fired, ['Back again? Yesterday.']);
});

test('scheduleGuardedRevisitQuip suppresses the quip while isBusy is true, retries when it clears', () => {
  const calls: Array<{ fn: () => void; delayMs: number }> = [];
  const schedule = (fn: () => void, ms: number) => {
    calls.push({ fn, delayMs: ms });
    return 0 as unknown as ReturnType<typeof setTimeout>;
  };
  const fired: string[] = [];
  let busy = true;

  scheduleGuardedRevisitQuip('Back again?', (ctx) => fired.push(ctx), {
    schedule,
    isBusy: () => busy,
  });

  // Initial delay elapses while the route announcement is still playing.
  calls[0]!.fn();
  assert.strictEqual(fired.length, 0, 'quip must NOT fire while the speak channel is busy');
  assert.strictEqual(calls.length, 2, 'a retry must be scheduled while busy');
  assert.strictEqual(calls[1]!.delayMs, REVISIT_RETRY_INTERVAL_MS);

  // Channel clears — retry fires the quip.
  busy = false;
  calls[1]!.fn();
  assert.strictEqual(fired.length, 1, 'quip must fire once the channel clears');
});

test('scheduleGuardedRevisitQuip respects shouldAbort mid-retry', () => {
  const calls: Array<{ fn: () => void }> = [];
  const schedule = (fn: () => void) => {
    calls.push({ fn });
    return 0 as unknown as ReturnType<typeof setTimeout>;
  };
  const fired: string[] = [];
  let aborted = false;

  scheduleGuardedRevisitQuip('Back again?', (ctx) => fired.push(ctx), {
    schedule,
    isBusy: () => true,
    shouldAbort: () => aborted,
  });

  calls[0]!.fn(); // busy → retry scheduled
  aborted = true; // driver cleared destination mid-retry
  calls[1]!.fn();
  assert.strictEqual(fired.length, 0, 'quip must be silenced after shouldAbort turns true');
  assert.strictEqual(calls.length, 2, 'no further retry after abort');
});

test('map.tsx visitedYesterday branch routes through scheduleGuardedRevisitQuip with the busy guard', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  // The immediate fireEvent call must be gone — no direct destination_revisit
  // fire inside the visitedYesterday branch.
  const branchStart = src.indexOf('if (visitedYesterday(');
  assert.ok(branchStart !== -1, 'map.tsx must contain the visitedYesterday branch');
  const window = src.slice(branchStart, branchStart + 900);
  assert.ok(
    !/^\s*fireEvent\('destination_revisit'/m.test(window),
    'visitedYesterday branch must not call fireEvent directly (races the route announcement)',
  );
  assert.ok(
    window.includes('scheduleGuardedRevisitQuip('),
    'visitedYesterday branch must schedule via scheduleGuardedRevisitQuip',
  );
  assert.ok(
    window.includes('navSpeakBusyRef.current'),
    'visitedYesterday branch must pass an isBusy guard that reads navSpeakBusyRef',
  );
  assert.ok(
    window.includes('revisitGenRef.current !== revisitGen'),
    'visitedYesterday branch must pass a shouldAbort guard wired to revisitGenRef',
  );
});

// ─── preview vs. commit (#600) ────────────────────────────────────────────────
// A driver tapping a search-result row only opens the place profile card
// (a PREVIEW). The revisit timer must only be scheduled by pickDestination,
// which runs when the driver COMMITS to a route (Directions button, saved
// place, home/work shortcut). Tap → dismiss must never leave a timer running.

function readMapSource(): string {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  return readFileSync(join(dir, '../app/map.tsx'), 'utf8');
}

test('map.tsx has exactly one scheduleRevisitInsult call site, inside pickDestination after the route resolves', () => {
  const src = readMapSource();

  // Exactly one call site (the import line does not include an open paren).
  const callSites = src.split('scheduleRevisitInsult(').length - 1;
  assert.strictEqual(
    callSites, 1,
    'scheduleRevisitInsult must be called from exactly ONE place (pickDestination) — ' +
    'a second call site risks scheduling the timer on a preview path',
  );

  const pickIdx = src.indexOf('const pickDestination');
  const routeSetIdx = src.indexOf('setRoute(r)', pickIdx);
  const callIdx = src.indexOf('scheduleRevisitInsult(');
  assert.ok(pickIdx !== -1, 'pickDestination must exist in map.tsx');
  assert.ok(routeSetIdx !== -1, 'pickDestination must set the confirmed route');
  assert.ok(
    callIdx > routeSetIdx,
    'scheduleRevisitInsult must run AFTER the route is confirmed (setRoute) inside ' +
    'pickDestination — never on a preview/profile-card tap',
  );
});

test('map.tsx result-row tap previews the place (setProfilePlace) instead of committing via pickDestination', () => {
  const src = readMapSource();

  // The result-row onPress must route non-save taps to the profile card,
  // not straight to pickDestination (which would schedule the revisit timer).
  assert.ok(
    /if \(pendingSaveSlot\) \{[^}]*pickDestination\(place\);[^}]*\} else \{\s*setProfilePlace\(place\);/s.test(src),
    'result-row tap must call setProfilePlace(place) (preview) unless assigning home/work — ' +
    'calling pickDestination directly would schedule the revisit quip for an unconfirmed destination',
  );
  // Same rule for the AI restaurant-pick rows.
  assert.ok(
    /if \(pendingSaveSlot\) \{[^}]*pickDestination\(pick\.place\);[^}]*\} else \{\s*setProfilePlace\(pick\.place\);/s.test(src),
    'AI-pick row tap must preview via setProfilePlace(pick.place), not commit via pickDestination',
  );
});

test('map.tsx profile card dismiss clears the preview without a route commit', () => {
  const src = readMapSource();
  assert.ok(
    src.includes('onDismiss={() => setProfilePlace(null)}'),
    'PlaceProfileCard must dismiss by clearing profilePlace — no pickDestination, no revisit timer',
  );
  // The commit path is the Directions button, which closes the card and THEN commits.
  const onDirectionsIdx = src.indexOf('onDirections={(m) => {');
  assert.ok(onDirectionsIdx !== -1, 'PlaceProfileCard must expose an onDirections commit handler');
  const commitIdx = src.indexOf('pickDestination(p, m)', onDirectionsIdx);
  assert.ok(
    commitIdx !== -1,
    'onDirections (the commit) must be the path that calls pickDestination for a profiled place',
  );
});

test('preview tap → dismiss fires no revisit quip; committing afterwards fires it once', async () => {
  // Behavioral simulation of the map wiring: a preview never touches
  // scheduleRevisitInsult, so tap → dismiss leaves zero timers. Only the
  // commit (pickDestination) schedules — and then the quip fires normally.
  await saveTripSummary(fakeTrip({ destinationName: 'Starbucks' }));

  const { calls, schedule, fireAll } = makeScheduler();
  const fired: string[] = [];

  // 1. Driver taps the result row → profile card opens. (Preview: no scheduling.)
  // 2. Driver dismisses the card. Still no scheduling.
  assert.strictEqual(calls.length, 0, 'preview + dismiss must schedule nothing');
  fireAll();
  assert.strictEqual(fired.length, 0, 'no revisit quip may fire for a previewed-only destination');

  // 3. Driver re-opens the card and hits Directions → pickDestination commits.
  await scheduleRevisitInsult('Starbucks', (ctx) => fired.push(ctx), { schedule });
  assert.strictEqual(calls.length, 1, 'commit must schedule exactly one revisit timer');
  fireAll();
  assert.strictEqual(fired.length, 1, 'revisit quip fires exactly once after a real commit');
});
