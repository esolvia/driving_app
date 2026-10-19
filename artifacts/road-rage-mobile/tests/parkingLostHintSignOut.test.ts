/**
 * parkingLostHintSignOut.test.ts (#1024)
 *
 * Confirms the "parking spot lost" hint can never fire falsely after a
 * sign-out on the same device. The hint fires when the SecureStore marker
 * is present but the AsyncStorage spot record is gone — so every intentional
 * clear of the spot record MUST also remove the marker, and no code path may
 * wipe the record while bypassing clearParkingSpot().
 *
 * Guards:
 *   1. clearSessionStorage's SESSION_STORAGE_KEYS must NOT include the
 *      parking spot key — a bulk sign-out wipe of the record without the
 *      marker would fake an eviction for the next user.
 *   2. The parking spot AsyncStorage key literal appears only in
 *      lib/parking.ts — no other file removes the record directly.
 *   3. Every sign-out handler in map.tsx calls clearParkingSpot() before
 *      signOut(), so the marker is removed along with the record.
 *   4. Pure-logic mirror: sign-out (intentional clear) → wasParkingSpotLost
 *      is false for the next user; only eviction (record gone, marker kept)
 *      triggers the hint.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const root = join(__dir, '..');
const parkingSrc = readFileSync(join(root, 'lib', 'parking.ts'), 'utf8');
const sessionSrc = readFileSync(join(root, 'lib', 'clearSessionStorage.ts'), 'utf8');
const mapSrc = readFileSync(join(root, 'app', 'map.tsx'), 'utf8');

/** The parking spot AsyncStorage key literal, read from parking.ts itself. */
function parkingKey(): string {
  const m = parkingSrc.match(/const KEY = '([^']+)'/);
  assert.ok(m, 'parking.ts must define its AsyncStorage KEY literal');
  return m![1];
}

describe('sign-out never fakes a lost parking spot', () => {
  test('SESSION_STORAGE_KEYS does not include the parking spot key', () => {
    const key = parkingKey();
    assert.ok(
      !sessionSrc.includes(key),
      `clearSessionStorage.ts must not wipe '${key}' — bulk removal would ` +
        'orphan the SecureStore marker and fake a "spot lost" hint. Use ' +
        'clearParkingSpot() instead, which clears the marker too.',
    );
  });

  test('the parking key literal lives only in lib/parking.ts', () => {
    const key = parkingKey();
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) { walk(p); continue; }
        if (!/\.(ts|tsx)$/.test(name)) continue;
        if (p === join(root, 'lib', 'parking.ts')) continue;
        if (p.startsWith(join(root, 'tests'))) continue;
        if (readFileSync(p, 'utf8').includes(key)) offenders.push(p);
      }
    };
    walk(join(root, 'lib'));
    walk(join(root, 'app'));
    assert.deepEqual(
      offenders,
      [],
      'no file other than lib/parking.ts may touch the parking spot key ' +
        'directly — go through saveParkingSpot/clearParkingSpot so the ' +
        'SecureStore marker stays coupled to the record',
    );
  });

  test('every signOut() in map.tsx is preceded by clearParkingSpot() in the same handler', () => {
    // Find each `await signOut()` call and confirm clearParkingSpot appears
    // shortly before it (same handler body).
    const calls = [...mapSrc.matchAll(/await signOut\(\)/g)];
    assert.ok(calls.length >= 2, 'map.tsx must have sign-out handlers');
    for (const c of calls) {
      const windowBefore = mapSrc.slice(Math.max(0, c.index! - 1500), c.index!);
      assert.ok(
        windowBefore.includes('clearParkingSpot()'),
        'each sign-out handler must call clearParkingSpot() (which also ' +
          'clears the SecureStore marker) before signOut()',
      );
    }
  });

  test('clearParkingSpot clears the marker before best-effort photo cleanup', () => {
    const idx = parkingSrc.indexOf('export async function clearParkingSpot');
    const body = parkingSrc.slice(idx, parkingSrc.indexOf('}', idx + 1));
    const marker = body.indexOf('clearHadSpotMarker()');
    const photos = body.indexOf('cleanupOldPhotos()');
    assert.ok(marker !== -1, 'clearParkingSpot must clear the marker');
    assert.ok(
      photos === -1 || marker < photos,
      'marker clear must not be ordered after (skippable) photo cleanup',
    );
  });

  // ── pure-logic mirror of the marker/record contract ───────────────────────
  test('mirror: intentional sign-out clear → no hint; eviction → hint', async () => {
    const secure = new Map<string, string>();
    const async_ = new Map<string, string>();
    const MARKER = 'marker';
    const RECORD = 'record';

    const save = () => { async_.set(RECORD, '{}'); secure.set(MARKER, '1'); };
    const clearParkingSpot = () => { async_.delete(RECORD); secure.delete(MARKER); };
    const wasLost = () => secure.has(MARKER) && !async_.has(RECORD);

    // User A parks, then signs out (intentional clear).
    save();
    clearParkingSpot();
    assert.equal(wasLost(), false, 'no false hint for the next user after sign-out');

    // User B never parked — still no hint.
    assert.equal(wasLost(), false);

    // User B parks, Android evicts AsyncStorage only → hint fires.
    save();
    async_.delete(RECORD); // eviction bypasses clearParkingSpot
    assert.equal(wasLost(), true, 'genuine eviction must still be detected');
  });
});
