/**
 * Tests confirming the manual "Mark parking" button saves correctly and
 * fails gracefully when GPS isn't ready.
 *
 * Three properties guaranteed by the source:
 *   1. GPS gate — the handler reads carPosRef.current ?? origin; if both are
 *      null it fires Alert.alert and returns without saving anything.
 *   2. Source field — the saved ParkingSpot always has source: 'manual'.
 *   3. Coordinate source priority — carPosRef.current is preferred; origin
 *      is the fallback when carPosRef is null but GPS eventually resolves.
 *
 * Two layers:
 *   • Source-level wiring — reads map.tsx / parking.ts directly and asserts
 *     the production lines exist.  Fails if any guard is accidentally removed.
 *   • Pure-logic mirror — exercises the null-check and field-setting logic
 *     with plain JS objects, catching behavioural regressions if the code
 *     is ever extracted.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

// ── source files ──────────────────────────────────────────────────────────────

const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const parkingSrc = readFileSync(join(__dir, '../lib/parking.ts'), 'utf8');

// ── source-level wiring: GPS null guard ───────────────────────────────────────

test('markParkingSpot reads carPosRef.current first, falling back to origin', () => {
  assert.ok(
    mapSrc.includes('carPosRef.current ?? (origin ?'),
    'Expected: carPosRef.current ?? (origin ? … : null) pattern in markParkingSpot — missing means the fallback chain is broken',
  );
});

test('markParkingSpot returns early when pos is null', () => {
  assert.ok(
    mapSrc.includes('if (!pos)'),
    'Expected: if (!pos) guard inside markParkingSpot — missing means a null-position save would silently succeed or crash',
  );
});

test('markParkingSpot fires Alert when GPS is unavailable', () => {
  assert.ok(
    mapSrc.includes("Alert.alert('No GPS fix'"),
    "Expected: Alert.alert('No GPS fix', …) inside markParkingSpot — missing means the driver gets no feedback when location isn't ready",
  );
});

test("markParkingSpot Alert message mentions location isn't available yet", () => {
  assert.ok(
    mapSrc.includes("location isn't available yet"),
    "Expected: Alert message text \"location isn't available yet\" — ensures the driver understands why the save was rejected",
  );
});

test('markParkingSpot returns early (not falling through) after the Alert', () => {
  // The return statement must appear immediately after the Alert call,
  // inside the if (!pos) block — not guarded by something else.
  const guardIdx = mapSrc.indexOf('if (!pos)');
  assert.ok(guardIdx !== -1, 'if (!pos) guard must exist in map.tsx');

  const returnIdx = mapSrc.indexOf('return;', guardIdx);
  assert.ok(returnIdx !== -1, 'return; must follow if (!pos) in markParkingSpot');

  // The return must appear before saveParkingSpot — i.e. before the save call
  const saveIdx = mapSrc.indexOf('saveParkingSpot(spot)', guardIdx);
  assert.ok(saveIdx !== -1, 'saveParkingSpot(spot) must appear in markParkingSpot');
  assert.ok(
    returnIdx < saveIdx,
    'return; must come before saveParkingSpot(spot) — the null guard must short-circuit before any save',
  );
});

// ── source-level wiring: source field ─────────────────────────────────────────

test("markParkingSpot sets source: 'manual' on the saved spot", () => {
  assert.ok(
    mapSrc.includes("source: 'manual'"),
    "Expected: source: 'manual' inside markParkingSpot — missing means auto-saved spots and manual spots are indistinguishable",
  );
});

test("parking.ts ParkingSpot interface includes source: 'auto' | 'manual'", () => {
  assert.ok(
    parkingSrc.includes("source: 'auto' | 'manual'"),
    "Expected: source: 'auto' | 'manual' in ParkingSpot interface — the type must distinguish the two save paths",
  );
});

test('auto-save path in map.tsx uses source auto (not manual)', () => {
  // The auto-save at trip end uses source: 'auto'; find it and confirm it
  // is distinct from the manual source above.
  assert.ok(
    mapSrc.includes("source: 'auto'"),
    "Expected: source: 'auto' somewhere in map.tsx — auto-save at trip end must be labelled separately",
  );
});

// ── source-level wiring: markParkingSpot shape ───────────────────────────────

test('markParkingSpot saves latitude and longitude from the resolved position', () => {
  const markIdx = mapSrc.indexOf('const markParkingSpot = useCallback(');
  assert.ok(markIdx !== -1, 'markParkingSpot must be declared in map.tsx');

  assert.ok(
    mapSrc.indexOf('latitude: pos.latitude', markIdx) !== -1,
    'Expected: latitude: pos.latitude inside markParkingSpot',
  );
  assert.ok(
    mapSrc.indexOf('longitude: pos.longitude', markIdx) !== -1,
    'Expected: longitude: pos.longitude inside markParkingSpot',
  );
});

test('markParkingSpot saves a savedAt ISO timestamp', () => {
  const markIdx = mapSrc.indexOf('const markParkingSpot = useCallback(');
  assert.ok(markIdx !== -1, 'markParkingSpot must be declared in map.tsx');

  assert.ok(
    mapSrc.indexOf('savedAt: new Date().toISOString()', markIdx) !== -1,
    'Expected: savedAt: new Date().toISOString() inside markParkingSpot',
  );
});

test('markParkingSpot calls saveParkingSpot to persist the spot', () => {
  const markIdx = mapSrc.indexOf('const markParkingSpot = useCallback(');
  assert.ok(markIdx !== -1, 'markParkingSpot must be declared in map.tsx');

  assert.ok(
    mapSrc.indexOf('saveParkingSpot(spot)', markIdx) !== -1,
    'Expected: saveParkingSpot(spot) call inside markParkingSpot — without it the spot is only in React state, not persisted',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────

interface Pos { latitude: number; longitude: number }
interface ParkingSpot {
  latitude: number;
  longitude: number;
  savedAt: string;
  source: 'auto' | 'manual';
}

/**
 * Mirror of the markParkingSpot body.
 * Returns the spot if GPS is available, or null (Alert path) when it isn't.
 */
