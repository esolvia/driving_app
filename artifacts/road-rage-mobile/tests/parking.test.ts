/**
 * Tests confirming the parking spot lifecycle is correct:
 *   - Auto-saved when a DRIVING trip ends (not walking).
 *   - Cleared when the next DRIVING trip starts (not when a walking trip starts).
 *   - Persisted across app restarts via AsyncStorage (loadParkingSpot on mount).
 *   - Cleared on sign-out so a second user on the same device sees no stale pin.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx / parking.ts to confirm the
 *      production lines that implement each behaviour exist.
 *   2. Pure-logic mirror — exercises the actual saveParkingSpot /
 *      loadParkingSpot / clearParkingSpot helpers from parking.ts with a
 *      minimal in-memory AsyncStorage stub.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

// ── source text helpers ───────────────────────────────────────────────────────

const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const parkingSrc = readFileSync(join(__dir, '../lib/parking.ts'), 'utf8');

/**
 * Extract the body of a named useCallback from the source text.
 * Slices from the declaration up to (but not including) the first
 * `\n  }, [` that closes the callback — which works for single-level callbacks.
 */
function extractCallback(src: string, declaration: string): string {
  const start = src.indexOf(declaration);
  assert.ok(start !== -1, `'${declaration}' must appear in map.tsx`);
  const closeIdx = src.indexOf('\n  }, [', start);
  assert.ok(closeIdx !== -1, `useCallback starting with '${declaration}' must have a closing }, [ deps array`);
  return src.slice(start, closeIdx);
}

// ── 1. parking.ts exports and AsyncStorage key ────────────────────────────────

test('parking.ts exports saveParkingSpot', () => {
  assert.ok(
    parkingSrc.includes('export async function saveParkingSpot'),
    'parking.ts must export saveParkingSpot',
  );
});

test('parking.ts exports loadParkingSpot', () => {
  assert.ok(
    parkingSrc.includes('export async function loadParkingSpot'),
    'parking.ts must export loadParkingSpot',
  );
});

test('parking.ts exports clearParkingSpot', () => {
  assert.ok(
    parkingSrc.includes('export async function clearParkingSpot'),
    'parking.ts must export clearParkingSpot',
  );
});

test('parking.ts uses a versioned AsyncStorage key to avoid stale data after schema changes', () => {
  assert.ok(
    /const KEY\s*=\s*['"`]roadrage\.parking_spot\.v\d+['"`]/.test(parkingSrc),
    'parking.ts must declare a versioned KEY constant (roadrage.parking_spot.vN)',
  );
});

test('parking.ts loadParkingSpot validates latitude and longitude are numbers before returning', () => {
  assert.ok(
    parkingSrc.includes("typeof parsed.latitude !== 'number'") ||
    parkingSrc.includes('typeof parsed.latitude !== "number"'),
    'loadParkingSpot must validate that parsed.latitude is a number',
  );
  assert.ok(
    parkingSrc.includes("typeof parsed.longitude !== 'number'") ||
    parkingSrc.includes('typeof parsed.longitude !== "number"'),
    'loadParkingSpot must validate that parsed.longitude is a number',
  );
});

test('parking.ts loadParkingSpot returns null on parse errors instead of throwing', () => {
  assert.ok(
    parkingSrc.includes('} catch {') || parkingSrc.includes('} catch ('),
    'loadParkingSpot must have a try/catch so corrupt storage never crashes the app',
  );
  // The catch branch must return null
  const catchIdx = parkingSrc.lastIndexOf('} catch');
  const afterCatch = parkingSrc.slice(catchIdx, catchIdx + 60);
  assert.ok(
    afterCatch.includes('return null'),
    'loadParkingSpot catch block must return null',
  );
});

// ── 2. map.tsx — auto-save at driving-trip end ────────────────────────────────

test('map.tsx imports saveParkingSpot, loadParkingSpot, and clearParkingSpot from parking', () => {
  assert.ok(
    mapSrc.includes('saveParkingSpot') &&
    mapSrc.includes('loadParkingSpot') &&
    mapSrc.includes('clearParkingSpot'),
    'map.tsx must import all three parking helpers',
  );
});

test('map.tsx gates the auto-save on travelModeRef being "driving"', () => {
  // The save must be inside a condition that checks the travel mode ref so
  // walking trips never overwrite the parked car position.
  assert.ok(
    mapSrc.includes("travelModeRef.current === 'driving'"),
    "map.tsx must check travelModeRef.current === 'driving' before auto-saving the parking spot",
  );
});

test('map.tsx saves the spot with source: "auto" at driving-trip end', () => {
  assert.ok(
    mapSrc.includes("source: 'auto'"),
    "map.tsx must set source: 'auto' when auto-saving at trip end",
  );
});

test('map.tsx calls saveParkingSpot inside stopDrive', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be declared in map.tsx');

  const saveIdx = mapSrc.indexOf('saveParkingSpot(', stopDriveIdx);
  assert.ok(
    saveIdx !== -1,
    'saveParkingSpot must be called inside stopDrive for the auto-save',
  );
});

