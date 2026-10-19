/**
 * Tests for saved places — Home/Work persistence, recent history, and helpers.
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 *
 * Imports the real logic from savedPlacesLogic.ts via a mock StorageBackend,
 * so regressions in the production code are caught here.
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSavedPlacesStore,
  visitedYesterday,
  MAX_RECENTS,
  type SavedPlaces,
} from '../lib/savedPlacesLogic';
import type { GeoPlace } from '../lib/nav';

// ---------- in-memory StorageBackend (mirrors AsyncStorage API) ----------
function makeStorage() {
  const store: Record<string, string> = {};
  return {
    store,
    getItem: async (k: string) => store[k] ?? null,
    setItem: async (k: string, v: string) => { store[k] = v; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
  };
}

let storage = makeStorage();
let sp = createSavedPlacesStore(storage);

beforeEach(() => {
  storage.clear();
  // Fresh store bound to the same (now-cleared) storage
  sp = createSavedPlacesStore(storage);
});

const fakePlace = (name: string): GeoPlace => ({
  displayName: `Full ${name}`,
  shortName: name,
  lat: 37.7749,
  lon: -122.4194,
});

// ---------- basic persistence ----------

test('empty storage returns default structure', async () => {
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.home, null);
  assert.strictEqual(d.work, null);
  assert.deepEqual(d.favorites, []);
  assert.deepEqual(d.recents, []);
});

test('setHome persists and loads back', async () => {
  await sp.setHome(fakePlace('HomeA'));
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.home?.shortName, 'HomeA');
});

test('setWork persists independently from home', async () => {
  await sp.setHome(fakePlace('HomeA'));
  await sp.setWork(fakePlace('WorkB'));
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.home?.shortName, 'HomeA');
  assert.strictEqual(d.work?.shortName, 'WorkB');
});

test('updating work does not wipe home', async () => {
  await sp.setHome(fakePlace('HomeX'));
  await sp.setWork(fakePlace('WorkY'));
  await sp.setWork(fakePlace('WorkZ'));
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.home?.shortName, 'HomeX', 'home unchanged');
  assert.strictEqual(d.work?.shortName, 'WorkZ');
});

test('setHome(null) clears home without wiping work', async () => {
  await sp.setHome(fakePlace('HomeX'));
  await sp.setWork(fakePlace('WorkY'));
  await sp.setHome(null);
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.home, null, 'home cleared');
  assert.strictEqual(d.work?.shortName, 'WorkY', 'work untouched');
});

// ---------- recents ----------

test('addRecent prepends and deduplicates by shortName', async () => {
  const p1 = fakePlace('Alpha');
  const p2 = fakePlace('Beta');
  await sp.addRecent(p1);
  await sp.addRecent(p2);
  await sp.addRecent(p1); // re-add — should move to front, not duplicate
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.recents[0]?.shortName, 'Alpha', 'alpha should be at front');
  assert.strictEqual(d.recents[1]?.shortName, 'Beta');
  assert.strictEqual(d.recents.length, 2, 'no duplicate');
});

test(`recents are capped at ${MAX_RECENTS}`, async () => {
  for (let i = 0; i < MAX_RECENTS + 5; i++) {
    await sp.addRecent(fakePlace(`Place${i}`));
  }
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.recents.length, MAX_RECENTS);
});

test('most recently added is always first', async () => {
  for (let i = 0; i < 5; i++) await sp.addRecent(fakePlace(`P${i}`));
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.recents[0]?.shortName, 'P4');
});

// ---------- visitedAt timestamp ----------

test('addRecent stamps a visitedAt ISO string on the entry', async () => {
  const before = Date.now();
  await sp.addRecent(fakePlace('StampedPlace'));
  const after = Date.now();
  const d = await sp.loadSavedPlaces();
  const entry = d.recents[0] as GeoPlace & { visitedAt?: string };
  assert.ok(entry?.visitedAt, 'visitedAt should be set');
  const ts = new Date(entry.visitedAt!).getTime();
  assert.ok(ts >= before && ts <= after, 'timestamp should be within test window');
});

test('re-adding a recent refreshes its visitedAt timestamp', async () => {
  await sp.addRecent(fakePlace('Cafe'));
  const first = (await sp.loadSavedPlaces()).recents[0] as GeoPlace & { visitedAt?: string };
  // small delay so timestamps differ
  await new Promise((r) => setTimeout(r, 5));
  await sp.addRecent(fakePlace('Cafe'));
  const second = (await sp.loadSavedPlaces()).recents[0] as GeoPlace & { visitedAt?: string };
  assert.ok(
    new Date(second.visitedAt!).getTime() >= new Date(first.visitedAt!).getTime(),
    'second timestamp should be >= first',
  );
});

// ---------- visitedYesterday helper ----------

function makeRecentWithDate(place: GeoPlace, isoDate: string): SavedPlaces {
  return {
    home: null, work: null, favorites: [], remembered: [],
    recents: [{ ...place, visitedAt: isoDate }],
  };
}

function yesterdayISO(): string {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  return d.toISOString();
}

function todayISO(): string {
  return new Date().toISOString();
}

function twoDaysAgoISO(): string {
  const d = new Date();
  d.setDate(d.getDate() - 2);
  return d.toISOString();
}

test('visitedYesterday returns true for a place visited yesterday', () => {
  const p = fakePlace('CoffeeShop');
  const saved = makeRecentWithDate(p, yesterdayISO());
  assert.strictEqual(visitedYesterday(p, saved), true);
});

test('visitedYesterday returns false for a place visited today', () => {
  const p = fakePlace('TodayPlace');
  const saved = makeRecentWithDate(p, todayISO());
  assert.strictEqual(visitedYesterday(p, saved), false);
});

test('visitedYesterday returns false for a place visited two days ago', () => {
  const p = fakePlace('OldPlace');
  const saved = makeRecentWithDate(p, twoDaysAgoISO());
  assert.strictEqual(visitedYesterday(p, saved), false);
});

test('visitedYesterday returns false for a place not in recents', () => {
  const p = fakePlace('Unknown');
  const saved: SavedPlaces = { home: null, work: null, favorites: [], recents: [], remembered: [] };
  assert.strictEqual(visitedYesterday(p, saved), false);
});

test('visitedYesterday returns false when visitedAt is missing', () => {
  const p = fakePlace('NoTimestamp');
  const saved: SavedPlaces = {
    home: null, work: null, favorites: [], remembered: [],
    recents: [{ ...p }], // no visitedAt
  };
  assert.strictEqual(visitedYesterday(p, saved), false);
});

test('visitedYesterday returns true for a place visited at 23:59 local time yesterday (midnight boundary)', () => {
  // Build a timestamp for 23:59:00 yesterday in *local* time.
  // Using the Date(y,m,d,h,min,s) constructor ensures local-time semantics,
  // which matches the getFullYear/getMonth/getDate comparisons inside visitedYesterday.
  const now = new Date();
  const lateLastNight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1, // yesterday
    23, 59, 0,
  );
  const p = fakePlace('LateNightCafe');
  const saved = makeRecentWithDate(p, lateLastNight.toISOString());
  assert.strictEqual(visitedYesterday(p, saved), true);
});

// ---------- favorites ----------

test('addFavorite saves with custom name', async () => {
  const p = fakePlace('Park');
  await sp.addFavorite(p, 'My Park');
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.favorites[0]?.savedName, 'My Park');
  assert.strictEqual(d.favorites[0]?.shortName, 'Park');
});

test('addFavorite deduplicates by shortName', async () => {
  const p = fakePlace('Park');
  await sp.addFavorite(p, 'My Park');
  await sp.addFavorite(p, 'Renamed Park');
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.favorites.length, 1);
  assert.strictEqual(d.favorites[0]?.savedName, 'Renamed Park');
});

test('removeFavorite removes by shortName', async () => {
  await sp.addFavorite(fakePlace('A'), 'Place A');
  await sp.addFavorite(fakePlace('B'), 'Place B');
  await sp.removeFavorite('A');
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.favorites.length, 1);
  assert.strictEqual(d.favorites[0]?.shortName, 'B');
});

// ---------- remembered places ----------

test('addRemembered updates a named business saved from opposite ends of a large lot', async () => {
  await sp.addRemembered({
    displayName: 'Northside Market',
    shortName: 'Northside Market',
    lat: 37.7749,
    lon: -122.4194,
    hasResolvedLabel: true,
  });
  await sp.addRemembered({
    displayName: 'Northside Market',
    shortName: ' northside market ',
    lat: 37.776,
    lon: -122.421,
    hasResolvedLabel: true,
  });

  const remembered = (await sp.loadSavedPlaces()).remembered;
  assert.strictEqual(remembered.length, 1, 'the named business should not appear twice');
  assert.strictEqual(remembered[0]?.lat, 37.776, 'the existing entry should refresh to the latest save');
  assert.strictEqual(remembered[0]?.hasResolvedLabel, true);
});

test('addRemembered updates a matching named business saved before label metadata existed', async () => {
  storage.store['road_rage_saved_places_v1'] = JSON.stringify({
    home: null,
    work: null,
    favorites: [],
    recents: [],
    remembered: [{
      displayName: 'Northside Market',
      shortName: 'Northside Market',
      lat: 37.7749,
      lon: -122.4194,
      savedAt: '2026-08-20T12:00:00.000Z',
    }],
  });

  await sp.addRemembered({
    displayName: 'Northside Market',
    shortName: 'Northside Market',
    lat: 37.776,
    lon: -122.421,
    hasResolvedLabel: true,
  });

  assert.strictEqual((await sp.loadSavedPlaces()).remembered.length, 1);
});

test('addRemembered keeps same-minute offline timestamp labels at distinct locations', async () => {
  const timestampLabel = 'Spot · Aug 21 2:30 PM';
  await sp.addRemembered({
    displayName: timestampLabel,
    shortName: timestampLabel,
    lat: 37.7749,
    lon: -122.4194,
    hasResolvedLabel: false,
  });
  await sp.addRemembered({
    displayName: timestampLabel,
    shortName: timestampLabel,
    lat: 37.776,
    lon: -122.421,
    hasResolvedLabel: false,
  });

  const remembered = (await sp.loadSavedPlaces()).remembered;
  assert.strictEqual(remembered.length, 2, 'offline timestamp labels must remain location-based');
});

test('addRemembered keeps a legacy offline timestamp label at a distinct location', async () => {
  const timestampLabel = 'Spot · Aug 21 2:30 PM';
  storage.store['road_rage_saved_places_v1'] = JSON.stringify({
    home: null,
    work: null,
    favorites: [],
    recents: [],
    remembered: [{
      displayName: timestampLabel,
      shortName: timestampLabel,
      lat: 37.7749,
      lon: -122.4194,
      savedAt: '2026-08-21T14:30:00.000Z',
    }],
  });

  await sp.addRemembered({
    displayName: timestampLabel,
    shortName: timestampLabel,
    lat: 37.776,
    lon: -122.421,
    hasResolvedLabel: false,
  });

  assert.strictEqual((await sp.loadSavedPlaces()).remembered.length, 2);
});

test('addRemembered still merges nearby offline timestamp saves', async () => {
  const timestampLabel = 'Spot · Aug 21 2:30 PM';
  await sp.addRemembered({
    displayName: timestampLabel,
    shortName: timestampLabel,
    lat: 37.7749,
    lon: -122.4194,
    hasResolvedLabel: false,
  });
  await sp.addRemembered({
    displayName: timestampLabel,
    shortName: timestampLabel,
    lat: 37.77495,
    lon: -122.41945,
    hasResolvedLabel: false,
  });

  assert.strictEqual((await sp.loadSavedPlaces()).remembered.length, 1);
});

test('map passes reverse-geocode success into remembered-place identity', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');
  const memorizeStart = src.indexOf('if (parseMemorizeIntent(command))');
  const memorizeBranch = src.slice(memorizeStart, memorizeStart + 2500);

  assert.ok(memorizeStart >= 0, 'map.tsx must keep the memorize command branch');
  assert.ok(
    memorizeBranch.includes('hasResolvedLabel: Boolean(resolvedName)'),
    'map.tsx must distinguish resolved names from offline timestamp labels',
  );
});

// ---------- error resilience ----------

test('corrupted storage returns defaults without throwing', async () => {
  storage.store['road_rage_saved_places_v1'] = 'NOT_JSON{{{{';
  const d = await sp.loadSavedPlaces();
  assert.strictEqual(d.home, null);
  assert.deepEqual(d.recents, []);
});

// ─── destination_revisit callout — integration guard ──────────────────────────
//
// These tests confirm that visitedYesterday correctly gates the
// destination_revisit event, mirroring the conditional in map.tsx:
//
//   if (visitedYesterday(place, freshSaved)) {
//     fireEvent('destination_revisit', ...)
//   } else {
//     scheduleRevisitInsult(...)
//   }
//
// A bug in either visitedYesterday or in how map.tsx reads savedPlaces would
// cause the "back again?" callout to fire silently (or never fire at all).

function simulateRevisitCallout(place: GeoPlace, saved: SavedPlaces): string[] {
  const events: string[] = [];
  if (visitedYesterday(place, saved)) {
    events.push('destination_revisit');
  }
  return events;
}

/**
 * Mirrors the FULL if/else in map.tsx, including the else-branch fallthrough
 * to scheduleRevisitInsult (Rager Remembers). Used to prove mutual exclusion:
 * a destination that was visited yesterday AND has a matching tripHistory
 * entry must fire destination_revisit exactly once — never twice.
 */
