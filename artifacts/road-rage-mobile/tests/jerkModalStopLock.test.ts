/**
 * Tests for the jerk-modal → stop-button interlock.
 *
 * While JerkReportModal is open (`showJerkModal === true`) the END NAVIGATION
 * button must be inert so the user cannot accidentally end the trip mid-report.
 * map.tsx achieves this by passing `onStop={showJerkModal ? undefined : ...}` to
 * RouteBottomSheet, which in turn accepts onStop as an optional prop and only
 * fires it when defined.
 *
 * Verifies:
 *  1. map.tsx passes `showJerkModal ? undefined : ...` as the onStop prop —
 *     confirms the guard expression is present.
 *  2. The guard appears inside the RouteBottomSheet JSX (not somewhere else in
 *     the file), so it actually reaches the component.
 *  3. RouteBottomSheet.tsx declares `onStop` as optional (`onStop?: () => void`)
 *     — confirms the component contract allows the prop to be absent.
 *  4. RouteBottomSheet.tsx gates the stop-button Pressable on the onStop prop —
 *     confirms the component does not fire a hard-coded handler.
 *  5. Behavioural model: the guard evaluates to undefined when showJerkModal is
 *     true and to a function when it is false.
 *
 * Imports only pure-TS / Node built-ins — no react-native, so `tsx --test` can
 * run this without a full Expo/RN transform stack.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';

// ─── source files (read once) ─────────────────────────────────────────────────

const ROOT = path.resolve(__dirname, '..');
const mapSrc = fs.readFileSync(path.join(ROOT, 'app', 'map.tsx'), 'utf8');
const sheetSrc = fs.readFileSync(
  path.join(ROOT, 'components', 'RouteBottomSheet.tsx'),
  'utf8',
);

// ─── 1. map.tsx passes the guard expression as onStop ─────────────────────────

test('map.tsx passes showJerkModal ternary as the onStop prop of RouteBottomSheet', () => {
  // The exact production expression:
  //   onStop={showJerkModal ? undefined : () => stopDrive(...)}
  assert.ok(
    mapSrc.includes('onStop={showJerkModal ? undefined :'),
    'Expected `onStop={showJerkModal ? undefined :` in map.tsx — the jerk-modal stop-lock guard is missing or changed',
  );
});

// ─── 2. Guard lives inside the RouteBottomSheet JSX block ────────────────────

test('map.tsx stop-lock guard appears in the RouteBottomSheet prop list', () => {
  // Find the RouteBottomSheet usage in JSX
  const sheetJsxIdx = mapSrc.indexOf('<RouteBottomSheet');
  assert.ok(sheetJsxIdx !== -1, '<RouteBottomSheet not found in map.tsx');

  // The guard must appear after the opening tag
  const guardIdx = mapSrc.indexOf('onStop={showJerkModal ? undefined :', sheetJsxIdx);
  assert.ok(
    guardIdx !== -1,
    'onStop guard must appear inside the <RouteBottomSheet ... /> block in map.tsx',
  );
});

// ─── 3. RouteBottomSheet declares onStop as optional ─────────────────────────

test('RouteBottomSheet.tsx declares onStop as an optional prop (onStop?: () => void)', () => {
  // The Props interface must mark the prop optional so TypeScript allows undefined
  assert.ok(
    sheetSrc.includes('onStop?: () => void'),
    'RouteBottomSheet.tsx must declare `onStop?: () => void` (optional) in its Props interface',
  );
});

// ─── 4. RouteBottomSheet hands onStop directly to the stop button ─────────────

test('RouteBottomSheet.tsx passes the onStop prop to the stop-button Pressable', () => {
  // The component must not hard-code a handler — it should relay the optional prop
  assert.ok(
    sheetSrc.includes('onPress={onStop}'),
    'RouteBottomSheet.tsx must use `onPress={onStop}` on the stop-button Pressable so undefined disables it',
  );
});

// ─── 5. Behavioural model of the guard ───────────────────────────────────────

/**
 * Mirrors the ternary used in map.tsx:
 *   onStop={showJerkModal ? undefined : () => stopDrive(...)}
 *
 * When showJerkModal is true  → prop is undefined → Pressable is inert.
 * When showJerkModal is false → prop is a function → Pressable fires normally.
 */
function resolveOnStop(showJerkModal: boolean, stopDrive: () => void): (() => void) | undefined {
  return showJerkModal ? undefined : stopDrive;
}

test('resolveOnStop returns undefined when the jerk modal is open', () => {
  const stopDrive = () => { /* noop */ };
  const result = resolveOnStop(true, stopDrive);
  assert.equal(
    result,
    undefined,
    'onStop must be undefined while the jerk modal is open so the stop button is inert',
  );
});

test('resolveOnStop returns the stopDrive function when the jerk modal is closed', () => {
  const stopDrive = () => { /* noop */ };
  const result = resolveOnStop(false, stopDrive);
  assert.equal(
    result,
    stopDrive,
    'onStop must be the stopDrive function when the jerk modal is closed',
  );
});

test('resolveOnStop: stop button fires when modal is closed', () => {
  let called = false;
  const stopDrive = () => { called = true; };
  const handler = resolveOnStop(false, stopDrive);
  assert.ok(typeof handler === 'function', 'handler should be a function when modal is closed');
  handler();
  assert.equal(called, true, 'stopDrive should have been called via the resolved handler');
});

test('resolveOnStop: stop button stays inert throughout modal lifetime', () => {
  const stopDrive = () => { throw new Error('stopDrive must not fire while modal is open'); };

  // Simulate modal open → report submitted → modal closes
  const whileOpen  = resolveOnStop(true,  stopDrive);
  const afterClose = resolveOnStop(false, stopDrive);

  assert.equal(whileOpen, undefined, 'handler must be undefined while modal is open');
  assert.ok(typeof afterClose === 'function', 'handler must be a function after modal closes');
  // Calling whileOpen (if it were somehow invoked) would do nothing because it is undefined.
  // The test passes by virtue of no throw above.
});
