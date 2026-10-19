/**
 * rememberedPlaces.test.ts — "Places to Remember" store logic + the
 * "memorize this place" voice-intent wiring in map.tsx.
 *
 * The remembered list is saved by voice mid-drive ("Hey Buddy, memorize this
 * place") so the driver can pull up directions to that spot another day.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createSavedPlacesStore,
  parseRenameRememberedIntent,
  parseRenameByNameIntent,
  findRememberedMatches,
  type RememberedPlace,
  SAVED_PLACES_KEY,
  MAX_REMEMBERED,
  type SavedPlaces,
  type StorageBackend,
} from '../lib/savedPlacesLogic';
import type { GeoPlace } from '../lib/nav';

function fakeStorage(initial: Record<string, string> = {}): StorageBackend & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    async getItem(key) { return data[key] ?? null; },
    async setItem(key, value) { data[key] = value; },
  };
}

function spot(lat: number, lon: number, name = `Spot ${lat},${lon}`): GeoPlace {
  return { displayName: name, shortName: name, lat, lon };
}

describe('remembered places — rename', () => {
  test('SavedPlacesBar uses the full resolved name in a width-capped, tail-ellipsized remembered chip', () => {
    const barSrc = readFileSync(join(__dirname, '..', 'components', 'SavedPlacesBar.tsx'), 'utf8');
    const rememberedBlock = barSrc.slice(
      barSrc.indexOf('{/* Places to Remember'),
      barSrc.indexOf('{/* Recents'),
    );

    assert.match(rememberedBlock, /\{r\.displayName\}/, 'remembered chip must show the resolved place name');
    assert.match(rememberedBlock, /numberOfLines=\{1\}/, 'long remembered names must stay on one line');
    assert.match(rememberedBlock, /ellipsizeMode="tail"/, 'long remembered names must truncate with a trailing ellipsis');
    assert.match(barSrc, /chip:\s*\{[\s\S]*?maxWidth:\s*130/, 'chip width must be capped so the label can ellipsize');
  });

  test('renameRemembered updates both names by savedAt, preserving position', async () => {
    // Seed distinct savedAt stamps directly — two addRemembered calls in the
    // same millisecond would collide on savedAt in a test environment.
    const seeded: SavedPlaces = {
      home: null, work: null, favorites: [], recents: [],
      remembered: [
        { ...spot(40.2, -73.2, 'Second'), savedAt: '2026-08-10T12:01:00.000Z' },
        { ...spot(40.1, -73.1, 'First'), savedAt: '2026-08-10T12:00:00.000Z' },
      ],
    };
    const store = createSavedPlacesStore(fakeStorage({ [SAVED_PLACES_KEY]: JSON.stringify(seeded) }));
    const before = await store.loadSavedPlaces();
    const target = before.remembered[1]!; // "First", oldest
    await store.renameRemembered(target.savedAt, '  the taco truck  ');
    const { remembered } = await store.loadSavedPlaces();
    assert.equal(remembered.length, 2);
    assert.equal(remembered[1]!.shortName, 'the taco truck');
    assert.equal(remembered[1]!.displayName, 'the taco truck');
    assert.equal(remembered[1]!.savedAt, target.savedAt, 'savedAt identity must be preserved');
    assert.equal(remembered[0]!.shortName, 'Second', 'other entries untouched');
  });

  test('addRemembered preserves a long resolved display name for full detail views', async () => {
    const longName = "The Church of Jesus Christ of Latter-day Saints Visitors' Center";
    const store = createSavedPlacesStore(fakeStorage());
    await store.addRemembered({
      displayName: longName,
      shortName: 'Visitors Center',
      lat: 40.1,
      lon: -73.1,
    });

    const { remembered: [entry] } = await store.loadSavedPlaces();
    assert.equal(entry!.displayName, longName);
    assert.equal(entry!.shortName, 'Visitors Center');
  });

  test('renameRemembered ignores blank names and unknown savedAt stamps', async () => {
    const store = createSavedPlacesStore(fakeStorage());
    await store.addRemembered(spot(40.1, -73.1, 'First'));
    const { remembered: [entry] } = await store.loadSavedPlaces();
    await store.renameRemembered(entry!.savedAt, '   ');
    await store.renameRemembered('1999-01-01T00:00:00.000Z', 'ghost');
    const { remembered } = await store.loadSavedPlaces();
    assert.equal(remembered[0]!.shortName, 'First');
  });

  test('parseRenameRememberedIntent extracts the new name from natural follow-ups', () => {
    assert.equal(parseRenameRememberedIntent('call it the taco truck'), 'the taco truck');
    assert.equal(parseRenameRememberedIntent('Call that place the taco truck!'), 'the taco truck');
    assert.equal(parseRenameRememberedIntent('name it grandma\'s house'), "grandma's house");
    assert.equal(parseRenameRememberedIntent('rename that spot to Taco Truck'), 'Taco Truck');
    assert.equal(parseRenameRememberedIntent('name this one "Best Tacos"'), 'Best Tacos');
  });

  test('parseRenameRememberedIntent ignores non-rename chatter', () => {
    assert.equal(parseRenameRememberedIntent('call me Dave'), null, '"call me X" is the driver-name command');
    assert.equal(parseRenameRememberedIntent('take me to the taco truck'), null);
    assert.equal(parseRenameRememberedIntent('what do you call it'), null);
    assert.equal(parseRenameRememberedIntent('memorize this place'), null);
  });

  test('parseRenameByNameIntent extracts target and new name', () => {
    assert.deepEqual(parseRenameByNameIntent("rename the Tuesday spot to grandma's house"), {
      target: 'the Tuesday spot',
      newName: "grandma's house",
    });
    assert.deepEqual(parseRenameByNameIntent('Rename taco truck as Best Tacos!'), {
      target: 'taco truck',
      newName: 'Best Tacos',
    });
  });

  test('parseRenameByNameIntent leaves referent-only renames to the newest-spot path', () => {
    assert.equal(parseRenameByNameIntent('rename it to taco truck'), null);
    assert.equal(parseRenameByNameIntent('rename that spot to taco truck'), null);
    assert.equal(parseRenameByNameIntent('rename this one to taco truck'), null);
    assert.equal(parseRenameByNameIntent('call it the taco truck'), null, 'no "to" clause');
    assert.equal(parseRenameByNameIntent('take me to the taco truck'), null);
  });

  test('findRememberedMatches is fuzzy and case/article-insensitive', () => {
    const remembered: RememberedPlace[] = [
      { ...spot(40.1, -73.1, 'Spot · Aug 4 3:02 PM'), savedAt: 'a' },
      { ...spot(40.2, -73.2, 'The Taco Truck'), savedAt: 'b' },
      { ...spot(40.3, -73.3, 'Taco Stand'), savedAt: 'c' },
    ];
    assert.deepEqual(findRememberedMatches('taco truck', remembered).map((r) => r.savedAt), ['b']);
    assert.deepEqual(findRememberedMatches('THE TACO TRUCK!', remembered).map((r) => r.savedAt), ['b']);
    // Partial "taco" is ambiguous — both taco entries returned for clarification.
    assert.deepEqual(findRememberedMatches('taco', remembered).map((r) => r.savedAt), ['b', 'c']);
    assert.deepEqual(findRememberedMatches('Aug 4', remembered).map((r) => r.savedAt), ['a']);
    assert.deepEqual(findRememberedMatches('pizza palace', remembered), []);
  });

  test('map.tsx wires the targeted rename branch before the newest-spot path', () => {
    const mapSrc = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');
    const byName = mapSrc.indexOf('parseRenameByNameIntent(command)');
    const newest = mapSrc.indexOf('parseRenameRememberedIntent(command)');
    assert.ok(byName > 0, 'targeted rename branch missing');
    assert.ok(newest > 0, 'newest-spot rename branch missing');
    assert.ok(byName < newest, 'targeted rename must be checked before the newest-spot rename');
    assert.ok(mapSrc.includes('findRememberedMatches(renameByName.target'), 'fuzzy match not wired');
  });

  test('map.tsx wires the rename intent into runVoiceCommand and long-press', () => {
    const mapSrc = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');
    assert.ok(mapSrc.includes('parseRenameRememberedIntent(command)'), 'voice path must parse rename intent');
    assert.ok(mapSrc.includes('renameRemembered('), 'voice/long-press paths must call renameRemembered');
    assert.ok(mapSrc.includes('doRenameRemembered'), 'long-press on a remembered chip must offer Rename');
  });
});

describe('remembered places — store logic', () => {
  test('old AsyncStorage payloads without `remembered` hydrate with an empty list', async () => {
    const legacy = JSON.stringify({ home: null, work: null, favorites: [], recents: [] });
    const store = createSavedPlacesStore(fakeStorage({ [SAVED_PLACES_KEY]: legacy }));
    const loaded = await store.loadSavedPlaces();
    assert.deepEqual(loaded.remembered, [], 'missing remembered field must backfill to []');
  });

  test('addRemembered prepends newest-first and stamps savedAt', async () => {
    const store = createSavedPlacesStore(fakeStorage());
    await store.addRemembered(spot(40.1, -73.1, 'First'));
    await store.addRemembered(spot(40.2, -73.2, 'Second'));
    const { remembered } = await store.loadSavedPlaces();
    assert.equal(remembered.length, 2);
    assert.equal(remembered[0]!.shortName, 'Second');
    assert.ok(remembered[0]!.savedAt, 'entries must carry a savedAt stamp');
  });

  test('same physical spot saved twice dedupes; nearby-but-distinct spots both survive', async () => {
    const store = createSavedPlacesStore(fakeStorage());
    await store.addRemembered(spot(40.7128, -74.006, 'Spot · Aug 10 3:42 PM'));
    // Same label (same minute), clearly different location — must NOT overwrite.
    await store.addRemembered(spot(40.7301, -73.9925, 'Spot · Aug 10 3:42 PM'));
    // Re-save of the first physical location (within ~11 m) — must dedupe.
    await store.addRemembered(spot(40.71281, -74.00601, 'Spot · Aug 10 3:43 PM'));
    const { remembered } = await store.loadSavedPlaces();
    assert.equal(remembered.length, 2, 'label collision must not lose a distinct location');
    const lats = remembered.map((r) => Math.round(r.lat * 1000) / 1000).sort();
    assert.deepEqual(lats, [40.713, 40.73]);
  });

  test('removeRemembered removes by unique savedAt, not by (collidable) label', async () => {
    const store = createSavedPlacesStore(fakeStorage());
    await store.addRemembered(spot(40.1, -73.1, 'Spot · Aug 10 3:42 PM'));
    await new Promise((r) => setTimeout(r, 5));
    await store.addRemembered(spot(40.9, -73.9, 'Spot · Aug 10 3:42 PM'));
    const before = await store.loadSavedPlaces();
    assert.equal(before.remembered.length, 2);
    await store.removeRemembered(before.remembered[0]!.savedAt);
    const after = await store.loadSavedPlaces();
    assert.equal(after.remembered.length, 1);
    assert.equal(after.remembered[0]!.savedAt, before.remembered[1]!.savedAt);
  });

  test(`list is capped at MAX_REMEMBERED (${MAX_REMEMBERED})`, async () => {
    const store = createSavedPlacesStore(fakeStorage());
    for (let i = 0; i < MAX_REMEMBERED + 5; i++) {
      await store.addRemembered(spot(40 + i * 0.01, -73, `S${i}`));
    }
    const { remembered } = await store.loadSavedPlaces();
    assert.equal(remembered.length, MAX_REMEMBERED);
    assert.equal(remembered[0]!.shortName, `S${MAX_REMEMBERED + 4}`, 'newest entry survives the cap');
  });

  test('addRemembered propagates storage failures (caller must not confirm a failed save)', async () => {
    const broken: StorageBackend = {
      async getItem() { return null; },
      async setItem() { throw new Error('disk full'); },
    };
    const store = createSavedPlacesStore(broken);
    await assert.rejects(() => store.addRemembered(spot(40, -73)), /disk full/);
  });

  test('other store ops preserve the remembered list', async () => {
    const store = createSavedPlacesStore(fakeStorage());
    await store.addRemembered(spot(40.5, -73.5, 'Keeper'));
    await store.addFavorite(spot(41, -74, 'Fav'), 'Taco Spot');
    await store.addRecent(spot(42, -75, 'Rec'));
    const data: SavedPlaces = await store.loadSavedPlaces();
    assert.equal(data.remembered.length, 1);
    assert.equal(data.remembered[0]!.shortName, 'Keeper');
  });
});

describe('map.tsx — memorize-this-place voice intent wiring', () => {
  const mapSrc = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');
  const runVoiceStart = mapSrc.indexOf('const runVoiceCommand = useCallback');
  const runVoiceEnd = mapSrc.indexOf(
    '\n  /**\n   * Record a follow-up clip',
    runVoiceStart,
  );
  const runVoiceSrc = mapSrc.slice(runVoiceStart, runVoiceEnd);

  test('MEMORIZE_INTENT_RE matches natural save phrasings and skips ordinary chat', () => {
    const block = mapSrc.match(/const MEMORIZE_INTENT_RE[\s\S]*?\n\];/)?.[0];
    assert.ok(block, 'MEMORIZE_INTENT_RE not found in map.tsx');
    const res = [...block!.matchAll(/\/(.+)\/i/g)].map((m) => new RegExp(m[1]!, 'i'));
    assert.ok(res.length >= 2, 'expected at least two intent regexes');
    const matches = (t: string) => res.some((re) => re.test(t));
    // Should match
    for (const t of [
      'memorize this place',
      'remember this spot',
      'save this location',
      'hey remember this restaurant',
      'bookmark this place for me',
      'remember where we are',
    ]) assert.ok(matches(t), `should match: "${t}"`);
    // Should NOT hijack ordinary conversation
    for (const t of [
      'remember that restaurant I told you about',
      'do you remember my name',
      'I can never remember the words to this song',
      'save me some time and find a faster route',
    ]) assert.ok(!matches(t), `must not match: "${t}"`);
  });

  test('runVoiceCommand handles the memorize intent before falling through to chat', () => {
    assert.ok(runVoiceStart !== -1);
    assert.ok(runVoiceEnd > runVoiceStart);
    const memorizeIdx = runVoiceSrc.indexOf('parseMemorizeIntent');
    const chatIdx = runVoiceSrc.indexOf('streamChat');
    assert.ok(memorizeIdx !== -1, 'runVoiceCommand must check parseMemorizeIntent');
    assert.ok(chatIdx > memorizeIdx, 'memorize branch must run before the streamChat fallthrough');
    assert.ok(runVoiceSrc.includes('addRemembered('), 'memorize branch must persist via addRemembered');
  });

  test('a failed save is surfaced to the driver, not confirmed as success', () => {
    const tryIdx = runVoiceSrc.indexOf('await addRemembered');
    assert.ok(tryIdx !== -1);
    // The addRemembered call must sit inside its own try/catch that speaks a
    // failure line and returns — the generic outer catch would falsely imply
    // the save worked (it speaks an unrelated fallback quip).
    const window = runVoiceSrc.slice(Math.max(0, tryIdx - 200), tryIdx + 700);
    assert.ok(/try\s*\{[\s\S]*addRemembered/.test(window), 'addRemembered must be wrapped in try/catch');
    assert.ok(/catch[\s\S]*couldn'?t save/i.test(window), 'catch must tell the driver the save failed');
  });
});
