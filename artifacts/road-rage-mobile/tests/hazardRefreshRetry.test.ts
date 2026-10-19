/**
 * Tests for the refreshHazards retry logic in map.tsx.
 *
 * refreshHazards calls fetchNearbyHazards; if that call throws/rejects it
 * schedules a single retry 2 000 ms later. If the retry also fails it emits
 * console.warn with a specific message. setHazards must NEVER be called with
 * stale/undefined data on either failure path.
 *
 * Three behaviours verified:
 *   1. Double failure → setHazards never called, console.warn fires with the
 *      exact expected message, the retry fires after ~2 s (not before).
 *   2. First failure + retry success → setHazards called once with the correct
 *      data, no console.warn emitted.
 *   3. First call succeeds → setHazards called immediately, no retry scheduled.
 *
 * Two test layers:
 *   A. Source-level wiring — reads map.tsx and asserts the exact production
 *      strings are present; catches silent regressions in the real component.
 *   B. Pure-logic mirror — re-implements the retry contract in plain JS and
 *      drives it with fake timers; keeps tests fast and dependency-free.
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

// ── A. Source-level wiring ────────────────────────────────────────────────────

test('map.tsx defines refreshHazards as a useCallback', () => {
  assert.ok(
    mapSrc.includes('const refreshHazards = useCallback('),
    'Expected: const refreshHazards = useCallback( in map.tsx',
  );
});

test('map.tsx calls fetchNearbyHazards inside refreshHazards', () => {
  const refreshIdx = mapSrc.indexOf('const refreshHazards = useCallback(');
  assert.ok(refreshIdx !== -1, 'refreshHazards must be defined in map.tsx');
  // Use the deps array closing bracket as the body boundary so inner `const`
  // declarations (e.g. filterSuppressed) don't truncate the slice prematurely.
  const depsEnd = mapSrc.indexOf('[setHazards]', refreshIdx);
  const body = mapSrc.slice(refreshIdx, depsEnd === -1 ? refreshIdx + 2000 : depsEnd + 12);
  assert.ok(
    body.includes('fetchNearbyHazards(lat, lon)'),
    'refreshHazards must call fetchNearbyHazards(lat, lon)',
  );
});

test('map.tsx retries inside a .catch() handler', () => {
  const refreshIdx = mapSrc.indexOf('const refreshHazards = useCallback(');
  assert.ok(refreshIdx !== -1, 'refreshHazards must be defined in map.tsx');
  // The first .catch on the initial fetch (ignores the error and schedules retry)
  const catchIdx = mapSrc.indexOf('.catch(() => {', refreshIdx);
  assert.ok(
    catchIdx !== -1,
    'refreshHazards must have a .catch(() => { ... }) block for the first failure',
  );
});

test('map.tsx schedules the retry with a 2 000 ms setTimeout', () => {
  const refreshIdx = mapSrc.indexOf('const refreshHazards = useCallback(');
  assert.ok(refreshIdx !== -1);
  const catchIdx = mapSrc.indexOf('.catch(() => {', refreshIdx);
  assert.ok(catchIdx !== -1);
  // The setTimeout scheduling the retry must appear inside the first catch block
  const timeoutIdx = mapSrc.indexOf('}, 2000)', catchIdx);
  assert.ok(
    timeoutIdx !== -1,
    'The retry setTimeout must use a 2000 ms delay — changing this value breaks the 2-second retry window',
  );
});

test('map.tsx emits the exact console.warn message on double failure', () => {
  assert.ok(
    mapSrc.includes(
      "console.warn('[hazards] refresh failed after retry — pins may be stale', err)",
    ),
    "Expected: console.warn('[hazards] refresh failed after retry — pins may be stale', err) in map.tsx",
  );
});

test('map.tsx second catch captures (err: unknown) before logging it', () => {
  const warnIdx = mapSrc.indexOf(
    "console.warn('[hazards] refresh failed after retry — pins may be stale', err)",
  );
  assert.ok(warnIdx !== -1, 'console.warn line must exist');
  // Walk back to find the enclosing .catch
  const catchBeforeWarn = mapSrc.lastIndexOf('.catch((err: unknown) => {', warnIdx);
  assert.ok(
    catchBeforeWarn !== -1,
    "The console.warn must be inside a .catch((err: unknown) => { ... }) handler",
  );
  assert.ok(
    catchBeforeWarn < warnIdx,
    '.catch((err: unknown) must appear before the console.warn call',
  );
});

test('map.tsx warns message appears inside the retry setTimeout callback', () => {
  const refreshIdx = mapSrc.indexOf('const refreshHazards = useCallback(');
  assert.ok(refreshIdx !== -1);
  // The setTimeout retry block
  const timeoutStart = mapSrc.indexOf('setTimeout(() => {', refreshIdx);
  assert.ok(timeoutStart !== -1, 'setTimeout must be present inside refreshHazards');
  const timeoutEnd = mapSrc.indexOf('}, 2000)', timeoutStart);
  assert.ok(timeoutEnd !== -1);
  const retryBlock = mapSrc.slice(timeoutStart, timeoutEnd);
  assert.ok(
    retryBlock.includes("[hazards] refresh failed after retry — pins may be stale"),
    'console.warn must be inside the setTimeout retry block, not the outer catch',
  );
});

// ── B. Pure-logic mirror ──────────────────────────────────────────────────────
// Re-implements the retry contract so the behaviour can be verified with fake
// timers without rendering the React component.

/** Mirrors the refreshHazards useCallback body. */
function makeRefreshHazards(
  fetchFn: (lat: number, lon: number) => Promise<unknown[]>,
  setHazards: (h: unknown[]) => void,
  warn: (...args: unknown[]) => void,
) {
  return (lat: number, lon: number) => {
    fetchFn(lat, lon)
      .then(setHazards)
      .catch(() => {
        setTimeout(() => {
          fetchFn(lat, lon)
            .then(setHazards)
            .catch((err: unknown) => {
              warn('[hazards] refresh failed after retry — pins may be stale', err);
            });
        }, 2000);
      });
  };
}

