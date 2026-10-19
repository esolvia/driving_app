/**
 * Lost-parking-spot hint (#950).
 *
 * When Android evicts AsyncStorage, the parking spot vanishes silently. A
 * "had a spot" marker mirrored to SecureStore (which survives eviction)
 * lets the app detect the loss on launch and show a one-time hint.
 *
 * Contract:
 *   1. saveParkingSpot() sets the SecureStore marker.
 *   2. clearParkingSpot() (trip start, sign-out, user clear) removes it —
 *      intentional clears never trigger the hint.
 *   3. wasParkingSpotLost() is true only when marker present AND record gone.
 *   4. map.tsx shows the alert once and clears the marker.
 *
 * Uses source-pattern assertions plus a pure-logic mirror, matching the
 * style of parkingEviction.test.ts (lib/parking.ts imports native modules
 * that can't load under node:test directly).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const parkingSrc = readFileSync(join(__dirname, '..', 'lib', 'parking.ts'), 'utf8');
const mapSrc = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');

// ── source wiring ─────────────────────────────────────────────────────────────

test('saveParkingSpot mirrors the had-a-spot marker to SecureStore', () => {
  const idx = parkingSrc.indexOf('export async function saveParkingSpot');
  assert.ok(idx !== -1);
  const body = parkingSrc.slice(idx, idx + 400);
  assert.ok(
    body.includes('setHadSpotMarker()'),
    'saveParkingSpot must set the SecureStore marker so eviction is detectable',
  );
});

test('clearParkingSpot removes the marker so intentional clears never hint', () => {
  const idx = parkingSrc.indexOf('export async function clearParkingSpot');
  assert.ok(idx !== -1);
  const body = parkingSrc.slice(idx, idx + 500);
  assert.ok(
    body.includes('clearHadSpotMarker()'),
    'clearParkingSpot must clear the SecureStore marker',
  );
});

test('wasParkingSpotLost requires marker present AND record missing', () => {
  const idx = parkingSrc.indexOf('export async function wasParkingSpotLost');
  assert.ok(idx !== -1, 'wasParkingSpotLost must exist');
  const body = parkingSrc.slice(idx, idx + 600);
  assert.ok(body.includes('if (!marker) return false;'), 'no marker → false (fresh install)');
  assert.ok(body.includes('return raw == null;'), 'lost only when the AsyncStorage record is gone');
  assert.ok(/catch\s*\{\s*\n?\s*return false;/.test(body), 'storage errors must not fake a loss');
});

test('marker helpers are no-ops on web (SecureStore unavailable)', () => {
  for (const fn of ['setHadSpotMarker', 'clearHadSpotMarker', 'wasParkingSpotLost']) {
    const idx = parkingSrc.indexOf(`async function ${fn}`);
    assert.ok(idx !== -1, `${fn} must exist`);
    const body = parkingSrc.slice(idx, idx + 300);
    assert.ok(
      body.includes("Platform.OS === 'web'"),
      `${fn} must early-return on web`,
    );
  }
});

test('map.tsx mount effect runs the lost-marker check with the cancelled flag and a catch', () => {
  assert.ok(
    /maybeWarnParkingSpotLost\(\(\) => cancelled\)\.catch\(\(\) => \{\}\);/.test(mapSrc),
    'the mount effect must run the lost-marker check, passing the cancelled flag, with errors swallowed',
  );
});

test('map.tsx hint is one-time: marker cleared, alert gated on cancellation', () => {
  const idx = mapSrc.indexOf('async function maybeWarnParkingSpotLost');
  assert.ok(idx !== -1, 'maybeWarnParkingSpotLost must exist');
  const body = mapSrc.slice(idx, idx + 700);
  assert.ok(body.includes('if (!lost) return;'), 'no hint when nothing was lost');
  assert.ok(body.includes('clearHadSpotMarker()'), 'marker must be cleared so the hint never repeats');
  assert.ok(body.indexOf('clearHadSpotMarker') < body.indexOf('Alert.alert'), 'marker cleared before alerting');
  assert.ok(body.includes('if (isCancelled()) return;'), 'no alert after unmount/sign-out teardown');
  assert.ok(body.includes('Alert.alert'), 'the hint is a non-blocking alert');
  assert.ok(/wasParkingSpotLost\(\)\.catch\(\(\) => false\)/.test(body), 'marker read failure must not alert');
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────

const KEY = 'roadrage.parking_spot.v1';
const MARKER_KEY = 'roadrage.had_parking_spot.v1';

function makeStores() {
  const async: Record<string, string> = {};
  const secure: Record<string, string> = {};
  return {
    async, secure,
    save: (spot: object) => { async[KEY] = JSON.stringify(spot); secure[MARKER_KEY] = '1'; },
    clear: () => { delete async[KEY]; delete secure[MARKER_KEY]; },
    evict: () => { for (const k of Object.keys(async)) delete async[k]; },
    wasLost: () => !!secure[MARKER_KEY] && async[KEY] == null,
    clearMarker: () => { delete secure[MARKER_KEY]; },
  };
}

const SPOT = { latitude: 40.7, longitude: -74, savedAt: '2026-08-08T00:00:00Z', source: 'auto' };

test('fresh install: no marker, no record → no hint', () => {
  const s = makeStores();
  assert.equal(s.wasLost(), false);
});

test('spot intact: marker + record both present → no hint', () => {
  const s = makeStores();
  s.save(SPOT);
  assert.equal(s.wasLost(), false);
});

test('eviction: marker survives, record gone → hint exactly once', () => {
  const s = makeStores();
  s.save(SPOT);
  s.evict(); // Android wipes AsyncStorage; SecureStore survives.
  assert.equal(s.wasLost(), true);
  s.clearMarker(); // what maybeWarnParkingSpotLost does after alerting
  assert.equal(s.wasLost(), false, 'the hint must not repeat on the next launch');
});

test('intentional clear (trip start / sign-out): both removed → no hint', () => {
  const s = makeStores();
  s.save(SPOT);
  s.clear();
  assert.equal(s.wasLost(), false);
});

test('re-save after eviction hint re-arms the marker for a future eviction', () => {
  const s = makeStores();
  s.save(SPOT);
  s.evict();
  s.clearMarker();
  s.save(SPOT);
  s.evict();
  assert.equal(s.wasLost(), true);
});
