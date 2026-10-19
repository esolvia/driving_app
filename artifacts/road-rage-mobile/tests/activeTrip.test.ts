/**
 * Active-trip persistence (#bulletproofing) — save/load/clear round trips,
 * staleness, and malformed-payload hardening for lib/activeTrip.ts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  saveActiveTrip,
  loadActiveTrip,
  clearActiveTrip,
  ACTIVE_TRIP_MAX_AGE_MS,
  _setStorageForTesting,
  type ActiveTripSnapshot,
} from '../lib/activeTrip';

function memStorage() {
  const store = new Map<string, string>();
  return {
    store,
    getItem: async (k: string) => store.get(k) ?? null,
    setItem: async (k: string, v: string) => void store.set(k, v),
    removeItem: async (k: string) => void store.delete(k),
  };
}

const route = {
  coords: [
    { latitude: 40, longitude: -74 },
    { latitude: 40.01, longitude: -74 },
  ],
  steps: [{ instruction: 'Turn left', lat: 40.005, lon: -74, maneuverType: 'turn-left' }],
  distanceMeters: 1100,
  durationSeconds: 120,
} as unknown as ActiveTripSnapshot['route'];

const destination = {
  displayName: 'Home',
  shortName: 'Home',
  lat: 40.01,
  lon: -74,
} as ActiveTripSnapshot['destination'];

function snap(overrides?: Partial<ActiveTripSnapshot>): ActiveTripSnapshot {
  return {
    route,
    destination,
    stops: [],
    travelMode: 'driving',
    nextStepIdx: 1,
    savedAt: new Date().toISOString(),
    ...overrides,
  };
}

test('save → load round-trips a fresh snapshot', async () => {
  _setStorageForTesting(memStorage());
  await saveActiveTrip(snap());
  const loaded = await loadActiveTrip();
  assert.ok(loaded);
  assert.equal(loaded!.nextStepIdx, 1);
  assert.equal(loaded!.destination.shortName, 'Home');
  assert.equal(loaded!.route.coords.length, 2);
});

test('clearActiveTrip removes the snapshot', async () => {
  _setStorageForTesting(memStorage());
  await saveActiveTrip(snap());
  await clearActiveTrip();
  assert.equal(await loadActiveTrip(), null);
});

test('stale snapshot (older than max age) is rejected AND cleared', async () => {
  const s = memStorage();
  _setStorageForTesting(s);
  await saveActiveTrip(
    snap({ savedAt: new Date(Date.now() - ACTIVE_TRIP_MAX_AGE_MS - 1000).toISOString() }),
  );
  assert.equal(await loadActiveTrip(), null);
  assert.equal(s.store.size, 0, 'stale snapshot must be cleared as a side effect');
});

test('future-dated savedAt (clock skew) is rejected — negative age is not "fresh"', async () => {
  _setStorageForTesting(memStorage());
  await saveActiveTrip(snap({ savedAt: new Date(Date.now() + 60_000).toISOString() }));
  assert.equal(await loadActiveTrip(), null);
});

test('unparseable savedAt is rejected', async () => {
  _setStorageForTesting(memStorage());
  await saveActiveTrip(snap({ savedAt: 'not-a-date' }));
  assert.equal(await loadActiveTrip(), null);
});

test('malformed JSON returns null without throwing', async () => {
  const s = memStorage();
  _setStorageForTesting(s);
  s.store.set('roadrage.active_trip.v1', '{oops');
  assert.equal(await loadActiveTrip(), null);
});

test('structurally invalid snapshots are rejected and cleared', async () => {
  const cases: Array<Partial<ActiveTripSnapshot> | Record<string, unknown>> = [
    { ...snap(), route: undefined },
    { ...snap(), route: { steps: [] } }, // coords missing
    { ...snap(), destination: { shortName: 'x' } }, // lat/lon missing
    { ...snap(), stops: 'nope' },
    { ...snap(), nextStepIdx: 'one' },
    { ...snap(), savedAt: 12345 },
  ];
  for (const c of cases) {
    const s = memStorage();
    _setStorageForTesting(s);
    s.store.set('roadrage.active_trip.v1', JSON.stringify(c));
    assert.equal(await loadActiveTrip(), null, `should reject: ${JSON.stringify(c).slice(0, 60)}`);
    assert.equal(s.store.size, 0, 'invalid snapshot must be cleared');
  }
});

test('empty storage loads as null', async () => {
  _setStorageForTesting(memStorage());
  assert.equal(await loadActiveTrip(), null);
});

test('storage write failure never throws out of saveActiveTrip', async () => {
  _setStorageForTesting({
    getItem: async () => null,
    setItem: async () => {
      throw new Error('disk full');
    },
    removeItem: async () => {},
  });
  await assert.doesNotReject(() => saveActiveTrip(snap()));
});

test('snapshot with savedAt key entirely absent is rejected', async () => {
  const s = memStorage();
  _setStorageForTesting(s);
  // Build a snapshot then delete the key so typeof savedAt === 'undefined'
  const { savedAt: _omitted, ...noSavedAt } = snap();
  s.store.set('roadrage.active_trip.v1', JSON.stringify(noSavedAt));
  assert.equal(await loadActiveTrip(), null, 'absent savedAt must be rejected');
  assert.equal(s.store.size, 0, 'absent savedAt snapshot must be cleared');
});