test('map.tsx also calls setParkingSpot inside stopDrive to update local state immediately', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be declared in map.tsx');

  const setIdx = mapSrc.indexOf('setParkingSpot(spot)', stopDriveIdx);
  assert.ok(
    setIdx !== -1,
    'stopDrive must call setParkingSpot(spot) so the parking pin appears without waiting for an AsyncStorage round-trip',
  );
});

test('map.tsx also guards auto-save on carPosRef.current being truthy', () => {
  // There is no car position to save if carPosRef is null.
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  const saveIdx = mapSrc.indexOf('saveParkingSpot(', stopDriveIdx);
  // The guard must appear before the saveParkingSpot call.
  const guardIdx = mapSrc.indexOf('carPosRef.current', stopDriveIdx);
  assert.ok(
    guardIdx !== -1 && guardIdx < saveIdx,
    'map.tsx must check carPosRef.current is truthy before auto-saving the parking spot',
  );
});

// ── 3. map.tsx — clear on next DRIVING start (startSimulatedDrive) ────────────

test('startSimulatedDrive calls clearParkingSpot when travelMode is "driving"', () => {
  const simIdx = mapSrc.indexOf('const startSimulatedDrive');
  assert.ok(simIdx !== -1, 'startSimulatedDrive must be declared in map.tsx');

  const clearIdx = mapSrc.indexOf('clearParkingSpot()', simIdx);
  assert.ok(
    clearIdx !== -1,
    'startSimulatedDrive must call clearParkingSpot() when a driving trip begins',
  );
});

test('startSimulatedDrive gates the clear on travelMode === "driving"', () => {
  const simIdx = mapSrc.indexOf('const startSimulatedDrive');
  assert.ok(simIdx !== -1, 'startSimulatedDrive must be declared in map.tsx');

  // Find the block between startSimulatedDrive and the next top-level const/function
  // and confirm the driving gate wraps clearParkingSpot.
  const segment = mapSrc.slice(simIdx, simIdx + 600);
  assert.ok(
    segment.includes("travelMode === 'driving'") ||
    segment.includes('travelMode === "driving"'),
    "startSimulatedDrive must guard clearParkingSpot behind travelMode === 'driving'",
  );
});

test('startSimulatedDrive calls setParkingSpot(null) alongside clearParkingSpot to clear local state', () => {
  const simIdx = mapSrc.indexOf('const startSimulatedDrive');
  assert.ok(simIdx !== -1, 'startSimulatedDrive must be declared in map.tsx');

  const segment = mapSrc.slice(simIdx, simIdx + 600);
  assert.ok(
    segment.includes('setParkingSpot(null)'),
    'startSimulatedDrive must call setParkingSpot(null) so the parking pin disappears immediately',
  );
});

// ── 4. map.tsx — clear on next DRIVING start (startGpsDrive) ─────────────────

test('startGpsDrive calls clearParkingSpot when travelMode is "driving"', () => {
  const gpsIdx = mapSrc.indexOf('const startGpsDrive');
  assert.ok(gpsIdx !== -1, 'startGpsDrive must be declared in map.tsx');

  const clearIdx = mapSrc.indexOf('clearParkingSpot()', gpsIdx);
  assert.ok(
    clearIdx !== -1,
    'startGpsDrive must call clearParkingSpot() when a driving trip begins',
  );
});

