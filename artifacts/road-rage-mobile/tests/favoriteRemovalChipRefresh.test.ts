/**
 * Regression coverage for a removed favorite lingering in the chip row until
 * the app restarts.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSavedPlacesStore } from '../lib/savedPlacesLogic';
import type { GeoPlace } from '../lib/nav';

function makeStorage() {
  const data = new Map<string, string>();
  return {
    async getItem(key: string): Promise<string | null> {
      return data.get(key) ?? null;
    },
    async setItem(key: string, value: string): Promise<void> {
      data.set(key, value);
    },
  };
}

const favorite = (shortName: string): GeoPlace => ({
  shortName,
  displayName: `${shortName}, New York`,
  lat: 40.7128,
  lon: -74.006,
});

test('removeFavorite followed by loadSavedPlaces omits the removed chip immediately', async () => {
  const store = createSavedPlacesStore(makeStorage());
  await store.addFavorite(favorite('Diner'), 'Late Night Diner');
  await store.addFavorite(favorite('Pier'), 'The Pier');

  await store.removeFavorite('Diner');
  const updated = await store.loadSavedPlaces();

  assert.deepEqual(
    updated.favorites.map((place) => place.shortName),
    ['Pier'],
    'the fresh favorites snapshot passed to the chip row must not contain the removed favorite',
  );
  assert.ok(
    !updated.favorites.some((place) => place.savedName === 'Late Night Diner'),
    'the removed favorite chip must disappear without an app restart',
  );
});

const mapSource = readFileSync(join(import.meta.dirname, '..', 'app', 'map.tsx'), 'utf8');
const savedPlacesBarSource = readFileSync(
  join(import.meta.dirname, '..', 'components', 'SavedPlacesBar.tsx'),
  'utf8',
);

function removalBlock(
  startMarker: string,
  removeCall: string,
  windowLength: number,
): string {
  const start = mapSource.indexOf(startMarker);
  assert.ok(start >= 0, `map.tsx must contain ${startMarker}`);
  const handler = mapSource.slice(start, start + windowLength);
  const removeStart = handler.indexOf(removeCall);
  assert.ok(removeStart >= 0, `${startMarker} must await removeFavorite`);
  return handler.slice(removeStart, removeStart + 300);
}

test('both map removal paths reload saved places and publish the updated chip state', () => {
  const webRemoval = removalBlock(
    'testID="web-chip-menu-remove"',
    'await removeFavorite(target.place.shortName)',
    1_400,
  );
  const nativeRemoval = removalBlock(
    'onLongPressFavorite: (place) => {',
    'await removeFavorite(place.shortName)',
    4_000,
  );

  for (const [pathName, source] of [
    ['web', webRemoval],
    ['native', nativeRemoval],
  ] as const) {
    const loadIndex = source.indexOf('const updated = await loadSavedPlaces()');
    const setIndex = source.indexOf('setSaved(updated)');
    assert.ok(loadIndex >= 0, `${pathName} removal must reload the persisted favorites`);
    assert.ok(
      setIndex > loadIndex,
      `${pathName} removal must publish the refreshed favorites so the chip row rerenders`,
    );
  }
});

test('SavedPlacesBar renders favorite chips directly from the refreshed favorites array', () => {
  assert.ok(
    savedPlacesBarSource.includes('saved.favorites.map((fav) =>'),
    'favorite chips must be derived from saved.favorites so setSaved(updated) removes the chip',
  );
});