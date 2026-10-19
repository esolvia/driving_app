/**
 * Regression test — background location permission revoked mid-drive.
 *
 * When the user opens iOS/Android Settings mid-drive and downgrades the
 * location permission from "Always" to "While Using", the OS background
 * location task receives an error.  Without a guard the driver gets no
 * callouts and no warning — the drive silently dies.
 *
 * Two layers tested:
 *
 *   1. Source-level wiring (backgroundLocation.ts + map.tsx) — asserts the
 *      exact identifiers that enforce the invariant so a future refactor cannot
 *      silently remove the protection:
 *        • setBackgroundLocationErrorHandler is exported from backgroundLocation.ts
 *        • defineTask callback calls errorHandler when error is truthy
 *        • The error branch does NOT forward a fix to handler
 *        • map.tsx imports setBackgroundLocationErrorHandler
 *        • map.tsx registers the error handler alongside setBackgroundLocationHandler
 *          in the drive-start block
 *        • The registered handler speaks the background-GPS-lost warning
 *        • map.tsx clears the handler with setBackgroundLocationErrorHandler(null)
 *          in the drive-stop block alongside setBackgroundLocationHandler(null)
 *
 *   2. Pure-logic mirror — models the one-time warning gate locally and
 *      exercises every relevant scenario:
 *        • First error fires the warning exactly once
 *        • Subsequent errors are silently swallowed (bgPermWarnSpoken flag)
 *        • Clearing the handler (drive stop) prevents any further speech
 *        • No error → handler is never called
 *        • Error but no handler registered → no crash
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

const bgSrc  = readFileSync(join(__dir, '../lib/backgroundLocation.ts'), 'utf8');
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── 1. Source-level wiring: backgroundLocation.ts ────────────────────────────

test('backgroundLocation.ts exports setBackgroundLocationErrorHandler', () => {
  assert.ok(
    bgSrc.includes('export function setBackgroundLocationErrorHandler'),
    'Expected: export function setBackgroundLocationErrorHandler in backgroundLocation.ts — ' +
    'missing means map.tsx cannot register a mid-drive permission-revoked callback',
  );
});

test('backgroundLocation.ts declares module-scope errorHandler variable', () => {
  assert.ok(
    bgSrc.includes('let errorHandler'),
    'Expected: let errorHandler at module scope in backgroundLocation.ts — ' +
    'missing means setBackgroundLocationErrorHandler has no backing store',
  );
});

test('defineTask callback calls errorHandler when error is present', () => {
  // The production guard reads:
  //   if (error) { errorHandler?.(error); return; }
  // The errorHandler?. call must appear inside an `if (error)` branch.
  const defineTaskIdx = bgSrc.indexOf('defineTask');
  assert.ok(defineTaskIdx !== -1, 'defineTask must be present in backgroundLocation.ts');

  const errorBranchIdx = bgSrc.indexOf('if (error)', defineTaskIdx);
  assert.ok(
    errorBranchIdx !== -1,
    'Expected: if (error) { ... } branch inside defineTask callback — ' +
    'missing means a mid-drive permission error is silently discarded',
  );

  const errorHandlerCallIdx = bgSrc.indexOf('errorHandler?.(error)', errorBranchIdx);
  assert.ok(
    errorHandlerCallIdx !== -1,
    'Expected: errorHandler?.(error) inside the if (error) branch — ' +
    'missing means the permission-revoked event is never forwarded to map.tsx',
  );
});

test('defineTask error branch returns before forwarding a GPS fix', () => {
  // The guard must return immediately after calling errorHandler so the
  // fix-forwarding code (handler?.({...})) is never reached on an error.
  const defineTaskIdx = bgSrc.indexOf('defineTask');
  const errorBranchIdx = bgSrc.indexOf('if (error)', defineTaskIdx);
  assert.ok(errorBranchIdx !== -1, 'if (error) branch must exist (covered by prior test)');

  // Find the closing brace of the if block by looking for 'return;' before the
  // next 'if (' or the fix-forwarding handler call.
  const returnInErrorIdx = bgSrc.indexOf('return;', errorBranchIdx);
  const handlerCallIdx   = bgSrc.indexOf('return handler?.(', defineTaskIdx);

  assert.ok(
    returnInErrorIdx !== -1 && returnInErrorIdx < handlerCallIdx,
    'The error branch must contain a return; before the fix-forwarding handler?.() call — ' +
    'missing means a bad-data fix could be forwarded to the GPS nav loop on a permission error',
  );
});

// ── 2. Source-level wiring: map.tsx ──────────────────────────────────────────

test('map.tsx imports setBackgroundLocationErrorHandler from backgroundLocation', () => {
  assert.ok(
    mapSrc.includes('setBackgroundLocationErrorHandler'),
    'Expected: setBackgroundLocationErrorHandler imported in map.tsx — ' +
    'missing means the error handler is never registered and permission revokes are silent',
  );

  const importLine = mapSrc
    .split('\n')
    .find((l) => l.includes('backgroundLocation') && l.startsWith('import'));
  assert.ok(
    importLine?.includes('setBackgroundLocationErrorHandler'),
    'setBackgroundLocationErrorHandler must appear in the backgroundLocation import line',
  );
});

test('map.tsx registers setBackgroundLocationErrorHandler in the drive-start block', () => {
  // The drive-start block also calls setBackgroundLocationHandler; the error
  // handler must be registered in the same area (between setBackgroundPlaybackAllowed
  // and startBackgroundLocation).
  const bgHandlerIdx = mapSrc.indexOf('setBackgroundLocationHandler((fix)');
  assert.ok(bgHandlerIdx !== -1, 'setBackgroundLocationHandler((fix) must be present in map.tsx');

  const startBgLocIdx = mapSrc.indexOf('startBackgroundLocation(', bgHandlerIdx);
  assert.ok(startBgLocIdx !== -1, 'startBackgroundLocation must follow the handler registration');

  const errHandlerIdx = mapSrc.indexOf('setBackgroundLocationErrorHandler(', bgHandlerIdx);
  assert.ok(
    errHandlerIdx !== -1 && errHandlerIdx < startBgLocIdx,
    'Expected: setBackgroundLocationErrorHandler() call between setBackgroundLocationHandler ' +
    'and startBackgroundLocation — missing means error handler is never registered for the drive',
  );
});

test('map.tsx error handler speaks the background-GPS-lost warning message', () => {
  // Search the drive-start registration (second occurrence — the first is the
  // stop-block null-clear).  The key phrase must appear inside that callback.
  const firstCallIdx  = mapSrc.indexOf('setBackgroundLocationErrorHandler(');
  const secondCallIdx = mapSrc.indexOf('setBackgroundLocationErrorHandler(', firstCallIdx + 1);
  assert.ok(
    secondCallIdx !== -1,
    'Expected two setBackgroundLocationErrorHandler( calls in map.tsx ' +
    '(stop-block null-clear + drive-start registration)',
  );

  const callbackRegion = mapSrc.slice(secondCallIdx, secondCallIdx + 600);
  assert.ok(
    callbackRegion.includes("lost GPS in the background"),
    "Expected: the error handler to speak a message containing \"lost GPS in the background\" — " +
    "missing means the driver gets no warning when background location is revoked",
  );
});

test('map.tsx error handler is one-shot (bgPermWarnSpoken guard)', () => {
  // The local bgPermWarnSpoken flag must be present in map.tsx anywhere in the
  // drive-start section — it gates repeated OS errors to a single warning.
  assert.ok(
    mapSrc.includes('bgPermWarnSpoken'),
    'Expected: bgPermWarnSpoken flag somewhere in map.tsx — ' +
    'missing means multiple OS errors could trigger the warning more than once per drive',
  );

  // The flag must appear inside the setBackgroundLocationErrorHandler callback
  // (second occurrence = drive-start registration).
  const firstCallIdx  = mapSrc.indexOf('setBackgroundLocationErrorHandler(');
  const secondCallIdx = mapSrc.indexOf('setBackgroundLocationErrorHandler(', firstCallIdx + 1);
  assert.ok(secondCallIdx !== -1, 'Drive-start setBackgroundLocationErrorHandler call must exist');

  const callbackRegion = mapSrc.slice(secondCallIdx, secondCallIdx + 600);
  assert.ok(
    callbackRegion.includes('bgPermWarnSpoken'),
    'Expected: bgPermWarnSpoken flag inside the drive-start setBackgroundLocationErrorHandler callback — ' +
    'missing means multiple OS errors could trigger the warning more than once per drive',
  );
});

test('map.tsx clears setBackgroundLocationErrorHandler(null) in the drive-stop block', () => {
  // The stop block also calls setBackgroundLocationHandler(null).
  const stopHandlerIdx = mapSrc.indexOf('setBackgroundLocationHandler(null)');
  assert.ok(stopHandlerIdx !== -1, 'setBackgroundLocationHandler(null) must be present in the stop block');

  // The error handler deregistration must appear close to it (within the same teardown group).
  const errClearIdx = mapSrc.indexOf('setBackgroundLocationErrorHandler(null)', stopHandlerIdx - 20);
  assert.ok(
    errClearIdx !== -1 && errClearIdx < stopHandlerIdx + 200,
    'Expected: setBackgroundLocationErrorHandler(null) in the drive-stop block alongside ' +
    'setBackgroundLocationHandler(null) — missing means a stale handler could fire after trip end',
  );
});

// ── 3. Pure-logic mirror ──────────────────────────────────────────────────────
//
// Models the errorHandler slot and the bgPermWarnSpoken one-time gate without
// any native modules.

interface ErrorHandlerState {
  handler: ((err: unknown) => void) | null;
}

function setHandler(state: ErrorHandlerState, h: ((err: unknown) => void) | null) {
  state.handler = h;
}

function simulateTaskError(state: ErrorHandlerState, error: unknown) {
  // Mirrors the defineTask branch: if (error) { errorHandler?.(error); return; }
  if (error) {
    state.handler?.(error);
  }
}

function simulateTaskFix(state: ErrorHandlerState) {
  // No error — handler must NOT be called for a normal fix.
  // (GPS fix forwarding goes through the separate `handler` slot.)
  // This function intentionally does nothing with errorHandler.
}

test('pure logic: first error fires the warning exactly once', () => {
  const state: ErrorHandlerState = { handler: null };
  const spoken: string[] = [];

  let bgPermWarnSpoken = false;
  setHandler(state, () => {
    if (bgPermWarnSpoken) return;
    bgPermWarnSpoken = true;
    spoken.push('warning');
  });

  simulateTaskError(state, new Error('E_LOCATION_UNAUTHORIZED'));

  assert.deepEqual(spoken, ['warning'], 'Warning must fire exactly once on the first error');
});

test('pure logic: repeated errors only speak once (bgPermWarnSpoken gate)', () => {
  const state: ErrorHandlerState = { handler: null };
  const spoken: string[] = [];

  let bgPermWarnSpoken = false;
  setHandler(state, () => {
    if (bgPermWarnSpoken) return;
    bgPermWarnSpoken = true;
    spoken.push('warning');
  });

  simulateTaskError(state, new Error('first'));
  simulateTaskError(state, new Error('second'));
  simulateTaskError(state, new Error('third'));

  assert.strictEqual(spoken.length, 1, 'bgPermWarnSpoken must gate repeated errors to one warning');
});

test('pure logic: clearing the handler after drive stop prevents any further speech', () => {
  const state: ErrorHandlerState = { handler: null };
  const spoken: string[] = [];

  let bgPermWarnSpoken = false;
  setHandler(state, () => {
    if (bgPermWarnSpoken) return;
    bgPermWarnSpoken = true;
    spoken.push('warning');
  });

  // Drive stops — handler cleared
  setHandler(state, null);

  simulateTaskError(state, new Error('post-stop error'));

  assert.deepEqual(spoken, [], 'No warning must fire after the handler is cleared on drive stop');
});

test('pure logic: no error → error handler is never called', () => {
  const state: ErrorHandlerState = { handler: null };
  let called = false;

  setHandler(state, () => { called = true; });

  simulateTaskFix(state);

  assert.ok(!called, 'Error handler must not be called for a normal GPS fix (no error)');
});

test('pure logic: error with no handler registered does not throw', () => {
  const state: ErrorHandlerState = { handler: null };

  // Should be a no-op (optional-chaining in production code)
  assert.doesNotThrow(() => {
    simulateTaskError(state, new Error('permission denied'));
  }, 'Calling simulateTaskError with no handler must not throw');
});

test('pure logic: fresh drive after stop gets an independent one-shot gate', () => {
  const state: ErrorHandlerState = { handler: null };
  const spoken: string[] = [];

  // --- First drive ---
  let bgPermWarnSpoken1 = false;
  setHandler(state, () => {
    if (bgPermWarnSpoken1) return;
    bgPermWarnSpoken1 = true;
    spoken.push('drive1');
  });
  simulateTaskError(state, new Error('revoked during drive 1'));
  // Handler exhausted
  setHandler(state, null);

  // --- Second drive (fresh closure, fresh flag) ---
  let bgPermWarnSpoken2 = false;
  setHandler(state, () => {
    if (bgPermWarnSpoken2) return;
    bgPermWarnSpoken2 = true;
    spoken.push('drive2');
  });
  simulateTaskError(state, new Error('revoked during drive 2'));
  setHandler(state, null);

  assert.deepEqual(
    spoken,
    ['drive1', 'drive2'],
    'Each drive must get its own independent one-shot gate — ' +
    'a prior drive\'s bgPermWarnSpoken must not suppress the next drive\'s warning',
  );
});