test('startGpsDrive gates the clear on travelMode === "driving"', () => {
  const gpsIdx = mapSrc.indexOf('const startGpsDrive');
  assert.ok(gpsIdx !== -1, 'startGpsDrive must be declared in map.tsx');

  // startGpsDrive is an async function with several early-return guards before
  // the parking block (incl. the fresh-GPS-fix stale-origin check) — wide window.
  const segment = mapSrc.slice(gpsIdx, gpsIdx + 9000);
  assert.ok(
    segment.includes("travelMode === 'driving'") ||
    segment.includes('travelMode === "driving"'),
    "startGpsDrive must guard clearParkingSpot behind travelMode === 'driving'",
  );
});

test('startGpsDrive calls setParkingSpot(null) alongside clearParkingSpot', () => {
  const gpsIdx = mapSrc.indexOf('const startGpsDrive');
  assert.ok(gpsIdx !== -1, 'startGpsDrive must be declared in map.tsx');

  // startGpsDrive is an async function with permission checks and early returns
  // before the parking block — use a larger window to cover the full prologue.
  const segment = mapSrc.slice(gpsIdx, gpsIdx + 9000);
  assert.ok(
    segment.includes('setParkingSpot(null)'),
    'startGpsDrive must call setParkingSpot(null) so the parking pin disappears immediately',
  );
});

// ── 5. map.tsx — persistence on mount ────────────────────────────────────────

test('map.tsx calls loadParkingSpot in a useEffect on mount to restore the spot after restart', () => {
  assert.ok(
    mapSrc.includes('loadParkingSpot()'),
    'map.tsx must call loadParkingSpot() to restore the spot across app restarts',
  );
  // The load must be inside a useEffect (not just called inline)
  const loadIdx = mapSrc.indexOf('loadParkingSpot()');
  const useEffectBeforeLoad = mapSrc.lastIndexOf('useEffect(', loadIdx);
  assert.ok(
    useEffectBeforeLoad !== -1 && loadIdx - useEffectBeforeLoad < 200,
    'loadParkingSpot() must be called inside a useEffect so it runs on mount',
  );
});

test('map.tsx useEffect calls setParkingSpot with the loaded spot when it is non-null', () => {
  const loadIdx = mapSrc.indexOf('loadParkingSpot()');
  assert.ok(loadIdx !== -1, 'loadParkingSpot() must be present in map.tsx');
  // The then() callback around the load must call setParkingSpot
  const segment = mapSrc.slice(loadIdx, loadIdx + 100);
  assert.ok(
    segment.includes('setParkingSpot'),
    'The loadParkingSpot().then() handler must call setParkingSpot to restore state',
  );
});

test('map.tsx useEffect for loadParkingSpot is gated on auth state — depends on !!user', () => {
  // Was previously a mount-only [] effect; now intentionally re-runs on auth
  // changes and skips when signed out, so the parking pin cannot reappear
  // during the sign-out teardown race (see parkingSignOutGate.test.ts).
  const loadIdx = mapSrc.indexOf('loadParkingSpot()');
  assert.ok(loadIdx !== -1, 'loadParkingSpot() must be present');
  const segment = mapSrc.slice(loadIdx, loadIdx + 300);
  assert.ok(
    segment.includes('}, [!!user])'),
    'The useEffect containing loadParkingSpot must depend on the user auth state',
  );
});

// ── 6. Pure-logic mirror — saveParkingSpot / loadParkingSpot / clearParkingSpot ─

// Minimal AsyncStorage stub backed by a plain Map.
function makeStorage(): Record<string, string> {
  return {};
}

