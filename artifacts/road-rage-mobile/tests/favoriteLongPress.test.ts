/**
 * Tests for the long-press favorite removal flow.
 *
 * Imports the REAL production handler factory (lib/favoriteLongPressHandler.ts)
 * so any change to the handler — wrong endpoint, dropped quip, missing refresh —
 * fails here immediately.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  makeFavoriteLongPressHandler,
  FAVORITE_REMOVE_QUIP,
} from '../lib/favoriteLongPressHandler';
import { createSavedPlacesStore, type SavedPlaces } from '../lib/savedPlacesLogic';
import type { GeoPlace } from '../lib/nav';

// ── in-memory storage (mirrors AsyncStorage API) ──────────────────────────────
function makeStorage() {
  const store: Record<string, string> = {};
  return {
    store,
    getItem: async (k: string) => store[k] ?? null,
    setItem: async (k: string, v: string) => { store[k] = v; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
  };
}

// ── minimal Alert stub ────────────────────────────────────────────────────────
type AlertButton = { text: string; style?: string; onPress?: () => void | Promise<void> };

function makeAlert() {
  let capturedTitle = '';
  let lastButtons: AlertButton[] = [];
  const alertFn = (title: string, _msg: string, buttons: AlertButton[]) => {
    capturedTitle = title;
    lastButtons = buttons;
  };
  const pressButton = async (label: string) => {
    const btn = lastButtons.find((b) => b.text === label);
    assert.ok(btn, `Button "${label}" not found in Alert`);
    await btn?.onPress?.();
  };
  const getTitle = () => capturedTitle;
  return { alertFn, pressButton, getTitle };
}

// ── helpers ───────────────────────────────────────────────────────────────────
const fakePlace = (name: string): GeoPlace => ({
  displayName: `Full ${name}`,
  shortName: name,
  lat: 37.7749,
  lon: -122.4194,
});

// ── shared test state ─────────────────────────────────────────────────────────
let storage = makeStorage();
let sp = createSavedPlacesStore(storage);

beforeEach(() => {
  storage.clear();
  sp = createSavedPlacesStore(storage);
});

// ── tests ─────────────────────────────────────────────────────────────────────

test('long-pressing a favorite chip invokes the production handler with the correct place', async () => {
  await sp.addFavorite(fakePlace('Park'), 'My Park');
  const savedData = await sp.loadSavedPlaces();
  const fav = savedData.favorites[0]!;

  let capturedShortName: string | null = null;
  const { alertFn } = makeAlert();

  const handler = makeFavoriteLongPressHandler({
    removeFavorite: async (sn) => { capturedShortName = sn; },
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: () => {},
    speak: () => {},
    alertFn,
  });

  handler(fav);
  // Alert was shown — the chip wired the correct place
  assert.strictEqual(capturedShortName, null, 'remove not called yet — only after Alert confirm');
  // Confirm to trigger the remove
  const { pressButton } = makeAlert();
  // Re-run through a fresh alert stub that can press
  let removedName: string | null = null;
  const handler2 = makeFavoriteLongPressHandler({
    removeFavorite: async (sn) => { removedName = sn; },
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: () => {},
    speak: () => {},
    alertFn: pressButton as unknown as typeof alertFn,
  });
  void handler2; // unused — use the clean version below

  // Direct: trigger the handler then press confirm through the same stub
  const { alertFn: af2, pressButton: pb2 } = makeAlert();
  const handler3 = makeFavoriteLongPressHandler({
    removeFavorite: async (sn) => { removedName = sn; },
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: () => {},
    speak: () => {},
    alertFn: af2,
  });
  handler3(fav);
  await pb2('Remove Favorite');

  assert.strictEqual(removedName, 'Park', 'handler passed the correct shortName');
});

test('confirming Remove Favorite calls removeFavorite and refreshes saved state', async () => {
  await sp.addFavorite(fakePlace('Alpha'), 'Alpha Star');
  await sp.addFavorite(fakePlace('Beta'),  'Beta Star');

  let saved: SavedPlaces = await sp.loadSavedPlaces();
  assert.strictEqual(saved.favorites.length, 2, 'pre-condition: 2 favorites');

  const { alertFn, pressButton } = makeAlert();
  const handler = makeFavoriteLongPressHandler({
    removeFavorite: sp.removeFavorite,
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: (s) => { saved = s; },
    speak: () => {},
    alertFn,
  });

  const alphaFav = saved.favorites.find((f) => f.shortName === 'Alpha')!;
  handler(alphaFav);
  await pressButton('Remove Favorite');

  assert.strictEqual(saved.favorites.length, 1, 'one favorite should remain');
  assert.strictEqual(saved.favorites[0]?.shortName, 'Beta', 'Beta should survive');
  assert.ok(!saved.favorites.some((f) => f.shortName === 'Alpha'), 'Alpha should be gone');
});

test('confirming removal speaks the exact Rager quip from the production constant', async () => {
  await sp.addFavorite(fakePlace('Cafe'), 'My Cafe');
  const saved = await sp.loadSavedPlaces();

  const spokenLines: string[] = [];
  const { alertFn, pressButton } = makeAlert();
  const handler = makeFavoriteLongPressHandler({
    removeFavorite: sp.removeFavorite,
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: () => {},
    speak: (t) => spokenLines.push(t),
    alertFn,
  });

  handler(saved.favorites[0]!);
  await pressButton('Remove Favorite');

  assert.strictEqual(spokenLines.length, 1, 'exactly one quip should be spoken');
  assert.strictEqual(spokenLines[0], FAVORITE_REMOVE_QUIP);
});

test('cancelling the Alert leaves saved places unchanged and fires no quip', async () => {
  await sp.addFavorite(fakePlace('Gym'), 'My Gym');
  let saved = await sp.loadSavedPlaces();

  const spokenLines: string[] = [];
  const { alertFn, pressButton } = makeAlert();
  const handler = makeFavoriteLongPressHandler({
    removeFavorite: sp.removeFavorite,
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: (s) => { saved = s; },
    speak: (t) => spokenLines.push(t),
    alertFn,
  });

  handler(saved.favorites[0]!);
  await pressButton('Cancel');

  // Cancel has no onPress — nothing should have changed
  const afterCancel = await sp.loadSavedPlaces();
  assert.strictEqual(afterCancel.favorites.length, 1, 'favorite must still exist');
  assert.strictEqual(afterCancel.favorites[0]?.shortName, 'Gym');
  assert.strictEqual(spokenLines.length, 0, 'no quip on cancel');
});

test('removal is idempotent — removing an already-absent favorite does not throw', async () => {
  await sp.addFavorite(fakePlace('Park'), 'Park');
  await sp.removeFavorite('Park');
  await assert.doesNotReject(() => sp.removeFavorite('Park'));
  const d = await sp.loadSavedPlaces();
  assert.deepEqual(d.favorites, []);
});

test('removing one favorite does not disturb sibling favorites', async () => {
  await sp.addFavorite(fakePlace('A'), 'A');
  await sp.addFavorite(fakePlace('B'), 'B');
  await sp.addFavorite(fakePlace('C'), 'C');

  let saved = await sp.loadSavedPlaces();
  const spokenLines: string[] = [];
  const { alertFn, pressButton } = makeAlert();
  const handler = makeFavoriteLongPressHandler({
    removeFavorite: sp.removeFavorite,
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: (s) => { saved = s; },
    speak: (t) => spokenLines.push(t),
    alertFn,
  });

  handler(saved.favorites.find((f) => f.shortName === 'B')!);
  await pressButton('Remove Favorite');

  assert.strictEqual(saved.favorites.length, 2);
  const names = saved.favorites.map((f) => f.shortName).sort();
  assert.deepEqual(names, ['A', 'C']);
  assert.strictEqual(spokenLines[0], FAVORITE_REMOVE_QUIP);
});

test('Alert title uses the savedName, not the raw shortName', async () => {
  await sp.addFavorite(fakePlace('internal-id-42'), 'Coffee Shop');
  const saved = await sp.loadSavedPlaces();

  const { alertFn, getTitle } = makeAlert();
  const handler = makeFavoriteLongPressHandler({
    removeFavorite: sp.removeFavorite,
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: () => {},
    speak: () => {},
    alertFn,
  });

  handler(saved.favorites[0]!);
  assert.strictEqual(getTitle(), 'Coffee Shop', 'should show savedName, not shortName');
});

test('saved state handed to SavedChips after removal no longer contains the deleted shortName', async () => {
  await sp.addFavorite(fakePlace('Diner'), 'Late Night Diner');
  await sp.addFavorite(fakePlace('Pier'), 'The Pier');

  // `saved` stands in for the React state that RouteBottomSheet's SavedChips
  // renders (saved.favorites) — the setSaved snapshot IS the visible chip row.
  let saved: SavedPlaces = await sp.loadSavedPlaces();
  const { alertFn, pressButton } = makeAlert();
  const handler = makeFavoriteLongPressHandler({
    removeFavorite: sp.removeFavorite,
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: (s) => { saved = s; },
    speak: () => {},
    alertFn,
  });

  const before = saved;
  handler(saved.favorites.find((f) => f.shortName === 'Diner')!);
  await pressButton('Remove Favorite');

  assert.notStrictEqual(saved, before, 'setSaved must be called with a fresh snapshot');
  assert.ok(
    !saved.favorites.some((f) => f.shortName === 'Diner'),
    'ghost chip: deleted favorite still present in the state SavedChips renders',
  );
  assert.deepEqual(saved.favorites.map((f) => f.shortName), ['Pier']);
});

test('second long-press on the now-absent favorite is a safe no-op', async () => {
  await sp.addFavorite(fakePlace('Diner'), 'Late Night Diner');
  await sp.addFavorite(fakePlace('Pier'), 'The Pier');

  let saved: SavedPlaces = await sp.loadSavedPlaces();
  const spokenLines: string[] = [];
  const { alertFn, pressButton } = makeAlert();
  const handler = makeFavoriteLongPressHandler({
    removeFavorite: sp.removeFavorite,
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: (s) => { saved = s; },
    speak: (t) => spokenLines.push(t),
    alertFn,
  });

  const dinerFav = saved.favorites.find((f) => f.shortName === 'Diner')!;
  handler(dinerFav);
  await pressButton('Remove Favorite');
  assert.ok(!saved.favorites.some((f) => f.shortName === 'Diner'), 'Diner removed');

  // Second long-press on the stale reference (e.g. a lingering ghost chip):
  // confirming again must not throw and must not disturb remaining favorites.
  handler(dinerFav);
  await assert.doesNotReject(() => pressButton('Remove Favorite'));

  assert.deepEqual(
    saved.favorites.map((f) => f.shortName),
    ['Pier'],
    'remaining favorites untouched by the no-op removal',
  );
  const persisted = await sp.loadSavedPlaces();
  assert.deepEqual(persisted.favorites.map((f) => f.shortName), ['Pier']);
});

// ── production wiring (map.tsx) source-integrity checks ──────────────────────
// map.tsx defines its own inline onLongPressFavorite handler (it does not call
// the factory above), so verify the shipped removal path performs the same
// removeFavorite → loadSavedPlaces → setSaved refresh the behavioral tests cover.

const mapSource = readFileSync(path.join(__dirname, '..', 'app', 'map.tsx'), 'utf8');

function extractBlock(startMarker: string, windowChars: number): string {
  const idx = mapSource.indexOf(startMarker);
  assert.ok(idx >= 0, `map.tsx must contain "${startMarker}"`);
  return mapSource.slice(idx, idx + windowChars);
}

test('map.tsx native remove path refreshes saved state after removal (no ghost chip)', () => {
  const handlerBlock = extractBlock('onLongPressFavorite: (place) => {', 4000);
  const removeIdx = handlerBlock.indexOf("text: 'Remove Favorite'");
  assert.ok(removeIdx >= 0, 'native handler must offer Remove Favorite');
  const removeBlock = handlerBlock.slice(removeIdx, removeIdx + 800);

  const callRemove = removeBlock.indexOf('await removeFavorite(place.shortName)');
  const callLoad = removeBlock.indexOf('await loadSavedPlaces()');
  const callSet = removeBlock.indexOf('setSaved(updated)');
  assert.ok(callRemove >= 0, 'remove path must await removeFavorite(place.shortName)');
  assert.ok(callLoad > callRemove, 'must reload saved places AFTER removal');
  assert.ok(callSet > callLoad, 'must hand the fresh snapshot to setSaved AFTER reload');
});

test('map.tsx web action sheet remove path refreshes saved state after removal', () => {
  const webBlock = extractBlock('testID="web-chip-menu-remove"', 1400);
  const callRemove = webBlock.indexOf('await removeFavorite(target.place.shortName)');
  const callLoad = webBlock.indexOf('const updated = await loadSavedPlaces()');
  const callSet = webBlock.indexOf('setSaved(updated)');
  assert.ok(callRemove >= 0, 'web remove action must await removeFavorite for the selected chip');
  assert.ok(callLoad > callRemove, 'web remove action must reload saved places after removal');
  assert.ok(callSet > callLoad, 'web remove action must publish the fresh saved snapshot');
});

test('map.tsx web chip flow uses an in-app action sheet and styled rename modal', () => {
  const favoriteMenu = extractBlock('const webFavoriteMenu = useCallback(', 700);
  const rememberedMenu = extractBlock('const webRememberedMenu = useCallback(', 700);
  const actionSheet = extractBlock('{/* ── Web saved-place action sheet ── */}', 3600);

  assert.ok(favoriteMenu.includes("kind: 'favorite'"), 'favorite long-press must open the in-app menu');
  assert.ok(rememberedMenu.includes("kind: 'remembered'"), 'remembered long-press must open the in-app menu');
  assert.ok(actionSheet.includes('testID="web-chip-menu-rename"'), 'menu must offer Rename');
  assert.ok(actionSheet.includes('testID="web-chip-menu-remove"'), 'menu must offer Remove');
  assert.ok(actionSheet.includes('testID="web-chip-menu-cancel"'), 'menu must offer Cancel');
  assert.ok(actionSheet.includes('setRenameText(target.currentName)'), 'favorite rename must be pre-filled');
  assert.ok(
    actionSheet.includes('setRenameRememberedText(target.currentName)'),
    'remembered rename must be pre-filled',
  );
  assert.ok(!mapSource.includes('showPrompt('), 'chip flows must not use the browser prompt helper');
  assert.ok(!mapSource.includes('window.prompt'), 'map chip flows must not call window.prompt');
  assert.ok(!mapSource.includes('window.confirm'), 'map chip flows must not call window.confirm');
});

