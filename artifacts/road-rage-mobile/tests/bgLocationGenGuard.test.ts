/**
 * Regression test — background location generation guard.
 *
 * startBackgroundLocation() is generation-guarded so ending a trip while the
 * "Always Allow" permission prompt is open (or while the OS is starting the
 * location task) cannot leave background tracking + the Android foreground
 * service running after teardown.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads lib/backgroundLocation.ts and verifies
 *      the exact guard lines that enforce the invariant:
 *        • `_gen` declared at module scope
 *        • `myGen = ++_gen` at the top of startBackgroundLocation
 *        • first check `myGen !== _gen` after requestBackgroundPermissionsAsync
 *        • second check `myGen !== _gen` after startLocationUpdatesAsync
 *        • undo call `stopLocationUpdatesAsync` inside the second guard
 *        • `_gen++` at the top of stopBackgroundLocation
 *      If any of these lines are removed by a refactor the relevant test fails.
 *
 *   2. Pure-logic mirror — implements the generation-counter state machine
 *      locally and exercises every race scenario:
 *        • stop fires between permission-granted and task-started → undo fires
 *        • stop fires before permission resolves → early return, no start
 *        • normal flow (no stop) → returns true, no undo
 *        • two starts overlapping → only the latest one succeeds
 *        • stop called multiple times → gen advances each time
 *        • two stops → gen bumped twice (idempotent with respect to safety)
 *        • restart after stop → fresh gen, succeeds
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

// ── source-level wiring assertions ───────────────────────────────────────────

const src = readFileSync(join(__dir, '../lib/backgroundLocation.ts'), 'utf8');

test('backgroundLocation.ts declares a module-scope _gen counter', () => {
  assert.ok(
    src.includes('let _gen = 0'),
    'Expected: let _gen = 0 at module scope in backgroundLocation.ts — missing means no generation guard',
  );
});

test('startBackgroundLocation increments _gen into myGen at entry', () => {
  assert.ok(
    src.includes('const myGen = ++_gen'),
    'Expected: const myGen = ++_gen inside startBackgroundLocation — missing means the guard token is not captured',
  );
});

test('startBackgroundLocation checks myGen !== _gen after the permission await', () => {
  // The guard must appear after requestBackgroundPermissionsAsync so that a
  // stop() call during the OS prompt is detected before the task is started.
  const permIdx = src.indexOf('requestBackgroundPermissionsAsync');
  assert.ok(permIdx !== -1, 'requestBackgroundPermissionsAsync must be present in the source');

  const guardIdx = src.indexOf('myGen !== _gen', permIdx);
  assert.ok(
    guardIdx !== -1,
    'Expected: myGen !== _gen guard somewhere after requestBackgroundPermissionsAsync',
  );
});

test('startBackgroundLocation checks myGen !== _gen again after startLocationUpdatesAsync', () => {
  // A second independent guard after the OS has started the task catches the
  // race where stop() fires during startLocationUpdatesAsync itself.
  const startIdx = src.indexOf('startLocationUpdatesAsync');
  assert.ok(startIdx !== -1, 'startLocationUpdatesAsync must be present in the source');

  const guardIdx = src.indexOf('myGen !== _gen', startIdx);
  assert.ok(
    guardIdx !== -1,
    'Expected: myGen !== _gen guard somewhere after startLocationUpdatesAsync — missing means a mid-start stop leaves tracking alive',
  );
});

test('startBackgroundLocation calls stopLocationUpdatesAsync inside the post-start guard', () => {
  // When the second guard fires the task is already running — the undo call
  // is the only thing that stops the OS location service + Android service.
  const startIdx = src.indexOf('startLocationUpdatesAsync');
  assert.ok(startIdx !== -1, 'startLocationUpdatesAsync must be present');

  const secondGuardIdx = src.indexOf('myGen !== _gen', src.indexOf('myGen !== _gen') + 1);
  assert.ok(
    secondGuardIdx !== -1,
    'There must be a second myGen !== _gen guard (after startLocationUpdatesAsync)',
  );

  const undoIdx = src.indexOf('stopLocationUpdatesAsync', secondGuardIdx);
  assert.ok(
    undoIdx !== -1,
    'Expected: stopLocationUpdatesAsync after the second myGen !== _gen guard — missing means OS tracking is never torn down on a mid-start stop',
  );
});

test('stopBackgroundLocation increments _gen before any async work', () => {
  // Bumping _gen synchronously is what invalidates concurrent startBackgroundLocation calls.
  const stopFnIdx = src.indexOf('export async function stopBackgroundLocation');
  assert.ok(stopFnIdx !== -1, 'stopBackgroundLocation must be exported from backgroundLocation.ts');

  const genBumpIdx = src.indexOf('_gen++', stopFnIdx);
  assert.ok(
    genBumpIdx !== -1,
    'Expected: _gen++ inside stopBackgroundLocation — missing means in-flight start calls are never invalidated',
  );

  // The bump must come before the first await in stopBackgroundLocation so
  // it is synchronous from the caller's perspective.
  const firstAwaitInStop = src.indexOf('await', stopFnIdx);
  assert.ok(
    genBumpIdx < firstAwaitInStop,
    '_gen++ must appear before the first await in stopBackgroundLocation — otherwise the invalidation is not synchronous',
  );
});

test('stopBackgroundLocation calls stopLocationUpdatesAsync when tracking was started', () => {
  assert.ok(
    src.includes('hasStartedLocationUpdatesAsync'),
    'Expected: hasStartedLocationUpdatesAsync guard before stopping — prevents erroring on a never-started task',
  );

  // Within the stop function there must be a stopLocationUpdatesAsync call.
  const stopFnIdx = src.indexOf('export async function stopBackgroundLocation');
  const stopCallIdx = src.indexOf('stopLocationUpdatesAsync', stopFnIdx);
  assert.ok(
    stopCallIdx !== -1,
    'Expected: stopLocationUpdatesAsync called inside stopBackgroundLocation',
  );
});

// ── pure-logic mirror: generation-counter state machine ──────────────────────
//
// Models the _gen / myGen invariant without any native modules.  Each function
// mirrors the relevant side of the production contract.

interface GenState {
  gen: number; // mirrors module-scope _gen
}

/**
 * Mirror of the synchronous entry of startBackgroundLocation:
 *   const myGen = ++_gen;
 * Returns the token the caller holds for the duration of the async work.
 */
