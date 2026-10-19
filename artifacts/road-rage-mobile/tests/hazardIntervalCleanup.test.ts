/**
 * Tests confirming the hazard refresh interval is properly cleared when a trip
 * ends (or origin changes), and that the cancelled-flag pattern prevents any
 * stale setHazards() call from firing after cleanup.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and asserts:
 *        • The hazard useEffect cleanup sets cancelled = true AND clears the
 *          interval (both must happen in the same return function)
 *        • The dep array is [origin] so the cleanup runs whenever origin
 *          changes (route change, trip end) and on component unmount
 *        • The in-flight fetch is guarded by `if (!cancelled)` so a response
 *          that resolves after cleanup can never call setHazards
 *   2. Pure-logic cancelled-flag simulation — exercises the guard directly
 *        without rendering React to confirm the pattern works as expected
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

// ── source-level wiring ────────────────────────────────────────────────────────

test('hazard useEffect cleanup calls clearInterval(id) — interval cannot outlive its origin', () => {
  // The cleanup function returned by the hazard useEffect must call
  // clearInterval(id) so the poll stops when origin changes or the component
  // unmounts.  Without this the interval keeps firing on a stale position.
  assert.ok(
    mapSrc.includes('clearInterval(id)'),
    'Expected: hazard useEffect return () => { … clearInterval(id) … } — without clearInterval the interval leaks after trip end',
  );
});

test('hazard useEffect cleanup sets cancelled = true before clearing the interval', () => {
  // The return function must flip the cancelled flag BEFORE (or alongside)
  // clearInterval so any in-flight fetch that resolves after the cleanup
  // cannot call setHazards on an idle/unmounted component.
  assert.ok(
    mapSrc.includes('cancelled = true; clearInterval(id)') ||
    mapSrc.includes('cancelled = true;\n    clearInterval(id)') ||
    mapSrc.includes('cancelled = true;\r\n    clearInterval(id)'),
    'Expected: cleanup sets cancelled = true and calls clearInterval(id) — the cancelled flag must be set so in-flight fetches are discarded',
  );
});

test('hazard useEffect dep array is [origin] — cleanup fires on origin change and unmount', () => {
  // The dep array [origin] means React re-runs the effect (running the
  // previous cleanup first) any time origin changes — including when a trip
  // ends and origin is reset to null — and also on component unmount.
  // A missing or empty dep array would leave the interval alive after arrival.
  assert.ok(
    mapSrc.includes('}, [origin]'),
    'Expected: hazard useEffect dep array is [origin] — a missing or empty dep array would leave the interval alive after trip end',
  );
});

test('the in-flight fetch is guarded by if (!cancelled) before calling setHazards', () => {
  // If a fetch resolves after the cleanup has run (cancelled = true), the
  // guard `if (!cancelled) setHazards(h)` must prevent the state update.
  // Without this guard a post-trip response could reset hazards state on an
  // idle screen.
  assert.ok(
    mapSrc.includes('if (!cancelled) setHazards(h)'),
    'Expected: hazard fetch callback checks `if (!cancelled) setHazards(h)` — without it a late response fires setHazards after trip end',
  );
});

test('hazard useEffect guards against a null origin before starting the interval', () => {
  // When a trip ends, origin may be set to null.  The effect must bail out
  // early (`if (!origin) return`) so it never starts an interval when there
  // is no position to poll from.
  assert.ok(
    mapSrc.includes('if (!origin) return'),
    'Expected: hazard useEffect has an early `if (!origin) return` guard — without it a null origin could start an interval on an idle screen',
  );
});

// ── pure-logic cancelled-flag simulation ──────────────────────────────────────
// Simulates the cancelled-flag pattern from the hazard useEffect in isolation
// to confirm it correctly suppresses post-cleanup state updates.

test('cancelled flag prevents setHazards from being called after cleanup runs', async () => {
  // Mirror the logic from map.tsx hazard useEffect — simulate the full
  // lifecycle: effect mounts, fetch is in-flight, cleanup runs, fetch resolves.
  let hazardStateUpdates = 0;
  const setHazardsMock = () => { hazardStateUpdates++; };

  // Simulate effect body
  let cancelled = false;

  // Simulate an async fetch that resolves AFTER the cleanup
  const fetchPromise = new Promise<string[]>((resolve) => {
    setTimeout(() => resolve(['hazard-1', 'hazard-2']), 50);
  });

  // In-flight fetch guarded by cancelled flag (mirrors the real code)
  fetchPromise.then((h) => {
    if (!cancelled) setHazardsMock();
  });

  // Simulate cleanup running before the fetch resolves (trip ended)
  cancelled = true;
  // (clearInterval would also be called here in real code)

  // Wait for the fetch to resolve
  await new Promise((r) => setTimeout(r, 100));

  assert.strictEqual(
    hazardStateUpdates,
    0,
    'setHazards must not be called after cancelled = true — the in-flight fetch resolved post-cleanup and the guard must have suppressed it',
  );
});

test('cancelled flag allows setHazards when fetch resolves before cleanup', async () => {
  // Confirm the guard does NOT suppress a legitimate update: when the fetch
  // resolves before the cleanup runs, setHazards must be called normally.
  let hazardStateUpdates = 0;
  const setHazardsMock = () => { hazardStateUpdates++; };

  let cancelled = false;

  const fetchPromise = new Promise<string[]>((resolve) => {
    // Resolves immediately (before cleanup)
    resolve(['hazard-1']);
  });

  await fetchPromise.then((h) => {
    if (!cancelled) setHazardsMock();
  });

  // Cleanup runs AFTER the fetch resolved
  cancelled = true;

  assert.strictEqual(
    hazardStateUpdates,
    1,
    'setHazards must be called once when the fetch resolves before cleanup — the guard must not block legitimate updates',
  );
});

test('cleanup-then-remount pattern: new effect starts a fresh cancelled=false scope', async () => {
  // When origin changes (e.g. driver reroutes), React runs the old cleanup
  // then re-runs the effect.  The new effect must have its own cancelled=false
  // scope so its fetches are not suppressed by the old cleanup flag.
  let callCount = 0;
  const setHazardsMock = () => { callCount++; };

  // First mount: effect runs, then cleanup fires (origin changed)
  let cancelled1 = false;
  const fetch1 = Promise.resolve(['h1']).then((h) => {
    if (!cancelled1) setHazardsMock();
  });
  cancelled1 = true; // cleanup from first mount

  // Second mount: new effect with fresh cancelled flag
  let cancelled2 = false;
  const fetch2 = new Promise<string[]>((r) => setTimeout(() => r(['h2']), 10)).then((h) => {
    if (!cancelled2) setHazardsMock();
  });

  await Promise.all([fetch1, fetch2]);

  assert.strictEqual(
    callCount,
    1,
    'Only the second effect\'s fetch must reach setHazards — the first effect was cancelled before its fetch resolved, the second must not be blocked by the first cleanup',
  );
});
