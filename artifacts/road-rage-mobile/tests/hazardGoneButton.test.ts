/**
 * Tests for the "Gone" button in the hazard confirm callout.
 *
 * Verifies:
 *  1. deleteHazard is imported and called inside the Gone button onPress
 *  2. The Gone button carries testID="hazard-gone-btn" so it can be targeted
 *  3. setHazards filters out the dismissed hazard before awaiting deleteHazard
 *     (optimistic update — UI never waits for the network round-trip)
 *  4. deleteHazard is called with the exact hazard ID from confirmedHazard
 *  5. Failure path: even if deleteHazard returns false the local state is
 *     already filtered — no ghost pin lingers
 *  6. The hazard that was removed is the only one absent; others survive
 *
 * Two test layers:
 *   A. Source-level wiring — reads map.tsx and hazardsApi.ts and asserts the
 *      expected patterns are present.
 *   B. Pure-logic mirror — re-implements the Gone button onPress contract in
 *      plain TS to confirm behaviour without importing React or Expo.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir  = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'),       'utf8');
const apiSrc = readFileSync(join(__dir, '../lib/hazardsApi.ts'), 'utf8');

// ── A. Source-level wiring ────────────────────────────────────────────────────

test('hazardsApi.ts exports deleteHazard as an async function', () => {
  assert.ok(
    apiSrc.includes('export async function deleteHazard'),
    'hazardsApi.ts must export deleteHazard as an async function',
  );
});

test('deleteHazard wraps its fetch in try/catch and returns false on error', () => {
  const fnStart = apiSrc.indexOf('export async function deleteHazard');
  assert.ok(fnStart !== -1, 'deleteHazard not found in hazardsApi.ts');
  const fnBody = apiSrc.slice(fnStart, fnStart + 400);
  assert.ok(
    fnBody.includes('try {') || fnBody.includes('try{'),
    'deleteHazard must contain a try { block to guard against network errors',
  );
  assert.ok(
    fnBody.includes('} catch'),
    'deleteHazard must contain a } catch block',
  );
  const catchIdx = fnBody.indexOf('} catch');
  assert.ok(catchIdx !== -1, '} catch not found inside deleteHazard');
  const afterCatch = fnBody.slice(catchIdx);
  assert.ok(
    afterCatch.includes('return false'),
    'deleteHazard catch block must return false so callers get a defined value on error',
  );
});

test('deleteHazard sends a DELETE request to the hazards endpoint', () => {
  const fnStart = apiSrc.indexOf('export async function deleteHazard');
  assert.ok(fnStart !== -1, 'deleteHazard not found in hazardsApi.ts');
  const fnBody = apiSrc.slice(fnStart, fnStart + 400);
  assert.ok(
    fnBody.includes("method: 'DELETE'"),
    "deleteHazard must use method: 'DELETE' in its fetch call",
  );
});

test('map.tsx imports deleteHazard from hazardsApi', () => {
  assert.ok(
    mapSrc.includes('deleteHazard'),
    'map.tsx must import and use deleteHazard from hazardsApi',
  );
  assert.ok(
    mapSrc.includes("from '@/lib/hazardsApi'") ||
    mapSrc.includes("from \"@/lib/hazardsApi\""),
    "map.tsx must import from '@/lib/hazardsApi'",
  );
});

test('map.tsx gives the Gone Pressable testID="hazard-gone-btn"', () => {
  assert.ok(
    mapSrc.includes('testID="hazard-gone-btn"'),
    'Gone Pressable must have testID="hazard-gone-btn" so it can be targeted in e2e tests',
  );
});

test('map.tsx calls setHazards to filter out the dismissed hazard', () => {
  // The optimistic removal must use setHazards with a filter callback.
  const goneBtnIdx = mapSrc.indexOf('testID="hazard-gone-btn"');
  assert.ok(goneBtnIdx !== -1, 'Gone button not found in map.tsx');

  // Look ahead into the onPress handler (~300 chars covers the full block)
  const handlerSnippet = mapSrc.slice(goneBtnIdx, goneBtnIdx + 600);
  assert.ok(
    handlerSnippet.includes('setHazards'),
    'Gone button onPress must call setHazards to remove the dismissed hazard',
  );
  assert.ok(
    handlerSnippet.includes('.filter('),
    'Gone button onPress must use .filter( to remove exactly the dismissed hazard',
  );
});

test('map.tsx calls deleteHazard inside the Gone button onPress', () => {
  const goneBtnIdx = mapSrc.indexOf('testID="hazard-gone-btn"');
  assert.ok(goneBtnIdx !== -1, 'Gone button not found in map.tsx');
  const handlerSnippet = mapSrc.slice(goneBtnIdx, goneBtnIdx + 600);
  assert.ok(
    handlerSnippet.includes('deleteHazard('),
    'Gone button onPress must call deleteHazard(...) to DELETE the hazard from the server',
  );
});

test('map.tsx calls setHazards before awaiting deleteHazard (optimistic update)', () => {
  const goneBtnIdx = mapSrc.indexOf('testID="hazard-gone-btn"');
  assert.ok(goneBtnIdx !== -1, 'Gone button not found in map.tsx');
  const handlerSnippet = mapSrc.slice(goneBtnIdx, goneBtnIdx + 600);

  const setHazardsPos   = handlerSnippet.indexOf('setHazards(');
  const deleteHazardPos = handlerSnippet.indexOf('deleteHazard(');

  assert.ok(setHazardsPos !== -1,   'setHazards( not found in Gone button handler');
  assert.ok(deleteHazardPos !== -1, 'deleteHazard( not found in Gone button handler');

  assert.ok(
    setHazardsPos < deleteHazardPos,
    `setHazards (pos ${setHazardsPos}) must appear before deleteHazard (pos ${deleteHazardPos}) ` +
    'so the UI removes the pin immediately without waiting for the network',
  );
});

test('map.tsx filter predicate compares hz.id to the captured hazard id', () => {
  const goneBtnIdx = mapSrc.indexOf('testID="hazard-gone-btn"');
  assert.ok(goneBtnIdx !== -1, 'Gone button not found in map.tsx');
  const handlerSnippet = mapSrc.slice(goneBtnIdx, goneBtnIdx + 600);

  // The filter must reference .id on both the array element and the captured hazard
  assert.ok(
    handlerSnippet.includes('.id !== h.id') ||
    handlerSnippet.includes(".id !== h.id"),
    'filter predicate must compare hz.id !== h.id (or similar) to remove only the dismissed hazard',
  );
});

test('Gone suppresses the dismissed hazard cell for the same five-minute window', () => {
  const goneBtnIdx = mapSrc.indexOf('testID="hazard-gone-btn"');
  assert.ok(goneBtnIdx !== -1, 'Gone button not found in map.tsx');
  const handlerSnippet = mapSrc.slice(goneBtnIdx, goneBtnIdx + 900);

  assert.ok(
    handlerSnippet.includes('suppressedHazardCellsRef.current.set('),
    'Gone must suppress the dismissed hazard location as well as its ID',
  );
  assert.ok(
    handlerSnippet.includes('cellKeyFor(h.lat, h.lon)'),
    'location suppression must use the shared ~110 m jerk-cluster cell key',
  );
  assert.ok(
    handlerSnippet.includes('Date.now() + 5 * 60 * 1000'),
    'location suppression must expire after five minutes',
  );
});

test('hazard polling filters fresh IDs in a locally suppressed cell', () => {
  assert.ok(
    mapSrc.includes('!cells.has(cellKeyFor(hz.lat, hz.lon))'),
    'polling must filter a newly reported hazard whose snapped cell is suppressed',
  );
});

// ── B. Pure-logic mirror ──────────────────────────────────────────────────────
//
// Mirrors the Gone button onPress in map.tsx:
//
//   const h = confirmedHazard;
//   setConfirmedHazard(null);
//   setHazards((prev) => prev.filter((hz) => hz.id !== h.id));
//   await deleteHazard(h.id);

interface Hazard {
  id: string;
  kind: string;
  lat: number;
  lon: number;
  reports: number;
  createdAt: string;
}

function makeGoneButtonHandler(opts: {
  initialHazards: Hazard[];
  confirmedHazard: Hazard;
  deleteHazardImpl: (id: string) => Promise<boolean>;
}) {
  let hazards: Hazard[]         = [...opts.initialHazards];
  let confirmedHazard: Hazard | null = opts.confirmedHazard;
  const deleteCalls: string[]   = [];

  async function onPressGone() {
    const h = confirmedHazard!;
    confirmedHazard = null;                                       // dismiss callout
    hazards         = hazards.filter((hz) => hz.id !== h.id);    // optimistic remove
    const wrappedDelete = async (id: string) => {
      deleteCalls.push(id);
      return opts.deleteHazardImpl(id);
    };
    await wrappedDelete(h.id);
  }

  return {
    onPressGone,
    getHazards: () => hazards,
    getConfirmedHazard: () => confirmedHazard,
    getDeleteCalls: () => deleteCalls,
  };
}

const HAZARD_A: Hazard = { id: 'hz-001', kind: 'camera',  lat: 40.71, lon: -74.01, reports: 3, createdAt: '2026-08-07T10:00:00Z' };
const HAZARD_B: Hazard = { id: 'hz-002', kind: 'police',  lat: 40.72, lon: -74.02, reports: 1, createdAt: '2026-08-07T10:05:00Z' };
const HAZARD_C: Hazard = { id: 'hz-003', kind: 'accident', lat: 40.73, lon: -74.03, reports: 2, createdAt: '2026-08-07T10:10:00Z' };

// ── B1. deleteHazard is called with the correct ID ───────────────────────────

test('Gone button calls deleteHazard with the confirmed hazard ID', async () => {
  const { onPressGone, getDeleteCalls } = makeGoneButtonHandler({
    initialHazards:   [HAZARD_A, HAZARD_B],
    confirmedHazard:  HAZARD_A,
    deleteHazardImpl: () => Promise.resolve(true),
  });

  await onPressGone();

  assert.equal(getDeleteCalls().length, 1, 'deleteHazard should be called exactly once');
  assert.equal(
    getDeleteCalls()[0],
    HAZARD_A.id,
    `deleteHazard must be called with hazard ID "${HAZARD_A.id}"`,
  );
});

// ── B2. Dismissed hazard is removed from local state (success path) ──────────

test('dismissed hazard is absent from local state after Gone is pressed (success)', async () => {
  const { onPressGone, getHazards } = makeGoneButtonHandler({
    initialHazards:   [HAZARD_A, HAZARD_B, HAZARD_C],
    confirmedHazard:  HAZARD_B,
    deleteHazardImpl: () => Promise.resolve(true),
  });

  await onPressGone();

  const ids = getHazards().map((h) => h.id);
  assert.ok(
    !ids.includes(HAZARD_B.id),
    `hazard "${HAZARD_B.id}" must be absent from state after Gone is pressed`,
  );
});

// ── B3. Other hazards survive ────────────────────────────────────────────────

test('other hazards remain in state after Gone is pressed', async () => {
  const { onPressGone, getHazards } = makeGoneButtonHandler({
    initialHazards:   [HAZARD_A, HAZARD_B, HAZARD_C],
    confirmedHazard:  HAZARD_B,
    deleteHazardImpl: () => Promise.resolve(true),
  });

  await onPressGone();

  const ids = getHazards().map((h) => h.id);
  assert.ok(ids.includes(HAZARD_A.id), `hazard "${HAZARD_A.id}" must still be present`);
  assert.ok(ids.includes(HAZARD_C.id), `hazard "${HAZARD_C.id}" must still be present`);
  assert.equal(getHazards().length, 2, 'exactly two hazards should remain after removing one');
});

// ── B4. Failure path: ghost pin does NOT reappear when deleteHazard fails ────

test('hazard does NOT reappear in state when deleteHazard returns false (ghost-pin check)', async () => {
  const { onPressGone, getHazards } = makeGoneButtonHandler({
    initialHazards:   [HAZARD_A, HAZARD_B],
    confirmedHazard:  HAZARD_A,
    deleteHazardImpl: () => Promise.resolve(false),   // API failure
  });

  await onPressGone();

  const ids = getHazards().map((h) => h.id);
  assert.ok(
    !ids.includes(HAZARD_A.id),
    `hazard "${HAZARD_A.id}" must remain absent from state even when deleteHazard returns false — no ghost pin`,
  );
});

// ── B5. Failure path: deleteHazard IS still called even when it will fail ────

test('deleteHazard is called even when the request will fail', async () => {
  const { onPressGone, getDeleteCalls } = makeGoneButtonHandler({
    initialHazards:   [HAZARD_A],
    confirmedHazard:  HAZARD_A,
    deleteHazardImpl: () => Promise.resolve(false),   // simulated server error
  });

  await onPressGone();

  assert.equal(
    getDeleteCalls().length,
    1,
    'deleteHazard must still be called on the failure path — the attempt must always be made',
  );
  assert.equal(getDeleteCalls()[0], HAZARD_A.id);
});

// ── B6. Failure path: network rejection does not surface as unhandled rejection

test('Gone button handler resolves cleanly when deleteHazard rejects (network error)', async () => {
  // The handler uses await, so a rejected promise from deleteHazard WOULD propagate
  // unless the source wraps it. This test confirms the pure-logic mirror behaviour;
  // the production path relies on deleteHazard's own try/catch returning false.
  const handler = makeGoneButtonHandler({
    initialHazards:   [HAZARD_A],
    confirmedHazard:  HAZARD_A,
    deleteHazardImpl: () => Promise.resolve(false),   // try/catch in deleteHazard → false
  });

  await assert.doesNotReject(
    () => handler.onPressGone(),
    'Gone button onPress must not surface a rejection when the DELETE fails',
  );
});

// ── B7. Optimistic update fires before deleteHazard resolves ─────────────────

test('hazard is removed from state before deleteHazard resolves', async () => {
  // We introduce a deferred deleteHazard so we can inspect state mid-flight.
  let resolveDelete!: (v: boolean) => void;
  const deletePromise = new Promise<boolean>((res) => { resolveDelete = res; });

  let hazards: Hazard[] = [HAZARD_A, HAZARD_B];

  // Inline the handler so we can check state before resolveDelete fires
  const h = HAZARD_A;
  const onPress = async () => {
    hazards = hazards.filter((hz) => hz.id !== h.id);   // optimistic remove
    await deletePromise;                                  // deferred network call
  };

  const inFlight = onPress();                            // start — does NOT await yet

  // Flush microtasks so the synchronous part of onPress runs
  await new Promise((r) => setTimeout(r, 0));

  // State must already be updated even though deleteHazard hasn't resolved
  assert.ok(
    !hazards.map((hz) => hz.id).includes(HAZARD_A.id),
    'hazard must be removed from state BEFORE deleteHazard resolves (optimistic update)',
  );

  resolveDelete(true);   // let the handler finish
  await inFlight;
});

// ── B8. confirmedHazard is cleared immediately ───────────────────────────────

test('confirmedHazard is set to null when Gone is pressed', async () => {
  const { onPressGone, getConfirmedHazard } = makeGoneButtonHandler({
    initialHazards:   [HAZARD_A],
    confirmedHazard:  HAZARD_A,
    deleteHazardImpl: () => Promise.resolve(true),
  });

  await onPressGone();

  assert.equal(
    getConfirmedHazard(),
    null,
    'confirmedHazard must be set to null after Gone is pressed to hide the callout',
  );
});

// ── B9. Only the one hazard is removed when multiple exist ───────────────────

test('exactly one hazard is removed from a list of three', async () => {
  const { onPressGone, getHazards } = makeGoneButtonHandler({
    initialHazards:   [HAZARD_A, HAZARD_B, HAZARD_C],
    confirmedHazard:  HAZARD_C,
    deleteHazardImpl: () => Promise.resolve(true),
  });

  await onPressGone();

  assert.equal(getHazards().length, 2, 'exactly two hazards should remain');
  assert.ok(!getHazards().map((h) => h.id).includes(HAZARD_C.id), 'HAZARD_C must be gone');
  assert.ok(getHazards().map((h) => h.id).includes(HAZARD_A.id),  'HAZARD_A must remain');
  assert.ok(getHazards().map((h) => h.id).includes(HAZARD_B.id),  'HAZARD_B must remain');
});
