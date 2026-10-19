/**
 * Confirms the Go button re-enables after a failed GPS fetch.
 *
 * The Go button is disabled while `goStartLoading` is true (mirroring
 * `goStartPendingRef`).  If the GPS Promise.race throws — or if the catch
 * block itself throws — the cleanup pair must still fire.  The fix places
 * both `goStartPendingRef.current = false` and `setGoStartLoading(false)`
 * inside a `finally` block so they run even if an exception escapes.
 *
 * This test reads map.tsx directly and asserts the production source has that
 * structure, making regression to a plain post-try assignment visible
 * immediately.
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
// Helper: locate the startGpsDrive function body in the source so that all
// assertions are scoped to the right region and won't accidentally match an
// unrelated occurrence elsewhere in the file.
// ─────────────────────────────────────────────────────────────────────────────
const startIdx = mapSrc.indexOf('const startGpsDrive = async () => {');
assert.ok(startIdx !== -1, 'Could not locate startGpsDrive in map.tsx');

// Grab a generous slice after the declaration (8 000 chars covers the full
// function body without pulling in unrelated code at the end of the file).
const fnSlice = mapSrc.slice(startIdx, startIdx + 8_000);

// ═════════════════════════════════════════════════════════════════════════════
// 1.  setGoStartLoading(true) exists at the start of the GPS-fetch block
// ═════════════════════════════════════════════════════════════════════════════

test('startGpsDrive sets goStartLoading(true) before the GPS Promise.race', () => {
  const trueIdx = fnSlice.indexOf('setGoStartLoading(true)');
  const raceIdx = fnSlice.indexOf('Promise.race([');
  assert.ok(trueIdx !== -1, 'Expected setGoStartLoading(true) in startGpsDrive');
  assert.ok(raceIdx !== -1, 'Expected Promise.race([ in startGpsDrive');
  assert.ok(
    trueIdx < raceIdx,
    'setGoStartLoading(true) must appear before the Promise.race call',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 2.  The cleanup pair lives in a `finally` block, not just after the catch
// ═════════════════════════════════════════════════════════════════════════════

test('startGpsDrive clears goStartPendingRef inside a finally block', () => {
  // The finally block must contain the ref clear.
  // We check that "finally {" appears and that goStartPendingRef.current = false
  // comes after it (and before the next revalidation guard).
  const finallyIdx = fnSlice.indexOf('} finally {');
  assert.ok(
    finallyIdx !== -1,
    'Expected a finally block in startGpsDrive — goStartPendingRef.current = false must be in finally, not just after catch',
  );
  const refClearIdx = fnSlice.indexOf('goStartPendingRef.current = false;', finallyIdx);
  assert.ok(
    refClearIdx !== -1,
    'Expected goStartPendingRef.current = false inside the finally block',
  );
});

test('startGpsDrive clears setGoStartLoading(false) inside a finally block', () => {
  const finallyIdx = fnSlice.indexOf('} finally {');
  assert.ok(finallyIdx !== -1, 'Expected a finally block in startGpsDrive');
  const stateClearIdx = fnSlice.indexOf('setGoStartLoading(false);', finallyIdx);
  assert.ok(
    stateClearIdx !== -1,
    'Expected setGoStartLoading(false) inside the finally block — button stays frozen if this is only after catch',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 3.  The finally block contains BOTH clears (ref AND state)
// ═════════════════════════════════════════════════════════════════════════════

test('finally block contains both goStartPendingRef clear and setGoStartLoading(false)', () => {
  const finallyIdx = fnSlice.indexOf('} finally {');
  assert.ok(finallyIdx !== -1, 'Expected a finally block in startGpsDrive');

  // Find the closing brace of the finally block (first } after the opening {)
  // by scanning for the pair.  We just need both clears to appear between
  // "} finally {" and the next top-level close-brace pair.
  const afterFinally = fnSlice.slice(finallyIdx);
  const refClear = afterFinally.indexOf('goStartPendingRef.current = false;');
  const stateClear = afterFinally.indexOf('setGoStartLoading(false);');
  // Both must be found within a short window (the finally body is tiny — 2 lines).
  const FINALLY_WINDOW = 200;
  assert.ok(
    refClear !== -1 && refClear < FINALLY_WINDOW,
    `goStartPendingRef.current = false should appear within ${FINALLY_WINDOW} chars of finally {`,
  );
  assert.ok(
    stateClear !== -1 && stateClear < FINALLY_WINDOW,
    `setGoStartLoading(false) should appear within ${FINALLY_WINDOW} chars of finally {`,
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 4.  Ordering: ref is cleared before the state setter
//     (keeps the single-flight guard consistent with the visual state)
// ═════════════════════════════════════════════════════════════════════════════

test('goStartPendingRef is cleared before setGoStartLoading(false) inside finally', () => {
  const finallyIdx = fnSlice.indexOf('} finally {');
  assert.ok(finallyIdx !== -1, 'Expected a finally block in startGpsDrive');
  const afterFinally = fnSlice.slice(finallyIdx);
  const refClear = afterFinally.indexOf('goStartPendingRef.current = false;');
  const stateClear = afterFinally.indexOf('setGoStartLoading(false);');
  assert.ok(
    refClear !== -1 && stateClear !== -1,
    'Both clears must exist after the finally keyword',
  );
  assert.ok(
    refClear < stateClear,
    'goStartPendingRef.current = false must come before setGoStartLoading(false) — ref gates re-entry, state drives UI',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 5.  No bare setGoStartLoading(false) floats outside a finally in this function
//     (ensures cleanup wasn't accidentally duplicated outside the guard)
// ═════════════════════════════════════════════════════════────────────────────

test('setGoStartLoading(false) does not appear BEFORE the finally block in startGpsDrive', () => {
  const finallyIdx = fnSlice.indexOf('} finally {');
  assert.ok(finallyIdx !== -1, 'Expected a finally block');
  const beforeFinally = fnSlice.slice(0, finallyIdx);
  assert.ok(
    !beforeFinally.includes('setGoStartLoading(false)'),
    'setGoStartLoading(false) must not appear before the finally block — it would mean cleanup runs in a path that skips finally',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 6.  Revalidation guard appears AFTER the finally block closes, not inside it
//     If the guard were inside finally it would run even on a successful GPS fix
//     and could cancel a trip that the driver hadn't touched.
// ═════════════════════════════════════════════════════════════════════════════

test('revalidation guard (routeRef.current !== route) appears after the finally block, not inside it', () => {
  const finallyIdx = fnSlice.indexOf('} finally {');
  assert.ok(finallyIdx !== -1, 'Expected a finally block in startGpsDrive');

  // The finally body ends with setGoStartLoading(false); followed by a closing }.
  // Locate that closing } by finding setGoStartLoading(false) inside the finally
  // and then scanning forward for the first line that is just a closing brace.
  const stateClearIdx = fnSlice.indexOf('setGoStartLoading(false);', finallyIdx);
  assert.ok(stateClearIdx !== -1, 'Expected setGoStartLoading(false) inside the finally block');

  // The closing } of the finally block is the first } on its own line after the clear.
  const afterStateClear = fnSlice.slice(stateClearIdx);
  const finallyCloseRelIdx = afterStateClear.indexOf('\n    }');
  assert.ok(finallyCloseRelIdx !== -1, 'Could not locate the closing brace of the finally block');
  const finallyCloseIdx = stateClearIdx + finallyCloseRelIdx;

  // The revalidation guard must appear AFTER the finally block closes.
  const revalidIdx = fnSlice.indexOf('routeRef.current !== route', finallyCloseIdx);
  assert.ok(
    revalidIdx !== -1,
    'routeRef.current !== route must appear after the finally block closes — if it is inside finally the guard runs even on a clean GPS success',
  );

  // Double-check: the revalidation guard must NOT appear inside the finally block
  // (between "} finally {" and the closing brace we found above).
  const insideFinally = fnSlice.slice(finallyIdx, finallyCloseIdx);
  assert.ok(
    !insideFinally.includes('routeRef.current !== route'),
    'routeRef.current !== route must not appear inside the finally block — it belongs in the post-finally revalidation section',
  );
});

test('destinationRef.current !== destination guard appears after the finally block, not inside it', () => {
  const finallyIdx = fnSlice.indexOf('} finally {');
  assert.ok(finallyIdx !== -1, 'Expected a finally block in startGpsDrive');

  const stateClearIdx = fnSlice.indexOf('setGoStartLoading(false);', finallyIdx);
  assert.ok(stateClearIdx !== -1, 'Expected setGoStartLoading(false) inside the finally block');

  const afterStateClear = fnSlice.slice(stateClearIdx);
  const finallyCloseRelIdx = afterStateClear.indexOf('\n    }');
  assert.ok(finallyCloseRelIdx !== -1, 'Could not locate the closing brace of the finally block');
  const finallyCloseIdx = stateClearIdx + finallyCloseRelIdx;

  // The destination revalidation guard must appear after the finally block closes.
  const revalidIdx = fnSlice.indexOf('destinationRef.current !== destination', finallyCloseIdx);
  assert.ok(
    revalidIdx !== -1,
    'destinationRef.current !== destination must appear after the finally block closes',
  );

  const insideFinally = fnSlice.slice(finallyIdx, finallyCloseIdx);
  assert.ok(
    !insideFinally.includes('destinationRef.current !== destination'),
    'destinationRef.current !== destination must not appear inside the finally block',
  );
});

// ═════════════════════════════════════════════════════════════════════════════
// 7.  Early return from the revalidation guard exits cleanly — no speak() call
//     between the finally close and the guard's return statement.
//     A speak() there would fire a voice line even when the driver already
//     cleared the destination (ghost quip for a cancelled trip).
// ═════════════════════════════════════════════════════════════════════════════

test('no speak() call fires between the finally block close and the post-finally revalidation return', () => {
  const finallyIdx = fnSlice.indexOf('} finally {');
  assert.ok(finallyIdx !== -1, 'Expected a finally block in startGpsDrive');

  const stateClearIdx = fnSlice.indexOf('setGoStartLoading(false);', finallyIdx);
  assert.ok(stateClearIdx !== -1, 'Expected setGoStartLoading(false) inside the finally block');

  const afterStateClear = fnSlice.slice(stateClearIdx);
  const finallyCloseRelIdx = afterStateClear.indexOf('\n    }');
  assert.ok(finallyCloseRelIdx !== -1, 'Could not locate the closing brace of the finally block');
  const finallyCloseIdx = stateClearIdx + finallyCloseRelIdx;

  // Find the revalidation block's return statement: it is the first bare ") return;"
  // that appears after the finally close (the revalidation if-block has "gpsSubRef.current" as its last condition).
  const afterFinallyClose = fnSlice.slice(finallyCloseIdx);
  const revalidReturnRelIdx = afterFinallyClose.indexOf(') return;');
  assert.ok(
    revalidReturnRelIdx !== -1,
    'Expected ) return; from the post-finally revalidation guard',
  );
  const revalidReturnIdx = finallyCloseIdx + revalidReturnRelIdx + ') return;'.length;

  // The slice between finally-close and (just after) revalidation return must have no speak(.
  const gap = fnSlice.slice(finallyCloseIdx, revalidReturnIdx);
  assert.ok(
    !gap.includes('speak('),
    'speak() must not appear between the finally block close and the revalidation return — the guard must exit silently when the driver cancelled mid-fetch',
  );
});