function captureGen(state: GenState): number {
  return ++state.gen;
}

/**
 * Mirror of the guard checked after requestBackgroundPermissionsAsync resolves:
 *   if (!bg.granted || myGen !== _gen) return false;
 */
function isValidAfterPermission(myGen: number, state: GenState, granted: boolean): boolean {
  return granted && myGen === state.gen;
}

/**
 * Mirror of the guard checked after startLocationUpdatesAsync resolves:
 *   if (myGen !== _gen) { stopLocationUpdatesAsync…; return false; }
 * Returns true when the guard fires (i.e. the undo path is taken).
 */
function isStaleAfterTaskStart(myGen: number, state: GenState): boolean {
  return myGen !== state.gen;
}

/**
 * Mirror of stopBackgroundLocation's synchronous gen bump:
 *   _gen++;  // invalidate any in-flight start
 */
function applyStop(state: GenState): void {
  state.gen++;
}

// ── scenario tests ────────────────────────────────────────────────────────────

test('normal flow: no stop called → gen check passes, returns true', () => {
  const state: GenState = { gen: 0 };

  // startBackgroundLocation entry
  const myGen = captureGen(state);
  assert.strictEqual(myGen, 1);

  // permission granted — no stop() in the meantime
  assert.ok(
    isValidAfterPermission(myGen, state, true),
    'Guard after permission must pass when no stop() was called',
  );

  // task started — still no stop()
  assert.ok(
    !isStaleAfterTaskStart(myGen, state),
    'Post-start guard must NOT fire when no stop() was called',
  );
});

test('race: stop fires before permission resolves → guard 1 rejects, no task started', () => {
  const state: GenState = { gen: 0 };

  // startBackgroundLocation entry
  const myGen = captureGen(state);

  // Driver ends trip while OS prompt is open
  applyStop(state);

  // Permission eventually granted — but gen has moved on
  const valid = isValidAfterPermission(myGen, state, true);
  assert.ok(
    !valid,
    'Guard 1 must reject when stopBackgroundLocation() was called while awaiting permission',
  );
});

test('race: stop fires after permission but before task start → guard 1 passes, guard 2 fires, undo runs', () => {
  const state: GenState = { gen: 0 };

  // startBackgroundLocation entry
  const myGen = captureGen(state);

  // Permission granted — no stop yet
  assert.ok(
    isValidAfterPermission(myGen, state, true),
    'Guard 1 must pass — stop has not been called yet',
  );

  // Driver ends trip while OS is starting the background task
  applyStop(state);

  // startLocationUpdatesAsync resolves — gen has moved on
  const stale = isStaleAfterTaskStart(myGen, state);
  assert.ok(
    stale,
    'Guard 2 must fire (stale) when stopBackgroundLocation() was called during startLocationUpdatesAsync — undo path must run',
  );
});

test('race: stop fires after task started → guard 2 fires, undo runs', () => {
  const state: GenState = { gen: 0 };
  const myGen = captureGen(state);

  // Both guards pass — task is running
  assert.ok(isValidAfterPermission(myGen, state, true));

  // startLocationUpdatesAsync resolves OK — gen still matches at this point
  assert.ok(!isStaleAfterTaskStart(myGen, state), 'No stale yet — stop not called');

  // Stop is called after the task started (but before the guard's return value
  // is acted on in the real code — modelled here as a subsequent stop)
  applyStop(state);

  // If the guard were to be re-evaluated now it would fire
  assert.ok(
    isStaleAfterTaskStart(myGen, state),
    'Guard 2 fires if re-evaluated after stop — confirms gen bump takes effect immediately',
  );
});