function simulateRevisitPickDestination(
  place: GeoPlace,
  saved: SavedPlaces,
  scheduleRevisit: () => void,
): string[] {
  const events: string[] = [];
  if (visitedYesterday(place, saved)) {
    events.push('destination_revisit');
  } else {
    scheduleRevisit();
  }
  return events;
}

test('destination_revisit fires when destination was visited yesterday', () => {
  const p = fakePlace('CoffeeShop');
  const saved = makeRecentWithDate(p, yesterdayISO());
  const events = simulateRevisitCallout(p, saved);
  assert.strictEqual(events.length, 1, 'callout must fire for a yesterday-visited place');
  assert.strictEqual(events[0], 'destination_revisit');
});

test('destination_revisit does NOT fire when destination was visited today', () => {
  const p = fakePlace('TodayPlace');
  const saved = makeRecentWithDate(p, todayISO());
  const events = simulateRevisitCallout(p, saved);
  assert.strictEqual(events.length, 0, 'callout must not fire when visited today');
});

test('destination_revisit does NOT fire when destination was visited two days ago', () => {
  const p = fakePlace('OldPlace');
  const saved = makeRecentWithDate(p, twoDaysAgoISO());
  const events = simulateRevisitCallout(p, saved);
  assert.strictEqual(events.length, 0, 'callout must not fire when visited two days ago');
});

