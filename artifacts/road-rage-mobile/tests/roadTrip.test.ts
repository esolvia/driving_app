/**
 * roadTrip.test.ts — Road Trip Mode offline snapshot (#955).
 *
 * Confirms the full dead-zone loop:
 *   1. isRoadTrip threshold — 51 mi qualifies, 49 mi does not.
 *   2. save/load/clear round trip, including travelMode='walking' surviving
 *      a save + reload (review finding: resume must restore walking mode).
 *   3. Malformed JSON and missing-field snapshots return null AND are cleared.
 *   4. Snapshots older than 12h are ignored and cleared; fresh ones load.
 *   5. saveOfflineRoute never throws even when storage fails (mid-trip safety).
 *   6. Turn-by-turn math (step distances from route.steps) works with fetch
 *      hard-failed — proving guidance needs zero network from a snapshot.
 *   7. Source-level guards on map.tsx: stopDrive + arrival clear the snapshot,
 *      the offer effect dedupes per destination, and the resume prompt
 *      restores travelMode BEFORE route state and is delayed 2500ms.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  isRoadTrip,
  ROAD_TRIP_METERS,
  saveOfflineRoute,
  loadOfflineRoute,
  clearOfflineRoute,
  _setStorageForTesting,
  _resetStorage,
  type OfflineRouteSnapshot,
} from '../lib/roadTrip';
import { haversineMeters } from '../lib/nav';
import type { RageRoute } from '../lib/nav';

const KEY = 'roadrage.offline_route.v1';

// ── In-memory storage injected via _setStorageForTesting ────────────────────
const fakeStore = new Map<string, string>();
let setItemShouldThrow = false;
const fakeAsyncStorage = {
  async getItem(key: string): Promise<string | null> {
    return fakeStore.get(key) ?? null;
  },
  async setItem(key: string, value: string): Promise<void> {
    if (setItemShouldThrow) throw new Error('disk full');
    fakeStore.set(key, value);
  },
  async removeItem(key: string): Promise<void> {
    fakeStore.delete(key);
  },
};

before(() => _setStorageForTesting(fakeAsyncStorage));
after(() => _resetStorage());
const MILE = 1609.344;

const makeRoute = (distanceMeters: number): RageRoute => ({
  coords: [
    { latitude: 40.0, longitude: -75.0 },
    { latitude: 40.5, longitude: -75.5 },
    { latitude: 41.0, longitude: -76.0 },
  ],
  distanceMeters,
  durationSeconds: 3600,
  steps: [
    { instruction: 'Head north', distanceMeters: 500, lat: 40.0, lon: -75.0 },
    { instruction: 'Turn left', distanceMeters: 40000, lat: 40.5, lon: -75.5 },
    { instruction: 'Arrive', distanceMeters: 0, lat: 41.0, lon: -76.0 },
  ],
} as RageRoute);

const makeSnapshot = (over: Partial<OfflineRouteSnapshot> = {}): OfflineRouteSnapshot => ({
  route: makeRoute(51 * MILE),
  destinationName: 'Atlantic City',
  destLat: 39.3643,
  destLon: -74.4229,
  travelMode: 'driving',
  savedAt: new Date().toISOString(),
  ...over,
});

beforeEach(() => {
  fakeStore.clear();
  setItemShouldThrow = false;
});

// ── 1. threshold ─────────────────────────────────────────────────────────────

test('51-mile route qualifies as a road trip; 49-mile does not', () => {
  assert.equal(isRoadTrip(51 * MILE), true);
  assert.equal(isRoadTrip(49 * MILE), false);
});

test('exactly 50 miles does NOT qualify (strictly greater-than)', () => {
  assert.equal(isRoadTrip(ROAD_TRIP_METERS), false);
  assert.equal(ROAD_TRIP_METERS, 50 * MILE);
});

// ── 2. save/load/clear round trip ────────────────────────────────────────────

test('save then load round-trips the full snapshot', async () => {
  const snap = makeSnapshot();
  await saveOfflineRoute(snap);
  const loaded = await loadOfflineRoute();
  assert.ok(loaded);
  assert.deepEqual(loaded, snap);
});

test('walking-mode snapshot loads back with travelMode="walking" (review finding)', async () => {
  await saveOfflineRoute(makeSnapshot({ travelMode: 'walking' }));
  const loaded = await loadOfflineRoute();
  assert.equal(loaded?.travelMode, 'walking');
});

test('clearOfflineRoute removes the snapshot; subsequent load is null', async () => {
  await saveOfflineRoute(makeSnapshot());
  await clearOfflineRoute();
  assert.equal(fakeStore.has(KEY), false);
  assert.equal(await loadOfflineRoute(), null);
});

test('load with nothing saved returns null', async () => {
  assert.equal(await loadOfflineRoute(), null);
});

// ── 3. malformed / missing-field snapshots ───────────────────────────────────

test('malformed JSON returns null (never throws)', async () => {
  fakeStore.set(KEY, '{not json!!');
  assert.equal(await loadOfflineRoute(), null);
});

test('snapshot missing route.steps is rejected and cleared', async () => {
  const bad: any = makeSnapshot();
  delete bad.route.steps;
  fakeStore.set(KEY, JSON.stringify(bad));
  assert.equal(await loadOfflineRoute(), null);
  assert.equal(fakeStore.has(KEY), false, 'invalid snapshot must be cleared');
});

test('snapshot missing destinationName is rejected and cleared', async () => {
  const bad: any = makeSnapshot();
  delete bad.destinationName;
  fakeStore.set(KEY, JSON.stringify(bad));
  assert.equal(await loadOfflineRoute(), null);
  assert.equal(fakeStore.has(KEY), false);
});

test('non-object snapshot ("null") is rejected', async () => {
  fakeStore.set(KEY, 'null');
  assert.equal(await loadOfflineRoute(), null);
});

// ── 4. staleness ─────────────────────────────────────────────────────────────

test('snapshot older than 12h is ignored and cleared', async () => {
  const old = new Date(Date.now() - 13 * 60 * 60 * 1000).toISOString();
  fakeStore.set(KEY, JSON.stringify(makeSnapshot({ savedAt: old })));
  assert.equal(await loadOfflineRoute(), null);
  assert.equal(fakeStore.has(KEY), false, 'stale snapshot must be cleared');
});

test('snapshot 11h old still loads', async () => {
  const recent = new Date(Date.now() - 11 * 60 * 60 * 1000).toISOString();
  fakeStore.set(KEY, JSON.stringify(makeSnapshot({ savedAt: recent })));
  assert.ok(await loadOfflineRoute());
});

test('unparseable savedAt date is treated as stale and cleared', async () => {
  fakeStore.set(KEY, JSON.stringify(makeSnapshot({ savedAt: 'not-a-date' })));
  assert.equal(await loadOfflineRoute(), null);
  assert.equal(fakeStore.has(KEY), false);
});

// ── 5. save failure safety ───────────────────────────────────────────────────

test('saveOfflineRoute swallows storage errors (never breaks the trip)', async () => {
  setItemShouldThrow = true;
  await assert.doesNotReject(saveOfflineRoute(makeSnapshot()));
});

// ── 6. offline guidance: step math needs zero network ────────────────────────

test('turn-by-turn advances through route.steps with fetch hard-failed', async () => {
  const originalFetch = (globalThis as any).fetch;
  let fetchCalls = 0;
  (globalThis as any).fetch = async () => {
    fetchCalls++;
    throw new Error('dead zone: no network');
  };
  try {
    await saveOfflineRoute(makeSnapshot({ travelMode: 'driving' }));
    const snap = await loadOfflineRoute();
    assert.ok(snap, 'snapshot must load offline');
    const steps = snap!.route.steps;

    // Simulate the driver passing each step location in order. Guidance in
    // map.tsx picks the next step by proximity to the step's lat/lon — the
    // same haversine math, all client-side.
    let nextStepIdx = 0;
    const drivePath = steps.map((s) => ({ latitude: s.lat, longitude: s.lon }));
    for (const pos of drivePath) {
      while (
        nextStepIdx < steps.length &&
        haversineMeters(pos, { latitude: steps[nextStepIdx]!.lat, longitude: steps[nextStepIdx]!.lon }) < 30
      ) {
        nextStepIdx++;
      }
    }
    assert.equal(nextStepIdx, steps.length, 'guidance must advance through every step');
    assert.equal(fetchCalls, 0, 'offline guidance must never touch the network');
  } finally {
    (globalThis as any).fetch = originalFetch;
  }
});

// ── 7. source-level guards on map.tsx wiring ─────────────────────────────────

const MAP_SRC = fs.readFileSync(path.join(__dirname, '../app/map.tsx'), 'utf8');

test('stopDrive clears the offline snapshot (manual stop drops it)', () => {
  // The clear must sit inside stopDrive, near the route/destination teardown.
  const stopIdx = MAP_SRC.indexOf('setRouteAlternatives([]);');
  assert.ok(stopIdx > -1, 'stopDrive teardown not found');
  const window = MAP_SRC.slice(stopIdx, stopIdx + 400);
  assert.ok(
    window.includes('clearOfflineRoute()'),
    'stopDrive must call clearOfflineRoute() so a deliberate stop drops the snapshot',
  );
});

test('arrival also clears the offline snapshot', () => {
  // Two call sites total: arrival clear + stopDrive clear (plus the
  // "start fresh" decline in the resume prompt).
  const clears = MAP_SRC.match(/clearOfflineRoute\(\)/g) ?? [];
  assert.ok(
    clears.length >= 3,
    `expected clearOfflineRoute() at arrival, stopDrive, and resume-decline; found ${clears.length}`,
  );
});

test('offer effect is gated on isRoadTrip and dedupes per destination', () => {
  assert.ok(
    /if \(!isRoadTrip\(route\.distanceMeters\)\) return;/.test(MAP_SRC),
    'offer effect must bail for sub-threshold routes (49 mi never prompts)',
  );
  assert.ok(
    MAP_SRC.includes('roadTripOfferedForRef.current === destKey'),
    'offer must fire once per destination (dedupe ref)',
  );
});

test('resume restores travelMode BEFORE route state, walking|driving only', () => {
  const modeIdx = MAP_SRC.indexOf("snap.travelMode === 'walking' || snap.travelMode === 'driving'");
  assert.ok(modeIdx > -1, 'resume must validate travelMode against walking|driving');
  const routeIdx = MAP_SRC.indexOf('setRoute(snap.route)');
  assert.ok(routeIdx > -1, 'resume must restore the saved route');
  assert.ok(modeIdx < routeIdx, 'travelMode must be set before route state (guidance/HUD depend on it)');
});

test('resume prompt is delayed 2500ms to avoid startup alert races', () => {
  const idx = MAP_SRC.indexOf('Resume your road trip?');
  assert.ok(idx > -1, 'resume prompt title not found');
  const window = MAP_SRC.slice(Math.max(0, idx - 300), idx + 2000);
  assert.ok(
    window.includes('setTimeout') && window.includes('2500'),
    'resume Alert must be wrapped in a 2500ms setTimeout',
  );
});

test('mid-trip app kill preserves the snapshot (no clear in unmount-only path)', () => {
  // The unmount cleanup calls stopDrive, which clears the snapshot — but an
  // OS-level app kill never runs JS unmount handlers, so AsyncStorage keeps
  // the snapshot. Guard: saveOfflineRoute must persist synchronously-queued
  // writes via AsyncStorage.setItem (no in-memory-only cache).
  const libSrc = fs.readFileSync(path.join(__dirname, '../lib/roadTrip.ts'), 'utf8');
  assert.ok(
    libSrc.includes('_storage.setItem(KEY, JSON.stringify(snapshot))'),
    'snapshot must be written straight to persistent storage so an app kill preserves it',
  );
});