test('permission denied: start returns false regardless of gen', () => {
  const state: GenState = { gen: 0 };
  const myGen = captureGen(state);

  // Permission denied — isValidAfterPermission must return false
  const valid = isValidAfterPermission(myGen, state, false);
  assert.ok(!valid, 'Guard 1 must reject when permission is denied, even when gen matches');
});

test('two concurrent starts: only the latest succeeds', () => {
  const state: GenState = { gen: 0 };

  // First start
  const myGen1 = captureGen(state); // _gen → 1

  // Second start overtakes before the first permission resolves
  const myGen2 = captureGen(state); // _gen → 2

  // First permission resolves — gen has moved on, first start is stale
  assert.ok(
    !isValidAfterPermission(myGen1, state, true),
    'First start must be rejected — superseded by the second start',
  );

  // Second permission resolves — gen still matches
  assert.ok(
    isValidAfterPermission(myGen2, state, true),
    'Second start must pass — it holds the current gen token',
  );

  // Second task starts — still valid
  assert.ok(
    !isStaleAfterTaskStart(myGen2, state),
    'Second start must not be stale after task start',
  );
});

test('three concurrent starts: only the third succeeds', () => {
  const state: GenState = { gen: 0 };

  const myGen1 = captureGen(state);
  const myGen2 = captureGen(state);
  const myGen3 = captureGen(state);

  // First and second are stale
  assert.ok(!isValidAfterPermission(myGen1, state, true), 'Start 1 must be stale');
  assert.ok(!isValidAfterPermission(myGen2, state, true), 'Start 2 must be stale');
  // Third wins
  assert.ok(isValidAfterPermission(myGen3, state, true), 'Start 3 must be current');
});

test('stop called twice: gen advances twice, any in-flight start is invalidated', () => {
  const state: GenState = { gen: 0 };

  const myGen = captureGen(state); // gen = 1

  applyStop(state); // gen = 2
  applyStop(state); // gen = 3

  assert.ok(
    !isValidAfterPermission(myGen, state, true),
    'In-flight start must be rejected after two consecutive stop() calls',
  );
  assert.strictEqual(state.gen, 3, 'gen must have advanced by 1 for each stop() call');
});

test('restart after stop: new start gets a fresh gen and succeeds', () => {
  const state: GenState = { gen: 0 };

  // First trip
  const myGen1 = captureGen(state); // gen = 1
  assert.ok(isValidAfterPermission(myGen1, state, true));
  assert.ok(!isStaleAfterTaskStart(myGen1, state));

  // Trip ends
  applyStop(state); // gen = 2

  // Second trip starts
  const myGen2 = captureGen(state); // gen = 3

  // Old start is stale
  assert.ok(!isValidAfterPermission(myGen1, state, true), 'Old myGen must be stale after stop+new-start');

  // New start succeeds
  assert.ok(isValidAfterPermission(myGen2, state, true), 'New start must hold a valid gen');
  assert.ok(!isStaleAfterTaskStart(myGen2, state), 'New start must not be stale at post-task guard');
});

test('stop with no in-flight start: gen advances, subsequent start still works', () => {
  // Calling stop before a drive was ever started (defensive teardown path)
  // must not break the next trip's generation sequence.
  const state: GenState = { gen: 0 };

  applyStop(state); // gen = 1 — defensive stop before any drive

  const myGen = captureGen(state); // gen = 2

  assert.ok(isValidAfterPermission(myGen, state, true), 'Start after a pre-trip stop must succeed');
  assert.ok(!isStaleAfterTaskStart(myGen, state));
});

test('gen counter is strictly monotonically increasing across mixed start/stop calls', () => {
  const state: GenState = { gen: 0 };
  const history: number[] = [];

  history.push(captureGen(state));   // start  → 1
  history.push(captureGen(state));   // start  → 2
  applyStop(state);                  // stop   → 3
  history.push(captureGen(state));   // start  → 4
  applyStop(state);                  // stop   → 5
  applyStop(state);                  // stop   → 6
  history.push(captureGen(state));   // start  → 7

  assert.deepEqual(history, [1, 2, 4, 7], 'Captured gen tokens must be strictly increasing');
  assert.strictEqual(state.gen, 7, 'Final gen must reflect all increments');
  // All captured tokens except the last must be stale
  for (const tok of history.slice(0, -1)) {
    assert.ok(
      tok !== state.gen,
      `Token ${tok} must be stale — only the latest captured token (7) is valid`,
    );
  }
  // The last token matches the current gen
  assert.strictEqual(history[history.length - 1], state.gen);
});