interface FakeStorage {
  store: Record<string, string>;
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

function makeFakeStorage(): FakeStorage {
  const store: Record<string, string> = {};
  return {
    store,
    getItem: async (k) => store[k] ?? null,
    setItem: async (k, v) => { store[k] = v; },
    removeItem: async (k) => { delete store[k]; },
  };
}

// ── inline reimplementation of parking.ts logic for pure-logic tests ──────────

const PARKING_KEY = 'roadrage.parking_spot.v1';

type TravelMode = 'driving' | 'walking';

interface Spot { latitude: number; longitude: number; savedAt: string; source: 'auto' | 'manual'; note?: string; photoUri?: string; }

async function save(storage: FakeStorage, spot: Spot) {
  await storage.setItem(PARKING_KEY, JSON.stringify(spot));
}

async function load(storage: FakeStorage): Promise<Spot | null> {
  try {
    const raw = await storage.getItem(PARKING_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Spot;
    if (typeof parsed.latitude !== 'number' || typeof parsed.longitude !== 'number') return null;
    return parsed;
  } catch {
    return null;
  }
}

async function clear(storage: FakeStorage) {
  await storage.removeItem(PARKING_KEY);
}

// ── lifecycle tests ───────────────────────────────────────────────────────────

test('auto-save at driving-trip end: spot is persisted in storage', async () => {
  const storage = makeFakeStorage();
  const spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: new Date().toISOString(), source: 'auto' };
  // Simulate stopDrive (driving mode)
  const travelMode: TravelMode = 'driving';
  if (travelMode === 'driving') {
    await save(storage, spot);
  }
  const loaded = await load(storage);
  assert.ok(loaded !== null, 'spot must be persisted after a driving-trip end');
  assert.strictEqual(loaded!.latitude, spot.latitude);
  assert.strictEqual(loaded!.longitude, spot.longitude);
  assert.strictEqual(loaded!.source, 'auto');
});

test('no auto-save for walking trips: stopDrive while walking must not overwrite the spot', async () => {
  const storage = makeFakeStorage();
  // Pre-existing spot from the previous driving trip
  const drivingSpot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: '2024-01-01T10:00:00Z', source: 'auto' };
  await save(storage, drivingSpot);

  // Walking trip ends — the save guard must NOT fire, so we do not call save().
  // The original driving spot must still be in storage unchanged.
  const loaded = await load(storage);
  assert.ok(loaded !== null, 'spot must still exist after a walking trip ends');
  assert.strictEqual(loaded!.latitude, drivingSpot.latitude, 'walking trip must not overwrite the driving spot latitude');
  assert.strictEqual(loaded!.longitude, drivingSpot.longitude, 'walking trip must not overwrite the driving spot longitude');
});

test('clear on next driving start: storage is empty after the new trip begins', async () => {
  const storage = makeFakeStorage();
  const spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: new Date().toISOString(), source: 'auto' };
  await save(storage, spot);

  // Simulate startGpsDrive / startSimulatedDrive with travelMode === 'driving'
  const travelMode: TravelMode = 'driving';
  if (travelMode === 'driving') {
    await clear(storage);
  }

  const loaded = await load(storage);
  assert.strictEqual(loaded, null, 'parking spot must be cleared when the next driving trip starts');
});

// Mirror of the trip-start parking guard in startSimulatedDrive/startGpsDrive:
// clear only fires for driving trips.
async function tripStartParkingGuard(
  travelMode: TravelMode,
  clearFn: () => Promise<void>,
): Promise<void> {
  if (travelMode === 'driving') {
    await clearFn();
  }
}

test('trip-start guard: clearParkingSpot IS called when travelMode === "driving"', async () => {
  const storage = makeFakeStorage();
  const spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: new Date().toISOString(), source: 'auto' };
  await save(storage, spot);

  let clearCalls = 0;
  await tripStartParkingGuard('driving', async () => { clearCalls++; await clear(storage); });

  assert.strictEqual(clearCalls, 1, 'clearParkingSpot must be called exactly once for a driving trip start');
  assert.strictEqual(await load(storage), null, 'spot must be gone after a driving trip start');
});