/** Flush all pending microtasks (Promise resolution callbacks). */
async function flushMicrotasks() {
  // Two rounds of Promise.resolve() is enough to drain a two-level .then/.catch chain.
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

// ── B1. Double failure ────────────────────────────────────────────────────────

test('double failure: setHazards is never called', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let setHazardsCalls = 0;
  const warn = () => {};
  const alwaysFail = async () => { throw new Error('network error'); };
  const refresh = makeRefreshHazards(alwaysFail, () => { setHazardsCalls++; }, warn);

  refresh(37.77, -122.42);
  await flushMicrotasks();

  // Trigger the 2 000 ms retry
  t.mock.timers.tick(2000);
  await flushMicrotasks();

  assert.equal(setHazardsCalls, 0, 'setHazards must not be called when both fetches fail');
});

test('double failure: console.warn fires with the exact expected message', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const warnings: Array<[string, unknown]> = [];
  const alwaysFail = async () => { throw new Error('network down'); };
  const refresh = makeRefreshHazards(
    alwaysFail,
    () => {},
    (msg: unknown, err: unknown) => { warnings.push([msg as string, err]); },
  );

  refresh(37.77, -122.42);
  await flushMicrotasks();
  t.mock.timers.tick(2000);
  await flushMicrotasks();

  assert.equal(warnings.length, 1, 'console.warn must be called exactly once on double failure');
  assert.equal(
    warnings[0][0],
    '[hazards] refresh failed after retry — pins may be stale',
    'warn message must match the exact string in map.tsx',
  );
});

test('double failure: console.warn receives the thrown error as the second argument', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const retryError = new Error('retry-network-error');
  let callCount = 0;
  const failTwice = async () => { callCount++; throw retryError; };
  let warnErr: unknown;
  const refresh = makeRefreshHazards(failTwice, () => {}, (_msg, err) => { warnErr = err; });

  refresh(37.77, -122.42);
  await flushMicrotasks();
  t.mock.timers.tick(2000);
  await flushMicrotasks();

  assert.equal(warnErr, retryError, 'warn must receive the thrown error object');
});

// ── B2. Retry timing — must fire after 2 000 ms, not before ─────────────────

test('retry does NOT fire before 2 000 ms', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const warnings: string[] = [];
  const alwaysFail = async () => { throw new Error('x'); };
  const refresh = makeRefreshHazards(alwaysFail, () => {}, (msg: unknown) => { warnings.push(msg as string); });

  refresh(37.77, -122.42);
  await flushMicrotasks();

  // Advance to 1 999 ms — just before the 2-second mark
  t.mock.timers.tick(1999);
  await flushMicrotasks();

  assert.equal(warnings.length, 0, 'console.warn must not fire before the 2 000 ms retry delay');
});