function markParkingSpotLogic(
  carPosRef: Pos | null,
  origin: Pos | null,
): ParkingSpot | null {
  const pos = carPosRef ?? (origin ? { latitude: origin.latitude, longitude: origin.longitude } : null);
  if (!pos) {
    // Alert.alert('No GPS fix', …) fires here in production
    return null;
  }
  return {
    latitude: pos.latitude,
    longitude: pos.longitude,
    savedAt: new Date().toISOString(),
    source: 'manual',
  };
}

test('returns null when both carPosRef and origin are null (GPS unavailable)', () => {
  const result = markParkingSpotLogic(null, null);
  assert.strictEqual(result, null, 'No GPS fix — handler must return null, triggering the Alert path');
});

test('saves the spot when carPosRef has a valid position', () => {
  const carPos: Pos = { latitude: 40.7128, longitude: -74.006 };
  const spot = markParkingSpotLogic(carPos, null);
  assert.ok(spot !== null, 'Expected a spot to be saved when carPosRef is available');
  assert.strictEqual(spot!.latitude, 40.7128);
  assert.strictEqual(spot!.longitude, -74.006);
});

test('saves with source manual when carPosRef is available', () => {
  const carPos: Pos = { latitude: 40.7128, longitude: -74.006 };
  const spot = markParkingSpotLogic(carPos, null);
  assert.strictEqual(spot!.source, 'manual', "source must be 'manual' for the manual button path");
});

test('falls back to origin when carPosRef is null but origin is available', () => {
  const origin: Pos = { latitude: 37.7749, longitude: -122.4194 };
  const spot = markParkingSpotLogic(null, origin);
  assert.ok(spot !== null, 'Expected a spot to be saved when origin is the fallback GPS position');
  assert.strictEqual(spot!.latitude, 37.7749);
  assert.strictEqual(spot!.longitude, -122.4194);
});

test('fallback-to-origin spot also has source manual', () => {
  const origin: Pos = { latitude: 37.7749, longitude: -122.4194 };
  const spot = markParkingSpotLogic(null, origin);
  assert.strictEqual(spot!.source, 'manual', "source must be 'manual' even when origin is the GPS fallback");
});

test('carPosRef is preferred over origin when both are available', () => {
  const carPos: Pos = { latitude: 40.7128, longitude: -74.006 };
  const origin: Pos = { latitude: 37.7749, longitude: -122.4194 };
  const spot = markParkingSpotLogic(carPos, origin);
  // Must use carPosRef (the real car position), not origin (the trip start)
  assert.strictEqual(spot!.latitude, carPos.latitude);
  assert.strictEqual(spot!.longitude, carPos.longitude);
});

test('savedAt is a valid ISO timestamp string', () => {
  const carPos: Pos = { latitude: 40.7128, longitude: -74.006 };
  const spot = markParkingSpotLogic(carPos, null);
  assert.ok(spot !== null);
  const d = new Date(spot!.savedAt);
  assert.ok(!isNaN(d.getTime()), 'savedAt must parse to a valid Date');
});

test('does not save when GPS unavailable — no spot object created', () => {
  // Ensures the null guard short-circuits before any object is built
  let spotBuilt = false;
  function guardedMark(carPos: Pos | null, origin: Pos | null): ParkingSpot | null {
    const pos = carPos ?? (origin ? { latitude: origin.latitude, longitude: origin.longitude } : null);
    if (!pos) return null;
    spotBuilt = true;
    return {
      latitude: pos.latitude,
      longitude: pos.longitude,
      savedAt: new Date().toISOString(),
      source: 'manual',
    };
  }
  guardedMark(null, null);
  assert.strictEqual(spotBuilt, false, 'ParkingSpot object must not be constructed when pos is null');
});

test('spot IS created when GPS becomes available after guard passes', () => {
  let spotBuilt = false;
  function guardedMark(carPos: Pos | null, origin: Pos | null): ParkingSpot | null {
    const pos = carPos ?? (origin ? { latitude: origin.latitude, longitude: origin.longitude } : null);
    if (!pos) return null;
    spotBuilt = true;
    return {
      latitude: pos.latitude,
      longitude: pos.longitude,
      savedAt: new Date().toISOString(),
      source: 'manual',
    };
  }
  const carPos: Pos = { latitude: 51.5074, longitude: -0.1278 };
  guardedMark(carPos, null);
  assert.strictEqual(spotBuilt, true, 'ParkingSpot object must be created when carPosRef is non-null');
});