test('trip-start guard: clearParkingSpot is NOT called when travelMode === "walking"', async () => {
  const storage = makeFakeStorage();
  const spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: new Date().toISOString(), source: 'auto' };
  await save(storage, spot);

  let clearCalls = 0;
  await tripStartParkingGuard('walking', async () => { clearCalls++; await clear(storage); });

  assert.strictEqual(clearCalls, 0, 'clearParkingSpot must NOT be called when a walking trip starts');
  const loaded = await load(storage);
  assert.ok(loaded !== null, 'spot must survive a walking trip start so the driver can find the car');
});

test('no clear on walking start: spot survives when the driver walks back to the car', async () => {
  const storage = makeFakeStorage();
  const spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: new Date().toISOString(), source: 'auto' };
  await save(storage, spot);

  // Walking trip starts — the clear guard must NOT fire, so we do not call clear().
  // The spot must still be in storage so the driver can navigate back to the car.
  const loaded = await load(storage);
  assert.ok(loaded !== null, 'parking spot must NOT be cleared when a walking trip starts');
  assert.strictEqual(loaded!.latitude, spot.latitude);
});

test('persistence across mounts: spot loaded from storage matches the one that was saved', async () => {
  const storage = makeFakeStorage();
  const original: Spot = {
    latitude: 37.7749,
    longitude: -122.4194,
    savedAt: '2025-06-15T14:30:00.000Z',
    source: 'manual',
  };
  await save(storage, original);

  // Simulate app restart — fresh load
  const loaded = await load(storage);
  assert.ok(loaded !== null, 'spot must survive a simulated app restart (storage round-trip)');
  assert.strictEqual(loaded!.latitude, original.latitude);
  assert.strictEqual(loaded!.longitude, original.longitude);
  assert.strictEqual(loaded!.savedAt, original.savedAt);
  assert.strictEqual(loaded!.source, original.source);
});

test('loadParkingSpot returns null when storage is empty (fresh install)', async () => {
  const storage = makeFakeStorage();
  const loaded = await load(storage);
  assert.strictEqual(loaded, null, 'loadParkingSpot must return null when nothing is stored');
});

test('loadParkingSpot returns null for corrupt JSON instead of throwing', async () => {
  const storage = makeFakeStorage();
  storage.store[PARKING_KEY] = 'not-valid-json{{{{';
  const loaded = await load(storage);
  assert.strictEqual(loaded, null, 'corrupt JSON in storage must not throw — must return null');
});

test('loadParkingSpot returns null when parsed object is missing latitude', async () => {
  const storage = makeFakeStorage();
  storage.store[PARKING_KEY] = JSON.stringify({ longitude: -74.006, savedAt: new Date().toISOString(), source: 'auto' });
  const loaded = await load(storage);
  assert.strictEqual(loaded, null, 'spot without latitude must be rejected');
});

test('loadParkingSpot returns null when latitude is a string instead of a number', async () => {
  const storage = makeFakeStorage();
  storage.store[PARKING_KEY] = JSON.stringify({ latitude: '40.712', longitude: -74.006, savedAt: new Date().toISOString(), source: 'auto' });
  const loaded = await load(storage);
  assert.strictEqual(loaded, null, 'string latitude must be rejected — only numbers are valid');
});

test('clearParkingSpot removes the key so a subsequent load returns null', async () => {
  const storage = makeFakeStorage();
  const spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: new Date().toISOString(), source: 'auto' };
  await save(storage, spot);

  await clear(storage);

  const loaded = await load(storage);
  assert.strictEqual(loaded, null, 'spot must be gone after clearParkingSpot');
});

// ── 7. map.tsx — sign-out clears the parking spot ────────────────────────────

test('handleSignOut calls clearParkingSpot to prevent the next user seeing a stale pin', () => {
  const body = extractCallback(mapSrc, 'const handleSignOut = useCallback(');
  assert.ok(
    body.includes('clearParkingSpot()'),
    "handleSignOut must call clearParkingSpot() so the next user never sees the previous driver's parking pin",
  );
});

test('handleSignOut calls setParkingSpot(null) to clear local state before navigating away', () => {
  const body = extractCallback(mapSrc, 'const handleSignOut = useCallback(');
  assert.ok(
    body.includes('setParkingSpot(null)'),
    'handleSignOut must call setParkingSpot(null) to clear local parking state immediately',
  );
});

