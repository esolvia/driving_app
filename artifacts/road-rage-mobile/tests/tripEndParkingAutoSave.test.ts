/**
 * Task: Confirm the auto-save parking spot at trip end uses the car's last
 * known position — not the destination.
 *
 * The auto-save path (source: 'auto') fires inside stopDrive when a driving
 * trip ends. It must record carPosRef.current — the actual parked position —
 * not the destination coordinate. If the destination were used, "Find My Car"
 * would route the driver to where they were GOING, not where they PARKED
 * (which can differ by blocks in a city: parking garages, street parking, etc).
 *
 * Guarantees checked:
 *   1. The spot's latitude/longitude are read from carPosRef.current.
 *   2. The auto-save block never references destination coordinates.
 *   3. source is 'auto' (not 'manual') in the auto-saved spot.
 *   4. The save is gated on the trip being a DRIVING trip.
 *
 * Two layers: source-level wiring assertions against map.tsx, plus a
 * pure-logic mirror of the auto-save decision.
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

// ── extract the auto-save block inside stopDrive ──────────────────────────────

/**
 * The auto-save is the guarded block inside stopDrive:
 *   if (carPosRef.current && travelModeRef.current === 'driving' && ...) {
 *     const spot: ParkingSpot = { ... };
 *     ...
 *     saveParkingSpot(spot)...
 *   }
 * Slice from the stopDrive declaration to the first saveParkingSpot call,
 * then narrow to the guard + spot literal.
 */
function extractAutoSaveBlock(): string {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be declared in map.tsx');
  const saveIdx = mapSrc.indexOf('saveParkingSpot(', stopDriveIdx);
  assert.ok(saveIdx !== -1, 'saveParkingSpot must be called inside stopDrive');
  // Back up to the guard that opens the auto-save block.
  const guardIdx = mapSrc.lastIndexOf('if (carPosRef.current', saveIdx);
  assert.ok(
    guardIdx !== -1 && guardIdx > stopDriveIdx,
    'auto-save must be wrapped in an if (carPosRef.current ...) guard inside stopDrive',
  );
  const endIdx = mapSrc.indexOf('}', saveIdx);
  return mapSrc.slice(guardIdx, endIdx + 1);
}

const autoSaveBlock = extractAutoSaveBlock();

// ── 1. coordinates come from carPosRef.current ────────────────────────────────

test('auto-save latitude is read from carPosRef.current.latitude', () => {
  assert.ok(
    autoSaveBlock.includes('latitude: carPosRef.current.latitude'),
    "auto-saved spot's latitude must come from carPosRef.current.latitude — the parked position",
  );
});

test('auto-save longitude is read from carPosRef.current.longitude', () => {
  assert.ok(
    autoSaveBlock.includes('longitude: carPosRef.current.longitude'),
    "auto-saved spot's longitude must come from carPosRef.current.longitude — the parked position",
  );
});

// ── 2. destination must NOT be the coordinate source ──────────────────────────

test('auto-save block never references destination coordinates', () => {
  assert.ok(
    !autoSaveBlock.includes('destination') && !autoSaveBlock.includes('destRef'),
    'auto-save block must not reference destination — the car is parked where it stopped, ' +
      'not where the route was headed',
  );
});

// ── 3. source is auto, not manual ─────────────────────────────────────────────

test("auto-saved spot has source: 'auto'", () => {
  assert.ok(
    autoSaveBlock.includes("source: 'auto'"),
    "the trip-end auto-save must set source: 'auto'",
  );
});

test("auto-save block does not set source: 'manual'", () => {
  assert.ok(
    !autoSaveBlock.includes("source: 'manual'"),
    "the trip-end auto-save must not set source: 'manual' — that is reserved for the button",
  );
});

// ── 4. gated on a DRIVING trip ────────────────────────────────────────────────

test("auto-save guard requires travelModeRef.current === 'driving'", () => {
  const guardLine = autoSaveBlock.slice(0, autoSaveBlock.indexOf('{') + 1);
  assert.ok(
    guardLine.includes("travelModeRef.current === 'driving'"),
    "the auto-save guard must check travelModeRef.current === 'driving' so walking trips never overwrite the parked-car spot",
  );
});

test('auto-save guard requires a live carPosRef and an actual trip (driveStartTimeRef)', () => {
  const guardLine = autoSaveBlock.slice(0, autoSaveBlock.indexOf('{') + 1);
  assert.ok(
    guardLine.includes('carPosRef.current'),
    'guard must require carPosRef.current — no position, nothing to save',
  );
  assert.ok(
    guardLine.includes('driveStartTimeRef.current'),
    'guard must require driveStartTimeRef.current — no trip ever started, nothing to save',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────

interface Coord {
  latitude: number;
  longitude: number;
}
interface Spot extends Coord {
  savedAt: string;
  source: 'auto' | 'manual';
}

/** Mirror of the stopDrive auto-save decision. Returns the spot or null. */
function autoSaveAtTripEnd(
  carPos: Coord | null,
  travelMode: 'driving' | 'walking',
  driveStartTime: number | null,
): Spot | null {
  if (carPos && travelMode === 'driving' && driveStartTime) {
    return {
      latitude: carPos.latitude,
      longitude: carPos.longitude,
      savedAt: new Date().toISOString(),
      source: 'auto',
    };
  }
  return null;
}

test('mirror: spot records the car position even when it differs from the destination', () => {
  // Car parked 3 blocks from the destination (typical city parking).
  const parked = { latitude: 40.712, longitude: -74.009 };
  const spot = autoSaveAtTripEnd(parked, 'driving', Date.now());
  assert.ok(spot);
  assert.strictEqual(spot.latitude, 40.712);
  assert.strictEqual(spot.longitude, -74.009);
  // The destination (40.715, -74.001) must not leak in.
  assert.notStrictEqual(spot.latitude, 40.715);
  assert.notStrictEqual(spot.longitude, -74.001);
});

test("mirror: auto-save sets source 'auto'", () => {
  const spot = autoSaveAtTripEnd({ latitude: 1, longitude: 2 }, 'driving', Date.now());
  assert.strictEqual(spot!.source, 'auto');
});

test('mirror: walking trip never auto-saves', () => {
  assert.strictEqual(autoSaveAtTripEnd({ latitude: 1, longitude: 2 }, 'walking', Date.now()), null);
});

test('mirror: no car position → no save', () => {
  assert.strictEqual(autoSaveAtTripEnd(null, 'driving', Date.now()), null);
});

test('mirror: no trip ever started → no save', () => {
  assert.strictEqual(autoSaveAtTripEnd({ latitude: 1, longitude: 2 }, 'driving', null), null);
});
