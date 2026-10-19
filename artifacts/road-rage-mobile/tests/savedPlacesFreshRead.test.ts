/**
 * Task #559 — the "back again?" callout must read the FRESHEST savedPlaces,
 * not the React `saved` state captured at session start.
 *
 * Scenario: driver picks destination A, completes the trip (addRecent stamped
 * visitedAt=today), then re-picks A in the same session. The `saved` React
 * state refreshes asynchronously after addRecent, so it may still hold the
 * session-start snapshot (visitedAt=yesterday) — making visitedYesterday()
 * return true when the driver was actually just there minutes ago (or, in the
 * inverse case, false when a fresh save should have made it true).
 *
 * Fix under test: map.tsx awaits a storage-fresh loadSavedPlaces() snapshot
 * (BEFORE addRecent stamps today) and passes THAT to visitedYesterday.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createSavedPlacesStore,
  visitedYesterday,
  DEFAULT_SAVED_PLACES,
  SAVED_PLACES_KEY,
  type SavedPlaces,
} from '../lib/savedPlacesLogic';
import type { GeoPlace } from '../lib/nav';

const dir = dirname(fileURLToPath(import.meta.url));

// ─── in-memory storage backend ───────────────────────────────────────────────

const store: Record<string, string> = {};
const backend = {
  getItem: async (k: string) => store[k] ?? null,
  setItem: async (k: string, v: string) => { store[k] = v; },
};

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
});

const placeA: GeoPlace = {
  lat: 40.7,
  lon: -74.0,
  shortName: 'Starbucks',
  displayName: 'Starbucks, 5th Ave',
} as GeoPlace;

const yesterdayIso = () => {
  const d = new Date();
  d.setDate(d.getDate() - 1);
  d.setHours(12, 0, 0, 0);
  return d.toISOString();
};

function seed(saved: SavedPlaces) {
  store[SAVED_PLACES_KEY] = JSON.stringify(saved);
}

// ─── behavior: fresh load reflects a same-session addRecent ─────────────────

test('same-session round trip: re-pick reads updated savedPlaces from storage', async () => {
  const { loadSavedPlaces, addRecent } = createSavedPlacesStore(backend);
  // Session started with A visited yesterday.
  seed({ ...DEFAULT_SAVED_PLACES, recents: [{ ...placeA, visitedAt: yesterdayIso() }] });
  const sessionStartState = await loadSavedPlaces(); // what React `saved` holds

  // First pick of the session: addRecent stamps visitedAt=today.
  await addRecent(placeA);

  // Re-pick in the same session. Stale React state still says "yesterday"…
  assert.strictEqual(
    visitedYesterday(placeA, sessionStartState),
    true,
    'stale session-start state still reports yesterday (this is the trap)',
  );
  // …but a storage-fresh load reflects the first trip's addRecent.
  const fresh = await loadSavedPlaces();
  assert.strictEqual(
    visitedYesterday(placeA, fresh),
    false,
    'fresh load must reflect the same-session addRecent (visited today, not yesterday)',
  );
  const entry = fresh.recents.find((r) => r.shortName === placeA.shortName);
  assert.ok(entry?.visitedAt, 'recents entry keeps a visitedAt stamp');
  assert.strictEqual(
    new Date(entry!.visitedAt!).toDateString(),
    new Date().toDateString(),
    'visitedAt was re-stamped to today by the same-session trip',
  );
});

test('fresh snapshot read BEFORE addRecent still sees a genuine yesterday visit', async () => {
  const { loadSavedPlaces, addRecent } = createSavedPlacesStore(backend);
  seed({ ...DEFAULT_SAVED_PLACES, recents: [{ ...placeA, visitedAt: yesterdayIso() }] });

  // Order matters: map.tsx must load the snapshot before addRecent stamps today,
  // or a genuine yesterday visit would never fire the callout.
  const freshBefore = await loadSavedPlaces();
  await addRecent(placeA);

  assert.strictEqual(
    visitedYesterday(placeA, freshBefore),
    true,
    'pre-addRecent snapshot must still report the yesterday visit',
  );
  const after = await loadSavedPlaces();
  assert.strictEqual(
    visitedYesterday(placeA, after),
    false,
    'post-addRecent load reports today (sanity: the stamp really happened)',
  );
});

test('loadSavedPlaces after addRecent reliably returns the persisted update', async () => {
  const { loadSavedPlaces, addRecent } = createSavedPlacesStore(backend);
  seed({ ...DEFAULT_SAVED_PLACES });
  await addRecent(placeA);
  // The loadSavedPlaces().then(setSaved) refresh path: once addRecent's
  // promise resolves, the persisted data is already committed, so the very
  // next load — with no delay — must include the new recent.
  const fresh = await loadSavedPlaces();
  assert.strictEqual(fresh.recents.length, 1);
  assert.strictEqual(fresh.recents[0].shortName, placeA.shortName);
});

// ─── source guards: map.tsx wiring ───────────────────────────────────────────

const mapSrc = () => readFileSync(join(dir, '../app/map.tsx'), 'utf8');

test('map.tsx passes a storage-fresh snapshot (not React state) to visitedYesterday', () => {
  const src = mapSrc();
  assert.match(
    src,
    /visitedYesterday\(place,\s*freshSaved\)/,
    'the "back again?" check must read the awaited freshSaved snapshot, not the `saved` React state',
  );
  assert.doesNotMatch(
    src,
    /visitedYesterday\(place,\s*saved\)/,
    'no visitedYesterday call may read the stale `saved` React state',
  );
});

test('map.tsx loads the fresh snapshot BEFORE addRecent stamps visitedAt=today', () => {
  const src = mapSrc();
  const freshIdx = src.indexOf('const freshSaved = await loadSavedPlaces()');
  const addRecentIdx = src.indexOf('addRecent(place).then(() =>');
  assert.ok(freshIdx !== -1, 'map.tsx must await a freshSaved snapshot');
  assert.ok(addRecentIdx !== -1, 'map.tsx must still refresh setSaved after addRecent');
  assert.ok(
    freshIdx < addRecentIdx,
    'freshSaved must be loaded before addRecent runs, or the yesterday stamp would be overwritten with today',
  );
});
