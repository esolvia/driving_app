/**
 * Favorite rename persistence tests.
 *
 * Creates a new store over the same storage backend after a rename to mirror
 * the app loading saved places again after a restart.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSavedPlacesStore,
  type StorageBackend,
} from '../lib/savedPlacesLogic';
import type { GeoPlace } from '../lib/nav';

function makeStorage(): StorageBackend {
  const data: Record<string, string> = {};
  return {
    getItem: async (key) => data[key] ?? null,
    setItem: async (key, value) => {
      data[key] = value;
    },
  };
}

function place(shortName: string): GeoPlace {
  return {
    displayName: `${shortName} address`,
    shortName,
    lat: 40.7128,
    lon: -74.006,
  };
}

test('renameFavorite persists the new savedName after the app restarts', async () => {
  const storage = makeStorage();
  const firstSession = createSavedPlacesStore(storage);
  await firstSession.addFavorite(place('Coffee Shop'), 'Morning Coffee');

  await firstSession.renameFavorite('Coffee Shop', 'Saturday Coffee');

  const restartedSession = createSavedPlacesStore(storage);
  const savedAfterRestart = await restartedSession.loadSavedPlaces();
  assert.strictEqual(savedAfterRestart.favorites[0]?.savedName, 'Saturday Coffee');
});

test('renameFavorite replaces the old savedName without moving the favorite after restart', async () => {
  const storage = makeStorage();
  const firstSession = createSavedPlacesStore(storage);
  await firstSession.addFavorite(place('First'), 'First Stop');
  await firstSession.addFavorite(place('Second'), 'Second Stop');
  await firstSession.addFavorite(place('Third'), 'Third Stop');
  // addFavorite prepends, so First is the last item before the rename.
  const positionBeforeRename = (await firstSession.loadSavedPlaces()).favorites.findIndex(
    (favorite) => favorite.shortName === 'First',
  );

  await firstSession.renameFavorite('First', 'Renamed First Stop');

  const restartedSession = createSavedPlacesStore(storage);
  const favoritesAfterRestart = (await restartedSession.loadSavedPlaces()).favorites;
  const renamedFavorites = favoritesAfterRestart.filter(
    (favorite) => favorite.shortName === 'First',
  );

  assert.strictEqual(renamedFavorites.length, 1, 'the favorite must not be duplicated');
  assert.strictEqual(renamedFavorites[0]?.savedName, 'Renamed First Stop');
  assert.ok(
    !favoritesAfterRestart.some((favorite) => favorite.savedName === 'First Stop'),
    'the old savedName must be replaced',
  );
  assert.strictEqual(
    favoritesAfterRestart.findIndex((favorite) => favorite.shortName === 'First'),
    positionBeforeRename,
    'renaming must preserve the favorite position',
  );
});