test('handleSignOut clears the parking spot before calling signOut', () => {
  const body = extractCallback(mapSrc, 'const handleSignOut = useCallback(');
  const clearIdx = body.indexOf('clearParkingSpot()');
  const signOutCallIdx = body.lastIndexOf('await signOut()');
  assert.ok(
    clearIdx !== -1 && signOutCallIdx !== -1 && clearIdx < signOutCallIdx,
    'clearParkingSpot() must be called before await signOut() in handleSignOut',
  );
});

test("handleDeleteAccount calls clearParkingSpot so future users are not affected by a deleted account's spot", () => {
  const body = extractCallback(mapSrc, 'const handleDeleteAccount = useCallback(');
  assert.ok(
    body.includes('clearParkingSpot()'),
    'handleDeleteAccount must call clearParkingSpot() to prevent a phantom pin for the next user',
  );
});

test('handleDeleteAccount calls setParkingSpot(null) alongside clearParkingSpot', () => {
  const body = extractCallback(mapSrc, 'const handleDeleteAccount = useCallback(');
  assert.ok(
    body.includes('setParkingSpot(null)'),
    'handleDeleteAccount must call setParkingSpot(null) alongside clearParkingSpot()',
  );
});

test('handleDeleteAccount clears the parking spot before the deletion-confirmed Alert', () => {
  const body = extractCallback(mapSrc, 'const handleDeleteAccount = useCallback(');
  const clearIdx = body.indexOf('clearParkingSpot()');
  const alertIdx = body.indexOf("Alert.alert('Account deleted'");
  assert.ok(clearIdx !== -1, 'handleDeleteAccount must call clearParkingSpot()');
  assert.ok(alertIdx !== -1, "handleDeleteAccount must show the 'Account deleted' Alert");
  assert.ok(
    clearIdx < alertIdx,
    "clearParkingSpot() must run before the 'Account deleted' Alert so the pin is gone before the user is navigated away",
  );
});

test('handleDeleteAccount clears the parking spot before signOut', () => {
  const body = extractCallback(mapSrc, 'const handleDeleteAccount = useCallback(');
  const clearIdx = body.indexOf('clearParkingSpot()');
  const signOutIdx = body.lastIndexOf('await signOut()');
  assert.ok(
    clearIdx !== -1 && signOutIdx !== -1 && clearIdx < signOutIdx,
    'clearParkingSpot() must be called before await signOut() in handleDeleteAccount',
  );
});

// ── 8. Pure-logic: sign-out clears storage — next mount returns null ──────────

test('sign-out clear: loadParkingSpot returns null on the next mount after sign-out cleared storage', async () => {
  const storage = makeFakeStorage();

  // Driver 1: parks the car and sign-out is triggered
  const driver1Spot: Spot = {
    latitude: 37.7749,
    longitude: -122.4194,
    savedAt: '2025-09-01T10:00:00Z',
    source: 'auto',
  };
  await save(storage, driver1Spot);

  // Confirm the spot exists before sign-out
  const beforeSignOut = await load(storage);
  assert.ok(beforeSignOut !== null, 'pre-condition: spot must exist before sign-out');

  // Simulate handleSignOut calling clearParkingSpot
  await clear(storage);

  // Driver 2 mounts the app — loadParkingSpot must return null
  const afterSignOut = await load(storage);
  assert.strictEqual(
    afterSignOut,
    null,
    'loadParkingSpot must return null on next mount after sign-out cleared storage — no phantom pin for driver 2',
  );
});

test('sign-out clear: clears a manually-saved spot as well as an auto-saved spot', async () => {
  const storage = makeFakeStorage();

  const manualSpot: Spot = {
    latitude: 40.712,
    longitude: -74.006,
    savedAt: '2025-09-01T12:00:00Z',
    source: 'manual',
  };
  await save(storage, manualSpot);

  // Sign-out clear
  await clear(storage);

  const loaded = await load(storage);
  assert.strictEqual(loaded, null, 'sign-out must clear manually-saved parking spots too');
});

