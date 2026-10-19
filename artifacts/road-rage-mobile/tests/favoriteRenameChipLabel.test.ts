/**
 * Tests confirming that renaming a favorite updates its chip label immediately —
 * i.e. the saved-places state reflects the new savedName right after
 * renameFavorite is called, without requiring a remount or app restart.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and asserts the production lines
 *      that connect renameFavorite → loadSavedPlaces → setSaved exist:
 *        • renameFavorite(place.shortName, trimmed)  — persists the new name
 *        • loadSavedPlaces()                         — reloads after persist
 *        • setSaved(updated)                         — pushes fresh state to React
 *      These tests FAIL if any of those lines are accidentally removed.
 *
 *   2. Pure-logic mirror — uses createSavedPlacesStore against a fake
 *      in-memory storage backend; verifies that after renameFavorite the
 *      savedName is immediately visible via loadSavedPlaces, and that
 *      SavedPlacesBar would render the new label (chip uses fav.savedName).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSavedPlacesStore } from '../lib/savedPlacesLogic';

const __dir = dirname(fileURLToPath(import.meta.url));

// ── source-level wiring assertions ───────────────────────────────────────────

const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const barSrc = readFileSync(join(__dir, '../components/SavedPlacesBar.tsx'), 'utf8');

test('map.tsx calls renameFavorite with the place shortName and new trimmed name', () => {
  assert.ok(
    mapSrc.includes('renameFavorite(place.shortName, trimmed)'),
    'Expected: renameFavorite(place.shortName, trimmed) in map.tsx — missing means the rename never persists',
  );
});

test('map.tsx reloads saved places from storage after renameFavorite (no stale closure)', () => {
  // The pattern must be: await renameFavorite(...); const updated = await loadSavedPlaces();
  // This confirms the fresh data is fetched rather than mutating local state.
  const renameIdx = mapSrc.indexOf('renameFavorite(place.shortName, trimmed)');
  assert.ok(renameIdx !== -1, 'renameFavorite call must exist in map.tsx');

  const loadAfterRename = mapSrc.indexOf('loadSavedPlaces()', renameIdx);
  assert.ok(
    loadAfterRename !== -1,
    'loadSavedPlaces() must be called after renameFavorite — missing means stale state persists until restart',
  );
});

test('map.tsx calls setSaved(updated) after the rename to push new state to React', () => {
  const renameIdx = mapSrc.indexOf('renameFavorite(place.shortName, trimmed)');
  assert.ok(renameIdx !== -1, 'renameFavorite call must exist in map.tsx');

  const setIdx = mapSrc.indexOf('setSaved(updated)', renameIdx);
  assert.ok(
    setIdx !== -1,
    'setSaved(updated) must appear after renameFavorite — missing means the chip label never refreshes',
  );
});

test('map.tsx also calls setSaved(updated) after the Android rename dialog confirm path', () => {
  // The Android path uses a Modal with a separate confirm button — also needs setSaved.
  // Ensure setSaved(updated) appears at least twice in the file (iOS path + Android path).
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = mapSrc.indexOf('setSaved(updated)', pos);
    if (idx === -1) break;
    count++;
    pos = idx + 1;
  }
  assert.ok(
    count >= 2,
    `setSaved(updated) must appear at least twice (iOS Alert.prompt path + Android Modal path) — found ${count}`,
  );
});

test('SavedPlacesBar renders fav.savedName as the chip label', () => {
  // The chip text for favorites reads fav.savedName — if this changes to
  // fav.shortName the old name would show even after a successful rename.
  assert.ok(
    barSrc.includes('fav.savedName'),
    'Expected: fav.savedName in SavedPlacesBar.tsx chip text — chip must read savedName, not shortName',
  );
});

test('SavedPlacesBar chip testID uses fav.savedName (so renamed chip gets a fresh testID)', () => {
  assert.ok(
    barSrc.includes('`saved-fav-${fav.savedName}`'),
    'Expected: testID={`saved-fav-${fav.savedName}`} in SavedPlacesBar.tsx — stale testID means test infra references the old label',
  );
});

// ── pure-logic mirror — fake storage backend ──────────────────────────────────

/** In-memory storage backend — mirrors what AsyncStorage does but pure Node.js. */
function makeMemStorage() {
  const store = new Map<string, string>();
  return {
    async getItem(key: string): Promise<string | null> {
      return store.get(key) ?? null;
    },
    async setItem(key: string, value: string): Promise<void> {
      store.set(key, value);
    },
  };
}

import type { GeoPlace } from '../lib/nav';

const PLACE: GeoPlace = {
  shortName: 'Central Park',
  displayName: 'Central Park, New York',
  lat: 40.785091,
  lon: -73.968285,
};

test('renameFavorite persists the new savedName in storage', async () => {
  const storage = makeMemStorage();
  const { addFavorite, renameFavorite, loadSavedPlaces } = createSavedPlacesStore(storage);

  await addFavorite(PLACE, 'Old Name');
  await renameFavorite(PLACE.shortName, 'New Name');

  const data = await loadSavedPlaces();
  const fav = data.favorites.find((f) => f.shortName === PLACE.shortName);

  assert.ok(fav, 'favorite must still exist after rename');
  assert.strictEqual(fav!.savedName, 'New Name', 'savedName must be updated to the new value');
});

test('renameFavorite trims whitespace from the new name', async () => {
  const storage = makeMemStorage();
  const { addFavorite, renameFavorite, loadSavedPlaces } = createSavedPlacesStore(storage);

  await addFavorite(PLACE, 'Old Name');
  await renameFavorite(PLACE.shortName, '  Trimmed Name  ');

  const data = await loadSavedPlaces();
  const fav = data.favorites.find((f) => f.shortName === PLACE.shortName);

  assert.ok(fav, 'favorite must still exist after rename');
  assert.strictEqual(fav!.savedName, 'Trimmed Name', 'savedName must be trimmed of surrounding whitespace');
});