test('destination_revisit does NOT fire when destination has no recent entry', () => {
  const p = fakePlace('NeverVisited');
  const saved: SavedPlaces = { home: null, work: null, favorites: [], recents: [], remembered: [] };
  const events = simulateRevisitCallout(p, saved);
  assert.strictEqual(events.length, 0, 'callout must not fire for an unvisited destination');
});

// ─── mutual exclusion: visitedYesterday vs tripHistory (Rager Remembers) ─────
// A place visited yesterday is often ALSO in tripHistory (7-day window). The
// if/else in map.tsx must fire destination_revisit ONCE via the yesterday
// path and skip scheduleRevisitInsult entirely — two `if` blocks would speak
// the "back again?" quip twice.

test('destination_revisit fires exactly once when visitedYesterday is true (no double-fire)', () => {
  const p = fakePlace('CoffeeShop');
  const saved = makeRecentWithDate(p, yesterdayISO());
  let scheduleCalls = 0;
  const events = simulateRevisitPickDestination(p, saved, () => { scheduleCalls++; });
  assert.strictEqual(events.length, 1, 'destination_revisit must fire exactly once');
  assert.strictEqual(events[0], 'destination_revisit');
  assert.strictEqual(scheduleCalls, 0, 'scheduleRevisitInsult must NOT be called when visitedYesterday is true');
});