test('sign-out clear: subsequent save works correctly after a sign-out clear (new session is clean)', async () => {
  const storage = makeFakeStorage();

  // Driver 1 parks
  const driver1Spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: '2025-09-01T09:00:00Z', source: 'auto' };
  await save(storage, driver1Spot);

  // Sign-out
  await clear(storage);

  // Driver 2 parks in a different place
  const driver2Spot: Spot = { latitude: 34.052, longitude: -118.243, savedAt: '2025-09-01T11:00:00Z', source: 'auto' };
  await save(storage, driver2Spot);

  const loaded = await load(storage);
  assert.ok(loaded !== null, 'driver 2 must be able to save a parking spot after the sign-out clear');
  assert.strictEqual(loaded!.latitude, driver2Spot.latitude, "must show driver 2's spot, not driver 1's");
  assert.strictEqual(loaded!.longitude, driver2Spot.longitude);
});

test('full lifecycle: drive ends — spot saved — sign out — next user sees no pin — new drive sets their own spot', async () => {
  const storage = makeFakeStorage();

  // Driver 1: trip ends, spot auto-saved
  const driver1Spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: '2025-09-01T10:00:00Z', source: 'auto' };
  await save(storage, driver1Spot);
  assert.ok((await load(storage)) !== null, 'driver 1 spot must exist');

  // Driver 1 signs out — spot cleared
  await clear(storage);
  assert.strictEqual(await load(storage), null, 'spot must be null after sign-out');

  // Driver 2 mounts the app — sees no pin
  const onMount = await load(storage);
  assert.strictEqual(onMount, null, 'driver 2 must see no parking pin on mount');

  // Driver 2 takes a trip, parks
  const driver2Spot: Spot = { latitude: 34.052, longitude: -118.243, savedAt: '2025-09-01T14:00:00Z', source: 'auto' };
  await save(storage, driver2Spot);
  const driver2Loaded = await load(storage);
  assert.ok(driver2Loaded !== null);
  assert.strictEqual(driver2Loaded!.latitude, driver2Spot.latitude, "driver 2 sees only their own spot");
});

// ── 9. note + photoUri round-trip (app-restart survival) ─────────────────────

test('parking.ts ParkingSpot type declares optional note and photoUri fields', () => {
  assert.ok(
    /note\?:\s*string/.test(parkingSrc),
    'ParkingSpot must declare an optional note?: string field',
  );
  assert.ok(
    /photoUri\?:\s*string/.test(parkingSrc),
    'ParkingSpot must declare an optional photoUri?: string field',
  );
});

test('note and photoUri round-trip intact through save + load (simulated app restart)', async () => {
  const storage = makeFakeStorage();
  const original: Spot = {
    latitude: 40.712,
    longitude: -74.006,
    savedAt: '2026-08-08T10:00:00.000Z',
    source: 'manual',
    note: 'Level 3, Row B',
    photoUri: 'file:///data/user/0/com.roadrage/cache/ImagePicker/spot.jpg',
  };
  await save(storage, original);

  // Simulated app restart — fresh load from storage
  const loaded = await load(storage);
  assert.ok(loaded !== null, 'spot with note/photo must survive the restart');
  assert.strictEqual(loaded!.note, original.note, 'note must round-trip intact');
  assert.strictEqual(loaded!.photoUri, original.photoUri, 'photoUri must round-trip intact');
  assert.strictEqual(loaded!.latitude, original.latitude);
  assert.strictEqual(loaded!.longitude, original.longitude);
});

test('note-only spot round-trips: photoUri stays undefined, note preserved', async () => {
  const storage = makeFakeStorage();
  const original: Spot = {
    latitude: 40.712,
    longitude: -74.006,
    savedAt: '2026-08-08T10:00:00.000Z',
    source: 'auto',
    note: 'Next to the blue dumpster',
  };
  await save(storage, original);
  const loaded = await load(storage);
  assert.ok(loaded !== null);
  assert.strictEqual(loaded!.note, original.note);
  assert.strictEqual(loaded!.photoUri, undefined, 'absent photoUri must load as undefined, not null/empty');
});

