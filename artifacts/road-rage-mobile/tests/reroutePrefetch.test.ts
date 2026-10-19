/**
 * Speculative reroute prefetch (#city-precision, task #1294).
 *
 * The moment the off-route streak STARTS (first qualifying fix, before
 * confirmation) map.tsx fires a background reroute fetch. On confirmation
 * 1-2 fixes later the response is usually already in hand — detection and
 * network latency overlap instead of adding. If the driver snaps back
 * on-route the prefetch must be discarded with ZERO side effects.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and asserts the production
 *      guards exist:
 *        • prefetch fires only when off-route, unconfirmed, and unlocked
 *        • back-on-route discards the prefetch AND bumps the generation
 *        • stopDrive bumps the generation and nulls the ref (trip-end guard)
 *        • adoption requires dest match + <8 s freshness + generation match
 *        • prefetch rejection is swallowed (no unhandled rejection)
 *        • prefetch carries the GPS heading hint
 *   2. Pure-logic mirror of the adoption predicate — documents the contract
 *      so a later extraction to a lib helper keeps the same semantics.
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

// ── source-level wiring ──────────────────────────────────────────────────────

test('map.tsx declares the prefetch ref and generation counter', () => {
  assert.ok(
    mapSrc.includes('const reroutePrefetchRef = useRef<{'),
    'Expected reroutePrefetchRef declaration in map.tsx',
  );
  assert.ok(
    mapSrc.includes('const reroutePrefetchGenRef = useRef(0)'),
    'Expected reroutePrefetchGenRef = useRef(0) in map.tsx',
  );
});

test('prefetch fires only while off-route, unconfirmed, and outside a reroute lock', () => {
  assert.ok(
    mapSrc.includes('if (offNow && !shouldReroute && !rerouteLockRef.current) {'),
    'Prefetch gate must require offNow && !shouldReroute && !rerouteLockRef.current — ' +
      'firing it after confirmation or during an active reroute would double-fetch',
  );
});

test('back-on-route discards the prefetch and bumps the generation', () => {
  const idx = mapSrc.indexOf('} else if (!offNow && reroutePrefetchRef.current) {');
  assert.ok(idx !== -1, 'Expected the back-on-route discard branch in map.tsx');
  const window = mapSrc.slice(idx, idx + 400);
  assert.ok(
    window.includes('reroutePrefetchGenRef.current++'),
    'Discard must bump the generation so an in-flight response can never be adopted later',
  );
  assert.ok(
    window.includes('reroutePrefetchRef.current = null'),
    'Discard must null the ref — a stale prefetch object must not linger',
  );
});

test('stopDrive bumps the prefetch generation and nulls the ref (trip-end guard)', () => {
  const start = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(start !== -1, 'stopDrive must be defined in map.tsx');
  const end = mapSrc.indexOf('\n  }, [', start + 1);
  assert.ok(end !== -1, 'stopDrive useCallback closing deps array must exist');
  const body = mapSrc.slice(start, end);
  assert.ok(
    body.includes('reroutePrefetchGenRef.current++'),
    'stopDrive must bump reroutePrefetchGenRef so a prefetch for the ended trip is never adopted',
  );
  assert.ok(
    body.includes('reroutePrefetchRef.current = null'),
    'stopDrive must null reroutePrefetchRef',
  );
});

test('adoption requires destination match, <8s freshness, and generation match', () => {
  const idx = mapSrc.indexOf('const usablePrefetch =');
  assert.ok(idx !== -1, 'Expected the usablePrefetch predicate in the reroute block');
  const window = mapSrc.slice(idx, idx + 300);
  assert.ok(window.includes('pf.dest === rerouteDest'), 'must match the CURRENT destination');
  assert.ok(window.includes('pf.startedAt < 8_000') || window.includes('Date.now() - pf.startedAt < 8_000'),
    'must be fresh (<8 s) — position drifts a block in that time');
  assert.ok(window.includes('pf.gen === reroutePrefetchGenRef.current'),
    'must match the live generation — a discarded/trip-ended prefetch may never be installed');
});

test('the reroute block checks the generation again after the await (trip-end mid-fetch)', () => {
  assert.ok(
    mapSrc.includes('if (rerouteGen !== reroutePrefetchGenRef.current) {'),
    'After the fetch resolves, a generation mismatch means the trip ended mid-fetch — install nothing, speak nothing',
  );
});

test('a discarded prefetch rejection is swallowed (no unhandled promise rejection)', () => {
  const idx = mapSrc.indexOf('reroutePrefetchRef.current = { promise, dest: pfDest');
  assert.ok(idx !== -1, 'Expected prefetch ref assignment in map.tsx');
  const before = mapSrc.slice(Math.max(0, idx - 400), idx);
  assert.ok(
    before.includes('promise.catch(() => {})'),
    'The prefetch promise must have a no-op catch — a discarded prefetch failing must never crash',
  );
});

test('the prefetch and the live reroute fetch both carry the GPS heading hint', () => {
  const matches = mapSrc.match(/carHeadingRef\.current >= 0 && carHeadingRef\.current < 360 \? carHeadingRef\.current : undefined/g) ?? [];
  assert.ok(
    matches.length >= 3,
    `Expected the heading-hint expression at the prefetch site and both reroute fetch sites (found ${matches.length})`,
  );
});

// ── pure-logic mirror of the adoption predicate ──────────────────────────────

interface Prefetch { dest: object; startedAt: number; gen: number }

function usablePrefetch(
  pf: Prefetch | null,
  rerouteDest: object,
  liveGen: number,
  now: number,
): boolean {
  return !!pf && pf.dest === rerouteDest && now - pf.startedAt < 8_000 && pf.gen === liveGen;
}

test('adoption predicate: fresh same-destination same-generation prefetch is adopted', () => {
  const dest = {};
  assert.equal(usablePrefetch({ dest, startedAt: 1_000, gen: 4 }, dest, 4, 3_000), true);
});

test('adoption predicate: destination changed mid-detour → prefetch rejected', () => {
  const oldDest = {};
  const newDest = {};
  assert.equal(usablePrefetch({ dest: oldDest, startedAt: 1_000, gen: 4 }, newDest, 4, 3_000), false);
});

test('adoption predicate: prefetch older than 8s → rejected (position drifted a block)', () => {
  const dest = {};
  assert.equal(usablePrefetch({ dest, startedAt: 0, gen: 4 }, dest, 4, 8_000), false);
  assert.equal(usablePrefetch({ dest, startedAt: 0, gen: 4 }, dest, 4, 7_999), true);
});

test('adoption predicate: generation bumped (discard or trip end) → rejected', () => {
  const dest = {};
  assert.equal(usablePrefetch({ dest, startedAt: 1_000, gen: 4 }, dest, 5, 3_000), false);
});

test('adoption predicate: no prefetch in hand → falls through to the live fetch', () => {
  assert.equal(usablePrefetch(null, {}, 4, 3_000), false);
});