test('retry fires at exactly 2 000 ms', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const warnings: string[] = [];
  const alwaysFail = async () => { throw new Error('x'); };
  const refresh = makeRefreshHazards(alwaysFail, () => {}, (msg: unknown) => { warnings.push(msg as string); });

  refresh(37.77, -122.42);
  await flushMicrotasks();

  t.mock.timers.tick(1999);
  await flushMicrotasks();
  assert.equal(warnings.length, 0, 'not yet at 1 999 ms');

  t.mock.timers.tick(1); // exactly 2 000 ms total
  await flushMicrotasks();

  assert.equal(warnings.length, 1, 'console.warn must fire at exactly 2 000 ms');
});

// ── B3. First failure + retry success ─────────────────────────────────────────

test('first fail + retry success: setHazards called once with correct data', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const freshHazards = [{ id: 'hz-1', kind: 'police' as const }];
  let callCount = 0;
  const failThenSucceed = async () => {
    callCount++;
    if (callCount === 1) throw new Error('first failure');
    return freshHazards;
  };

  const received: unknown[][] = [];
  const warnings: string[] = [];
  const refresh = makeRefreshHazards(failThenSucceed, (h) => received.push(h as unknown[]), (msg: unknown) => { warnings.push(msg as string); });

  refresh(37.77, -122.42);
  await flushMicrotasks();

  // First call failed — no data yet
  assert.equal(received.length, 0, 'setHazards must not be called after first failure');
  assert.equal(warnings.length, 0, 'no warn yet — retry not fired');

  // Trigger retry
  t.mock.timers.tick(2000);
  await flushMicrotasks();

  assert.equal(received.length, 1, 'setHazards must be called once after successful retry');
  assert.deepEqual(received[0], freshHazards, 'setHazards must receive the fresh hazard data');
  assert.equal(warnings.length, 0, 'console.warn must NOT fire when the retry succeeds');
});

test('first fail + retry success: fetchNearbyHazards is called exactly twice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let fetchCallCount = 0;
  const failThenSucceed = async () => {
    fetchCallCount++;
    if (fetchCallCount === 1) throw new Error('x');
    return [];
  };

  const refresh = makeRefreshHazards(failThenSucceed, () => {}, () => {});
  refresh(37.77, -122.42);
  await flushMicrotasks();

  assert.equal(fetchCallCount, 1, 'only the initial fetch has run before the timer fires');

  t.mock.timers.tick(2000);
  await flushMicrotasks();

  assert.equal(fetchCallCount, 2, 'exactly two fetch calls on first-fail + retry path');
});

// ── B4. First call succeeds — no retry needed ─────────────────────────────────

test('first call success: setHazards called immediately', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const freshHazards = [{ id: 'hz-2', kind: 'camera' as const }];
  const alwaysSucceed = async () => freshHazards;

  const received: unknown[][] = [];
  const refresh = makeRefreshHazards(alwaysSucceed, (h) => received.push(h as unknown[]), () => {});

  refresh(37.77, -122.42);
  await flushMicrotasks();

  assert.equal(received.length, 1, 'setHazards must be called on first success');
  assert.deepEqual(received[0], freshHazards, 'setHazards must receive the correct hazards');
});

test('first call success: no retry setTimeout is scheduled', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let fetchCallCount = 0;
  const alwaysSucceed = async () => { fetchCallCount++; return []; };
  const warnings: string[] = [];

  const refresh = makeRefreshHazards(alwaysSucceed, () => {}, (msg: unknown) => { warnings.push(msg as string); });
  refresh(37.77, -122.42);
  await flushMicrotasks();

  // Advance 3 s — if a retry was scheduled it would fire here
  t.mock.timers.tick(3000);
  await flushMicrotasks();

  assert.equal(fetchCallCount, 1, 'fetch must only be called once when the first call succeeds');
  assert.equal(warnings.length, 0, 'no console.warn on a successful first fetch');
});

// ── B5. Coordinates are forwarded correctly to the retry call ─────────────────

test('retry call passes the original lat/lon coordinates unchanged', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const coords: Array<[number, number]> = [];
  const failThenSucceed = async (lat: number, lon: number) => {
    coords.push([lat, lon]);
    if (coords.length === 1) throw new Error('x');
    return [];
  };

  const refresh = makeRefreshHazards(failThenSucceed, () => {}, () => {});
  refresh(40.7128, -74.006); // NYC
  await flushMicrotasks();
  t.mock.timers.tick(2000);
  await flushMicrotasks();

  assert.equal(coords.length, 2, 'two fetch calls made');
  assert.deepEqual(coords[0], [40.7128, -74.006], 'initial call uses correct coordinates');
  assert.deepEqual(coords[1], [40.7128, -74.006], 'retry call must use the same coordinates');
});