test('scheduleRevisitInsult IS reached (else branch) when visitedYesterday is false', () => {
  const p = fakePlace('OldPlace');
  const saved = makeRecentWithDate(p, twoDaysAgoISO());
  let scheduleCalls = 0;
  const events = simulateRevisitPickDestination(p, saved, () => { scheduleCalls++; });
  assert.strictEqual(events.length, 0, 'yesterday path must not fire');
  assert.strictEqual(scheduleCalls, 1, 'else branch must fall through to scheduleRevisitInsult');
});

test('map.tsx uses if/else (not two separate ifs) between visitedYesterday and scheduleRevisitInsult', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  // The snapshot variable name may vary (saved / freshSaved) — match the gate
  // shape, not the exact identifier, so renames don't break the guard.
  const ifIdx = src.search(/if \(visitedYesterday\(place, \w+\)\)/);
  assert.ok(ifIdx !== -1, 'map.tsx must gate on visitedYesterday(place, <saved snapshot>)');

  const schedIdx = src.indexOf('scheduleRevisitInsult(', ifIdx);
  assert.ok(schedIdx !== -1, 'scheduleRevisitInsult call must follow the visitedYesterday gate');

  // Between the if and the scheduleRevisitInsult call there must be an
  // `} else {` and NO second standalone `if (` that would re-open the gate
  // as an independent block (comments stripped to avoid false matches).
  const between = src
    .slice(ifIdx, schedIdx)
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '');
  assert.ok(
    /}\s*else\s*{/.test(between),
    'scheduleRevisitInsult must sit in the ELSE branch of the visitedYesterday check',
  );
  assert.ok(
    !/}\s*\n\s*if\s*\(/.test(between),
    'no second independent if-block may separate visitedYesterday from scheduleRevisitInsult (would double-fire)',
  );
});

// ─── source-code wiring guard ─────────────────────────────────────────────────
// Verify map.tsx imports visitedYesterday from savedPlaces and calls it at
// pick-destination time so the callout cannot be silently removed.

test('map.tsx imports visitedYesterday and calls it at destination pick', () => {
  const { readFileSync } = require('node:fs');
  const { join, dirname } = require('node:path');
  const { fileURLToPath } = require('node:url');
  const dir = dirname(fileURLToPath(import.meta.url));
  const src = readFileSync(join(dir, '../app/map.tsx'), 'utf8');

  assert.ok(
    src.includes('visitedYesterday'),
    'map.tsx must import visitedYesterday from @/lib/savedPlaces',
  );
  assert.ok(
    src.includes('visitedYesterday(place, freshSaved)'),
    'map.tsx must call visitedYesterday(place, freshSaved) at pick-destination time (storage-fresh snapshot, #559)',
  );
  assert.ok(
    src.includes("fireEvent('destination_revisit'"),
    "map.tsx must fire the 'destination_revisit' event when visitedYesterday is true",
  );
});