test('loadSavedPlaces after renameFavorite reflects the new name without remount', async () => {
  // This mirrors what map.tsx does: renameFavorite → loadSavedPlaces → setSaved
  const storage = makeMemStorage();
  const { addFavorite, renameFavorite, loadSavedPlaces } = createSavedPlacesStore(storage);

  await addFavorite(PLACE, 'Before Rename');

  // Simulate the rename flow in map.tsx
  await renameFavorite(PLACE.shortName, 'After Rename');
  const updated = await loadSavedPlaces(); // mirrors: const updated = await loadSavedPlaces();

  // The value that would be passed to setSaved(updated)
  const fav = updated.favorites.find((f) => f.shortName === PLACE.shortName);
  assert.ok(fav, 'favorite must be present in the updated state');
  assert.strictEqual(
    fav!.savedName,
    'After Rename',
    'chip label must reflect the new name right after renameFavorite — not require a restart',
  );
});

test('chip renders new label after rename — savedName changes immediately in the returned data', async () => {
  const storage = makeMemStorage();
  const { addFavorite, renameFavorite, loadSavedPlaces } = createSavedPlacesStore(storage);

  await addFavorite(PLACE, 'My Coffee Shop');

  // Before rename: chip shows 'My Coffee Shop'
  const before = await loadSavedPlaces();
  const beforeFav = before.favorites[0];
  assert.strictEqual(beforeFav.savedName, 'My Coffee Shop', 'pre-condition: initial savedName correct');

  // Rename
  await renameFavorite(PLACE.shortName, 'My Tea House');
  const after = await loadSavedPlaces(); // what setSaved receives

  // After rename: chip would show 'My Tea House'
  const afterFav = after.favorites[0];
  assert.strictEqual(
    afterFav.savedName,
    'My Tea House',
    'chip must display the new savedName immediately — old name must not persist',
  );
  assert.notEqual(
    afterFav.savedName,
    beforeFav.savedName,
    'savedName must differ before and after rename',
  );
});

test('renameFavorite preserves the favorite position in the list', async () => {
  const storage = makeMemStorage();
  const { addFavorite, renameFavorite, loadSavedPlaces } = createSavedPlacesStore(storage);

  const placeB = { ...PLACE, shortName: 'Place B', displayName: 'Place B' };
  const placeC = { ...PLACE, shortName: 'Place C', displayName: 'Place C' };

  await addFavorite(PLACE, 'Place A');
  await addFavorite(placeB, 'Place B');
  await addFavorite(placeC, 'Place C');

  const before = await loadSavedPlaces();
  const positionBefore = before.favorites.findIndex((f) => f.shortName === PLACE.shortName);

  await renameFavorite(PLACE.shortName, 'Place A Renamed');

  const after = await loadSavedPlaces();
  const positionAfter = after.favorites.findIndex((f) => f.shortName === PLACE.shortName);

  assert.strictEqual(
    positionAfter,
    positionBefore,
    'renameFavorite must preserve the chip order — position must not change after rename',
  );
  assert.strictEqual(after.favorites[positionAfter].savedName, 'Place A Renamed');
});

test('renameFavorite does not affect other favorites in the list', async () => {
  const storage = makeMemStorage();
  const { addFavorite, renameFavorite, loadSavedPlaces } = createSavedPlacesStore(storage);

  const placeB = { ...PLACE, shortName: 'Place B', displayName: 'Place B' };
  await addFavorite(PLACE, 'My Park');
  await addFavorite(placeB, 'My Office');

  await renameFavorite(PLACE.shortName, 'My Renamed Park');

  const data = await loadSavedPlaces();
  const otherFav = data.favorites.find((f) => f.shortName === 'Place B');
  assert.ok(otherFav, 'other favorite must still exist after rename');
  assert.strictEqual(
    otherFav!.savedName,
    'My Office',
    'renaming one favorite must not change another favorite\'s chip label',
  );
});

test('renaming a favorite twice shows the latest name', async () => {
  const storage = makeMemStorage();
  const { addFavorite, renameFavorite, loadSavedPlaces } = createSavedPlacesStore(storage);

  await addFavorite(PLACE, 'Version 1');
  await renameFavorite(PLACE.shortName, 'Version 2');
  await renameFavorite(PLACE.shortName, 'Version 3');

  const data = await loadSavedPlaces();
  const fav = data.favorites.find((f) => f.shortName === PLACE.shortName);

  assert.ok(fav, 'favorite must still exist after two renames');
  assert.strictEqual(
    fav!.savedName,
    'Version 3',
    'chip must display the most recent name — not an earlier rename',
  );
});

test('renameFavorite for an unknown shortName is a no-op (no crash, no data loss)', async () => {
  const storage = makeMemStorage();
  const { addFavorite, renameFavorite, loadSavedPlaces } = createSavedPlacesStore(storage);

  await addFavorite(PLACE, 'Existing Favorite');
  await assert.doesNotReject(
    () => renameFavorite('nonexistent-shortname', 'Ghost'),
    'renameFavorite with an unknown shortName must not throw',
  );

  const data = await loadSavedPlaces();
  assert.strictEqual(data.favorites.length, 1, 'favorites list must be unchanged after a no-op rename');
  assert.strictEqual(data.favorites[0].savedName, 'Existing Favorite', 'existing favorite label must be unchanged');
});
