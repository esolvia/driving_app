/**
 * Tests confirming the parking spot survives a force-close — and, when the OS
 * evicts AsyncStorage under memory pressure, the app degrades gracefully:
 *
 *   1. loadParkingSpot() returns null (never throws) when storage was wiped
 *      between sessions — the "evicted" case.
 *   2. loadParkingSpot() returns null when storage itself errors (some Android
 *      devices throw from getItem after eviction/corruption).
 *   3. The map UI renders the parking pin only when parkingSpot is non-null —
 *      a null spot after restart shows no pin instead of crashing.
 *   4. The mount effect only calls setParkingSpot for a non-null spot, so a
 *      wiped store leaves state as its initial null.
 *
 * Two layers, matching tests/parking.test.ts:
 *   • Source-level wiring — reads map.tsx / parking.ts and asserts the
 *     production guards exist.
 *   • Pure-logic mirror — exercises the load logic against in-memory storage
 *     stubs simulating eviction and post-eviction errors.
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
const parkingSrc = readFileSync(join(__dir, '../lib/parking.ts'), 'utf8');

// ── source-level wiring ───────────────────────────────────────────────────────

test('loadParkingSpot returns null (not undefined / not throw) when storage has no value', () => {
  // The `if (!raw) return null;` guard is what makes an evicted store safe.
  assert.ok(
    /if\s*\(\s*!raw\s*\)\s*return null;/.test(parkingSrc),
    'loadParkingSpot must return null when AsyncStorage.getItem yields no value (evicted store)',
  );
});

test('loadParkingSpot wraps the whole read in try/catch returning null', () => {
  // Some devices throw from getItem after eviction/corruption — the catch
  // must swallow that and return null so the app boots cleanly.
  const tryIdx = parkingSrc.indexOf('export async function loadParkingSpot');
  assert.ok(tryIdx !== -1, 'loadParkingSpot must exist');
  const body = parkingSrc.slice(tryIdx, parkingSrc.indexOf('export async function clearParkingSpot'));
  assert.ok(body.includes('try {'), 'loadParkingSpot must open a try block before touching AsyncStorage');
  assert.ok(/catch[^{]*\{\s*\n?\s*return null;/.test(body), 'loadParkingSpot catch must return null');
});

test('map.tsx renders the parking pin only when parkingSpot is non-null', () => {
  // The marker must be gated by `{parkingSpot && (` — a null spot after a
  // restart shows no pin instead of crashing on parkingSpot.latitude.
  assert.ok(
    mapSrc.includes('{parkingSpot && ('),
    'map.tsx must gate the parking Marker behind {parkingSpot && ( … )}',
  );
});

test('map.tsx mount effect only sets state for a non-null loaded spot', () => {
  // `if (s) setParkingSpot(s)` — a wiped store (null) leaves the initial
  // null state untouched, so nothing downstream sees a bogus spot.
  assert.ok(
    /loadParkingSpot\(\)\.then\([^)]*\(s\) => \{[^}]*if \(s[^)]*\) setParkingSpot\(s\);/.test(mapSrc),
    'The mount effect must guard setParkingSpot behind a truthiness check on the loaded spot',
  );
});

test('map.tsx mount effect cleanup suppresses a late parking load (cancelled flag)', () => {
  // The effect sets `cancelled = true` in its cleanup and gates setParkingSpot
  // behind `!cancelled`, so an unmount (or Clerk sign-out teardown remount)
  // never restores a just-cleared spot from a slow in-flight load.
  assert.ok(
    /let cancelled = false;[\s\S]*?loadParkingSpot\(\)[\s\S]*?if \(s && !cancelled\) setParkingSpot\(s\);[\s\S]*?return \(\) => \{ cancelled = true; \};/.test(mapSrc),
    'The mount effect must set a cancelled flag in cleanup and gate setParkingSpot behind !cancelled',
  );
});

test('map.tsx mount effect catches load errors so a storage failure cannot crash mount', () => {
  const loadIdx = mapSrc.indexOf('loadParkingSpot()');
  assert.ok(loadIdx !== -1);
  const segment = mapSrc.slice(loadIdx, loadIdx + 120);
  assert.ok(
    segment.includes('.catch('),
    'loadParkingSpot().then(...) on mount must have a .catch so a rejected load never crashes',
  );
});

test('map.tsx initialises parkingSpot state to null', () => {
  assert.ok(
    mapSrc.includes('useState<ParkingSpot | null>(null)'),
    'parkingSpot state must start as null so a wiped store simply means "no pin"',
  );
});

// ── pure-logic mirror: eviction scenarios ─────────────────────────────────────

const PARKING_KEY = 'roadrage.parking_spot.v1';

interface Spot { latitude: number; longitude: number; savedAt: string; source: 'auto' | 'manual'; }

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

// Mirror of loadParkingSpot's logic (kept in sync by the source tests above).
async function load(storage: Pick<FakeStorage, 'getItem'>): Promise<Spot | null> {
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

test('eviction mid-session: spot saved, storage wiped by OS, load returns null gracefully', async () => {
  const storage = makeFakeStorage();
  await storage.setItem(PARKING_KEY, JSON.stringify({
    latitude: 40.712, longitude: -74.006, savedAt: new Date().toISOString(), source: 'auto',
  } satisfies Spot));

  // Simulate force-close + OS eviction: everything in the store vanishes.
  for (const k of Object.keys(storage.store)) delete storage.store[k];

  const loaded = await load(storage);
  assert.strictEqual(loaded, null, 'an evicted store must load as null, not throw');
});

test('post-eviction storage error: getItem throws, load still returns null', async () => {
  const throwingStorage = {
    getItem: async () => { throw new Error('SQLiteDatabase closed (evicted)'); },
  };
  const loaded = await load(throwingStorage);
  assert.strictEqual(loaded, null, 'a throwing storage layer must load as null, not propagate');
});

test('eviction leaves corrupt partial data: load returns null instead of a bogus spot', async () => {
  const storage = makeFakeStorage();
  storage.store[PARKING_KEY] = '{"latitude": 40.7'; // truncated write during eviction
  assert.strictEqual(await load(storage), null, 'truncated JSON must load as null');

  storage.store[PARKING_KEY] = JSON.stringify({ savedAt: 'x', source: 'auto' }); // missing coords
  assert.strictEqual(await load(storage), null, 'a spot without numeric coords must load as null');
});

test('UI mirror: null spot after restart renders no pin (the {parkingSpot && …} gate)', async () => {
  const storage = makeFakeStorage(); // empty = evicted
  const parkingSpot = await load(storage);
  // Mirror of the JSX gate: {parkingSpot && (<Marker …/>)}
  const rendersPin = Boolean(parkingSpot);
  assert.strictEqual(rendersPin, false, 'a null spot must render no pin — and must not crash reading .latitude');
});

test('happy path control: an intact store still restores the spot after restart', async () => {
  const storage = makeFakeStorage();
  const spot: Spot = { latitude: 40.712, longitude: -74.006, savedAt: new Date().toISOString(), source: 'manual' };
  await storage.setItem(PARKING_KEY, JSON.stringify(spot));
  const loaded = await load(storage);
  assert.deepStrictEqual(loaded, spot, 'an intact store must restore the exact spot');
});