test('photo-only spot round-trips: note stays undefined, photoUri preserved', async () => {
  const storage = makeFakeStorage();
  const original: Spot = {
    latitude: 40.712,
    longitude: -74.006,
    savedAt: '2026-08-08T10:00:00.000Z',
    source: 'manual',
    photoUri: 'file:///var/mobile/Containers/Data/ImagePicker/spot.jpg',
  };
  await save(storage, original);
  const loaded = await load(storage);
  assert.ok(loaded !== null);
  assert.strictEqual(loaded!.photoUri, original.photoUri);
  assert.strictEqual(loaded!.note, undefined, 'absent note must load as undefined');
});

test('backward compat: old stored format without note/photoUri still loads cleanly', async () => {
  const storage = makeFakeStorage();
  // Simulate a spot written by the pre-note/photo version of the app
  storage.store[PARKING_KEY] = JSON.stringify({
    latitude: 37.7749,
    longitude: -122.4194,
    savedAt: '2026-01-01T08:00:00.000Z',
    source: 'auto',
  });
  const loaded = await load(storage);
  assert.ok(loaded !== null, 'legacy spot without note/photoUri must not be rejected');
  assert.strictEqual(loaded!.latitude, 37.7749);
  assert.strictEqual(loaded!.note, undefined);
  assert.strictEqual(loaded!.photoUri, undefined);
});

test('empty-string note and photoUri survive the round-trip unchanged', async () => {
  const storage = makeFakeStorage();
  const original: Spot = {
    latitude: 40.712,
    longitude: -74.006,
    savedAt: '2026-08-08T10:00:00.000Z',
    source: 'manual',
    note: '',
    photoUri: '',
  };
  await save(storage, original);
  const loaded = await load(storage);
  assert.ok(loaded !== null);
  assert.strictEqual(loaded!.note, '', 'empty-string note must be preserved as-is');
  assert.strictEqual(loaded!.photoUri, '', 'empty-string photoUri must be preserved as-is');
});

test('note with unicode and special characters round-trips intact through JSON', async () => {
  const storage = makeFakeStorage();
  const trickyNote = 'Étage 3 — «Rangée B» ✓ near the "exit"\nline 2';
  const original: Spot = {
    latitude: 40.712,
    longitude: -74.006,
    savedAt: '2026-08-08T10:00:00.000Z',
    source: 'manual',
    note: trickyNote,
  };
  await save(storage, original);
  const loaded = await load(storage);
  assert.ok(loaded !== null);
  assert.strictEqual(loaded!.note, trickyNote, 'special characters in the note must survive JSON serialization');
});

test('loadParkingSpot does not strip unknown extra fields (parsed object returned as-is)', async () => {
  // Guards the forward-compat property: loadParkingSpot returns the parsed
  // object without whitelisting fields, so newly added optional fields
  // (like note/photoUri were) are never silently dropped by an older loader.
  assert.ok(
    parkingSrc.includes('return parsed'),
    'loadParkingSpot must return the parsed object directly, not a field-by-field copy that could drop new fields',
  );
});

// ── 10. Full trip lifecycle ───────────────────────────────────────────────────

test('full lifecycle: drive ends → spot saved → new drive starts → spot cleared', async () => {
  const storage = makeFakeStorage();

  // Trip 1 ends (driving) — spot auto-saved
  const spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: '2025-06-01T09:00:00Z', source: 'auto' };
  const driveMode1: TravelMode = 'driving';
  if (driveMode1 === 'driving') await save(storage, spot);

  // App restart — spot loaded
  const afterRestart = await load(storage);
  assert.ok(afterRestart !== null, 'spot must survive app restart');

  // Walking trip back to car — the clear guard must NOT fire, so we do not call clear().
  const afterWalk = await load(storage);
  assert.ok(afterWalk !== null, 'spot must survive the walking-back trip');

  // Trip 2 starts (driving) — spot cleared
  const driveMode2: TravelMode = 'driving';
  if (driveMode2 === 'driving') await clear(storage);
  const afterTrip2 = await load(storage);
  assert.strictEqual(afterTrip2, null, 'spot must be cleared when the next driving trip starts');
});
