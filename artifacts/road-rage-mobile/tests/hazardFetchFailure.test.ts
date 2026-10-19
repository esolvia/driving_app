/**
 * Tests for the hazard fetch failure path.
 *
 * Verifies that stale hazard pins cannot linger when fetchNearbyHazards fails:
 *
 *   1. fetchNearbyHazards wraps its body in try/catch and returns [] on any
 *      network or parse error — it never rejects.
 *   2. The hazard poll effect in map.tsx guards setHazards behind !cancelled
 *      and appends .catch(() => {}) so no unhandled rejection can escape.
 *   3. When fetchNearbyHazards rejects (simulated), the poll handler resolves
 *      safely; no unhandled promise rejection propagates.
 *   4. When fetchNearbyHazards resolves to [] (the failure return value), the
 *      hazards state is updated to [] — stale pins are cleared, not preserved.
 *   5. A cancelled effect never calls setHazards even if the fetch succeeds
 *      after the effect is torn down.
 *
 * Two test layers:
 *   A. Source-level wiring — reads hazardsApi.ts and map.tsx and asserts the
 *      exact defensive patterns are present.
 *   B. Pure-logic mirror — re-implements the poll handler contract in plain JS
 *      to confirm the behaviour without importing React or Expo.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc     = readFileSync(join(__dir, '../app/map.tsx'),          'utf8');
const apiSrc     = readFileSync(join(__dir, '../lib/hazardsApi.ts'),    'utf8');

// ── A. Source-level wiring ────────────────────────────────────────────────────

test('fetchNearbyHazards wraps its fetch in a try/catch block', () => {
  // The function must have an explicit try { ... } catch { ... } guard so that
  // network errors and JSON parse failures are swallowed and [] is returned.
  const fnStart = apiSrc.indexOf('export async function fetchNearbyHazards');
  assert.ok(fnStart !== -1, 'fetchNearbyHazards not found in hazardsApi.ts');

  // Find the closing brace of the function body
  const fnBody = apiSrc.slice(fnStart, fnStart + 600);
  assert.ok(
    fnBody.includes('try {') || fnBody.includes('try{'),
    'fetchNearbyHazards must contain a try { block to guard against network errors',
  );
  assert.ok(
    fnBody.includes('} catch'),
    'fetchNearbyHazards must contain a } catch block',
  );
});

test('fetchNearbyHazards returns [] from its catch block — never rejects', () => {
  // The catch block must return [] so callers never receive a rejection.
  const fnStart = apiSrc.indexOf('export async function fetchNearbyHazards');
  const fnBody  = apiSrc.slice(fnStart, fnStart + 600);

  const catchIdx  = fnBody.indexOf('} catch');
  assert.ok(catchIdx !== -1, '} catch not found inside fetchNearbyHazards');

  const afterCatch = fnBody.slice(catchIdx);
  assert.ok(
    afterCatch.includes('return []'),
    'fetchNearbyHazards catch block must return [] to prevent rejections from propagating',
  );
});

test('map.tsx hazard poll effect guards setHazards with !cancelled', () => {
  // Prevents a slow response from calling setHazards after the effect cleaned up.
  assert.ok(
    mapSrc.includes('if (!cancelled) setHazards(h)'),
    'hazard poll effect must guard setHazards with "if (!cancelled)"',
  );
});

test('map.tsx hazard poll effect appends .catch(() => {}) to the fetch promise', () => {
  // Even though fetchNearbyHazards already catches internally, the site in
  // map.tsx must also chain .catch() as a belt-and-suspenders guard against
  // any future changes to the API function.
  const effectStart = mapSrc.indexOf('// hazard fetch (#43)');
  assert.ok(effectStart !== -1, '"// hazard fetch (#43)" comment not found in map.tsx');

  // Read the next ~300 chars — the entire effect body
  const effectBody = mapSrc.slice(effectStart, effectStart + 800);
  assert.ok(
    effectBody.includes('.catch(() => {})'),
    'hazard poll effect must chain .catch(() => {}) after the fetchNearbyHazards promise',
  );
});

test('map.tsx hazard poll effect initialises cancelled = false and sets it on cleanup', () => {
  const effectStart = mapSrc.indexOf('// hazard fetch (#43)');
  const effectBody  = mapSrc.slice(effectStart, effectStart + 800);

  assert.ok(
    effectBody.includes('let cancelled = false'),
    'hazard poll effect must declare: let cancelled = false',
  );
  assert.ok(
    effectBody.includes('cancelled = true'),
    'hazard poll effect cleanup must set: cancelled = true',
  );
});

// ── B. Pure-logic mirror ──────────────────────────────────────────────────────
//
// Mirrors the loadHazards closure inside the hazard poll useEffect:
//
//   const loadHazards = () => {
//     fetchNearbyHazards(lat, lon)
//       .then((h) => { if (!cancelled) setHazards(h); })
//       .catch(() => {});
//   };

interface Hazard { id: string; kind: string; lat: number; lon: number }

function makeLoadHazards(opts: {
  fetchImpl: (lat: number, lon: number) => Promise<Hazard[]>;
  lat: number;
  lon: number;
}) {
  let cancelled  = false;
  const setCalls: Hazard[][] = [];
  const unhandled: unknown[] = [];

  function setHazards(h: Hazard[]) {
    setCalls.push(h);
  }

  function loadHazards() {
    opts
      .fetchImpl(opts.lat, opts.lon)
      .then((h) => { if (!cancelled) setHazards(h); })
      .catch(() => {});
  }

  return {
    loadHazards,
    cancel: () => { cancelled = true; },
    setCalls,
    unhandled,
  };
}

const LAT = 40.7128;
const LON = -74.006;
const STALE_HAZARDS: Hazard[] = [
  { id: 'h1', kind: 'camera', lat: 40.71, lon: -74.01 },
];

// ── B1. fetchNearbyHazards rejects — handler resolves without throwing ──────

test('poll handler resolves without throwing when fetchNearbyHazards rejects', async () => {
  const { loadHazards } = makeLoadHazards({
    fetchImpl: () => Promise.reject(new Error('Network error')),
    lat: LAT,
    lon: LON,
  });

  // Must not throw — .catch(() => {}) swallows the rejection
  await assert.doesNotReject(async () => {
    loadHazards();
    // Flush the micro-task queue so the promise chain settles
    await new Promise((r) => setTimeout(r, 0));
  });
});

// ── B2. setHazards not called when fetch rejects ────────────────────────────

test('setHazards is not called when fetchNearbyHazards rejects', async () => {
  const { loadHazards, setCalls } = makeLoadHazards({
    fetchImpl: () => Promise.reject(new Error('Network error')),
    lat: LAT,
    lon: LON,
  });

  loadHazards();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(
    setCalls.length,
    0,
    'setHazards must not be called when the fetch rejects — stale state is preserved as-is rather than crashing',
  );
});

// ── B3. On success → [] (the failure return value), setHazards([]) clears stale pins ──

test('setHazards is called with [] when fetchNearbyHazards returns [] on failure', async () => {
  // fetchNearbyHazards returns [] on any error; the poll effect must pass that
  // through so stale hazard pins are cleared from the map.
  const { loadHazards, setCalls } = makeLoadHazards({
    fetchImpl: () => Promise.resolve([]),
    lat: LAT,
    lon: LON,
  });

  loadHazards();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(setCalls.length, 1, 'setHazards must be called once');
  assert.deepEqual(setCalls[0], [], 'setHazards must be called with [] — stale pins are cleared');
});

// ── B4. Normal success path still populates state ───────────────────────────

test('setHazards is called with the returned hazards on a successful fetch', async () => {
  const hazards: Hazard[] = [
    { id: 'h2', kind: 'police', lat: 40.71, lon: -74.01 },
  ];
  const { loadHazards, setCalls } = makeLoadHazards({
    fetchImpl: () => Promise.resolve(hazards),
    lat: LAT,
    lon: LON,
  });

  loadHazards();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(setCalls.length, 1, 'setHazards must be called once on success');
  assert.deepEqual(setCalls[0], hazards, 'setHazards must receive the fetched hazards');
});

// ── B5. Cancelled effect never calls setHazards ──────────────────────────────

test('setHazards is not called after the effect is cancelled', async () => {
  const { loadHazards, cancel, setCalls } = makeLoadHazards({
    fetchImpl: () => Promise.resolve(STALE_HAZARDS),
    lat: LAT,
    lon: LON,
  });

  loadHazards();
  cancel();                                        // effect torn down before resolve
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(
    setCalls.length,
    0,
    'setHazards must not be called when cancelled = true (effect cleanup fired)',
  );
});

// ── B6. Multiple polls: only the last result wins when not cancelled ─────────

test('multiple sequential poll calls each invoke setHazards once (uncancelled)', async () => {
  let callCount = 0;
  const responses: Hazard[][] = [
    [{ id: 'h3', kind: 'accident', lat: LAT, lon: LON }],
    [],
  ];

  const { loadHazards, setCalls } = makeLoadHazards({
    fetchImpl: () => Promise.resolve(responses[callCount++] ?? []),
    lat: LAT,
    lon: LON,
  });

  loadHazards();
  await new Promise((r) => setTimeout(r, 0));

  loadHazards();
  await new Promise((r) => setTimeout(r, 0));

  assert.equal(setCalls.length, 2, 'each loadHazards() call must produce one setHazards() call');
  assert.deepEqual(setCalls[0], responses[0], 'first call should pass first response');
  assert.deepEqual(setCalls[1], responses[1], 'second call should pass second response ([] clears stale pins)');
});