test('Alert title falls back to shortName when savedName is absent', async () => {
  // Simulate a legacy favorite stored without a savedName
  const legacyFav = { ...fakePlace('legacy-place') } as GeoPlace & { savedName?: string };
  // Bypass addFavorite to store without savedName
  const raw = JSON.stringify({
    home: null, work: null,
    favorites: [legacyFav],
    recents: [],
  });
  storage.store['road_rage_saved_places_v1'] = raw;

  const saved = await sp.loadSavedPlaces();
  const { alertFn, getTitle } = makeAlert();
  const handler = makeFavoriteLongPressHandler({
    removeFavorite: sp.removeFavorite,
    loadSavedPlaces: sp.loadSavedPlaces,
    setSaved: () => {},
    speak: () => {},
    alertFn,
  });

  handler(saved.favorites[0]!);
  assert.strictEqual(getTitle(), 'legacy-place', 'should fall back to shortName');
});

test('map.tsx favorite menu title derives from savedName with a shortName fallback', () => {
  // The production handler must derive currentName from savedName with a
  // shortName fallback…
  assert.ok(
    /const currentName = favPlace\.savedName \?\? place\.shortName;/.test(mapSource),
    'map.tsx must compute currentName = favPlace.savedName ?? place.shortName',
  );
  // …and pass exactly that as the Alert.alert title (not place.shortName).
  assert.ok(
    /Alert\.alert\(\s*currentName,\s*'What do you want to do with this favorite\?'/.test(mapSource),
    'map.tsx must pass currentName as the Alert.alert title for the favorite menu',
  );
});
