/**
 * Confirms the SIMULATE button stays blocked for the FULL duration of the GPS
 * fetch — not just at the moment of tap.
 *
 * Both SIMULATE and Go share the same `goStartLoading` state.  The guard on
 * the button (`disabled={startLoading}` + `onPress={startLoading ? undefined :
 * ...}`) only protects the driver if `setGoStartLoading(false)` is never called
 * before the `Promise.race` that wraps `getCurrentPositionAsync` settles.
 *
 * The risk being checked:
 *   If `setGoStartLoading(false)` appeared inside the try body (before the
 *   race completes) — or in a parallel branch started alongside the race —
 *   loading would drop early and the user could tap SIMULATE mid-fetch,
 *   creating a concurrent GPS fetch + simulated drive.
 *
 * Approach: source-level grep of `startGpsDrive` in map.tsx.
 *
 *   1. Only ONE occurrence of `setGoStartLoading(false)` exists inside
 *      `startGpsDrive` — inside the finally block.
 *   2. No `setGoStartLoading(false)` appears in the try body (between `try {`
 *      and `} catch`) — the GPS race must finish before loading clears.
 *   3. No `setGoStartLoading(false)` appears between `setGoStartLoading(true)`
 *      and the opening of the try block — the guard is never dropped before
 *      the race even begins.
 *   4. The single occurrence is bracketed by `} finally {` on one side and
 *      the closing `}` of the finally on the other.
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

// ─────────────────────────────────────────────────────────────────────────────
// Scope everything to the startGpsDrive function body so that matches
// elsewhere in the (large) file cannot produce false positives or negatives.
// ─────────────────────────────────────────────────────────────────────────────
const fnStart = mapSrc.indexOf('const startGpsDrive = async () => {');
assert.ok(fnStart !== -1, 'Could not locate startGpsDrive in map.tsx');

// 10 000 chars covers the full function body without pulling in unrelated code.
const fnSlice = mapSrc.slice(fnStart, fnStart + 10_000);

// ═════════════════════════════════════════════════════════════════════════════
// 1.  Exactly ONE occurrence of setGoStartLoading(false) in startGpsDrive
//     — any additional occurrence would indicate a parallel/early-clear path.
// ═════════════════════════════════════════════════════════════════════════════

test('setGoStartLoading(false) appears exactly once in startGpsDrive', () => {
  const needle = 'setGoStartLoading(false)';
  const first = fnSlice.indexOf(needle);
  assert.ok(
    first !== -1,
    'Expected at least one setGoStartLoading(false) in startGpsDrive — the finally block must clear it',
  );
  const second = fnSlice.indexOf(needle, first + 1);
  assert.strictEqual(
    second,
    -1,
    'setGoStartLoading(false) must appear exactly once in startGpsDrive — a second occurrence means loading can drop on a parallel/early path while GPS is still in-flight',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 2.  No setGoStartLoading(false) inside the try body
//     The try body spans from `try {` to `} catch`.  If the clear appeared
//     there it would fire as soon as the race settled on the timeout branch
//     while the GPS promise might still have a pending listener — and in any
//     case it would fire before the driver's intent can be acted on.
// ═════════════════════════════════════════════════════════════════════════════

test('setGoStartLoading(false) does not appear inside the try body (before GPS race resolves)', () => {
  const tryStart = fnSlice.indexOf('try {');
  assert.ok(tryStart !== -1, 'Expected a try block in startGpsDrive');

  const catchStart = fnSlice.indexOf('} catch', tryStart);
  assert.ok(catchStart !== -1, 'Expected a catch after the try block in startGpsDrive');

  const tryBody = fnSlice.slice(tryStart, catchStart);
  assert.ok(
    !tryBody.includes('setGoStartLoading(false)'),
    'setGoStartLoading(false) must not appear inside the try body — ' +
      'placing it there would drop loading before GPS race fully settles, ' +
      'allowing a SIMULATE tap mid-fetch',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 3.  No setGoStartLoading(false) between setGoStartLoading(true) and try {
//     A clear in that gap would collapse the guard window before the GPS
//     fetch even starts.
// ═════════════════════════════════════════════════════════════════════════════

test('setGoStartLoading(false) does not appear between setGoStartLoading(true) and the try block', () => {
  const raiseIdx = fnSlice.indexOf('setGoStartLoading(true)');
  assert.ok(raiseIdx !== -1, 'Expected setGoStartLoading(true) in startGpsDrive');

  const tryIdx = fnSlice.indexOf('try {', raiseIdx);
  assert.ok(tryIdx !== -1, 'Expected try block after setGoStartLoading(true) in startGpsDrive');

  const gap = fnSlice.slice(raiseIdx, tryIdx);
  assert.ok(
    !gap.includes('setGoStartLoading(false)'),
    'setGoStartLoading(false) must not appear between setGoStartLoading(true) and try { — ' +
      'the loading guard would collapse before GPS even begins',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 4.  The single setGoStartLoading(false) is inside the finally block
//     Confirms the sole clear fires unconditionally after the race, whether
//     GPS resolved, timed out, or threw — not on a conditional branch.
// ═════════════════════════════════════════════════════════════════════════════

test('the only setGoStartLoading(false) in startGpsDrive is inside the finally block', () => {
  const finallyIdx = fnSlice.indexOf('} finally {');
  assert.ok(
    finallyIdx !== -1,
    'Expected a finally block in startGpsDrive — setGoStartLoading(false) must live there',
  );

  // The clear must appear after "} finally {"
  const clearIdx = fnSlice.indexOf('setGoStartLoading(false)', finallyIdx);
  assert.ok(
    clearIdx !== -1,
    'setGoStartLoading(false) must appear after } finally { in startGpsDrive',
  );

  // And it must appear within a short window (the finally body is compact).
  const FINALLY_BODY_MAX = 200;
  assert.ok(
    clearIdx - finallyIdx < FINALLY_BODY_MAX,
    `setGoStartLoading(false) must be within ${FINALLY_BODY_MAX} chars of } finally { — ` +
      'a larger gap suggests it slipped outside the finally block',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 5.  setGoStartLoading(true) appears BEFORE Promise.race
//     Belt-and-suspenders: confirms loading is raised before the GPS race
//     starts, so there is no window at the very start of the fetch where
//     loading is false and a tap could race through.
// ═════════════════════════════════════════════════════════════════════════════

test('setGoStartLoading(true) appears before Promise.race in startGpsDrive', () => {
  const raiseIdx = fnSlice.indexOf('setGoStartLoading(true)');
  assert.ok(raiseIdx !== -1, 'Expected setGoStartLoading(true) in startGpsDrive');

  const raceIdx = fnSlice.indexOf('Promise.race([');
  assert.ok(raceIdx !== -1, 'Expected Promise.race([ in startGpsDrive');

  assert.ok(
    raiseIdx < raceIdx,
    'setGoStartLoading(true) must appear before Promise.race([ — ' +
      'the button must be blocked before the GPS fetch begins, not after',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 6.  getCurrentPositionAsync is inside the Promise.race (not a standalone call)
//     If the GPS call were awaited directly outside the race, the 4-second
//     timeout branch could not race it, meaning loading could stay true forever
//     on a cold GPS — or the race structure that the test relies on would not
//     be present at all.
// ═════════════════════════════════════════════════════════════════════════════

test('getCurrentPositionAsync appears inside the Promise.race block in startGpsDrive', () => {
  const raceStart = fnSlice.indexOf('Promise.race([');
  assert.ok(raceStart !== -1, 'Expected Promise.race([ in startGpsDrive');

  // Find the matching close of the race call — scan for ]);
  const raceClose = fnSlice.indexOf(']);', raceStart);
  assert.ok(raceClose !== -1, 'Expected ]); closing the Promise.race call');

  const raceBlock = fnSlice.slice(raceStart, raceClose);
  assert.ok(
    raceBlock.includes('getCurrentPositionAsync'),
    'getCurrentPositionAsync must be inside the Promise.race block — ' +
      'a standalone await outside the race would not be bounded by the timeout, ' +
      'keeping loading raised indefinitely on a cold GPS',
  );
});
