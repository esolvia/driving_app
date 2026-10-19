/**
 * Regression tests for the local five-minute hazard dismissal suppression.
 *
 * The server can return a just-dismissed hazard on its next polling response
 * while the DELETE is still propagating. The map must keep that pin hidden
 * until the local suppression window expires, then allow fresh server data
 * through again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

type Hazard = {
  id: string;
  kind: string;
  lat: number;
  lon: number;
  reports: number;
  createdAt: string;
};

const DISMISSAL_WINDOW_MS = 5 * 60 * 1000;

/**
 * Mirrors the filtering portion of map.tsx refreshHazards. Dependencies are
 * injected so the polling fetch can be mocked without loading React Native.
 */
function makeRefreshHazards(
  fetchNearbyHazards: (lat: number, lon: number) => Promise<Hazard[]>,
  setHazards: (hazards: Hazard[]) => void,
  suppressedHazardIds: Map<string, number>,
) {
  return async (lat: number, lon: number) => {
    const list = await fetchNearbyHazards(lat, lon);
    const now = Date.now();
    for (const [id, expiry] of suppressedHazardIds) {
      if (now >= expiry) suppressedHazardIds.delete(id);
    }
    setHazards(list.filter((hazard) => !suppressedHazardIds.has(hazard.id)));
  };
}

const dismissedHazard: Hazard = {
  id: 'dismissed-camera',
  kind: 'camera',
  lat: 40.7128,
  lon: -74.006,
  reports: 1,
  createdAt: '2026-08-20T12:00:00.000Z',
};

const otherHazard: Hazard = {
  id: 'still-active-police',
  kind: 'police',
  lat: 40.713,
  lon: -74.006,
  reports: 2,
  createdAt: '2026-08-20T12:01:00.000Z',
};

test('map.tsx filters suppressed IDs from refreshHazards and evicts them at five minutes', () => {
  const refreshStart = mapSrc.indexOf('const refreshHazards = useCallback');
  assert.ok(refreshStart !== -1, 'refreshHazards must exist in map.tsx');
  const refreshEnd = mapSrc.indexOf('[setHazards]', refreshStart);
  const refreshBody = mapSrc.slice(refreshStart, refreshEnd);

  assert.ok(
    refreshBody.includes('suppressedHazardIdsRef.current'),
    'refreshHazards must read the dismissed-hazard suppression map',
  );
  assert.ok(
    refreshBody.includes('!sup.has(h.id)'),
    'refreshHazards must exclude suppressed IDs before setHazards receives a poll result',
  );
  assert.ok(
    refreshBody.includes('!suppressedCells.has(cellKeyFor(h.lat, h.lon))'),
    'refreshHazards must also exclude hazards reported in a suppressed location cell',
  );
  assert.ok(
    refreshBody.includes('if (now >= exp) sup.delete(id);'),
    'refreshHazards must remove expired suppression entries',
  );
  assert.ok(
    mapSrc.includes('Date.now() + 5 * 60 * 1000'),
    'Gone must suppress the dismissed hazard for five minutes',
  );
});

test('a mocked poll cannot reinsert a dismissed hazard before its five-minute suppression expires', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });

  const suppressedHazardIds = new Map<string, number>([
    [dismissedHazard.id, Date.now() + DISMISSAL_WINDOW_MS],
  ]);
  const setHazardsCalls: Hazard[][] = [];
  const mockFetchNearbyHazards = async () => [dismissedHazard, otherHazard];
  const refreshHazards = makeRefreshHazards(
    mockFetchNearbyHazards,
    (hazards) => setHazardsCalls.push(hazards),
    suppressedHazardIds,
  );

  await refreshHazards(40.7128, -74.006);

  assert.equal(setHazardsCalls.length, 1, 'the mocked poll must update hazards once');
  assert.deepEqual(
    setHazardsCalls[0].map((hazard) => hazard.id),
    [otherHazard.id],
    'setHazards must not receive the previously dismissed hazard while its entry is live',
  );
  assert.ok(suppressedHazardIds.has(dismissedHazard.id), 'live suppression entry must remain for later polls');
});

test('a mocked poll can restore the dismissed hazard after five minutes elapse', async (t) => {
  t.mock.timers.enable({ apis: ['Date'] });

  const suppressedHazardIds = new Map<string, number>([
    [dismissedHazard.id, Date.now() + DISMISSAL_WINDOW_MS],
  ]);
  const setHazardsCalls: Hazard[][] = [];
  const mockFetchNearbyHazards = async () => [dismissedHazard, otherHazard];
  const refreshHazards = makeRefreshHazards(
    mockFetchNearbyHazards,
    (hazards) => setHazardsCalls.push(hazards),
    suppressedHazardIds,
  );

  await refreshHazards(40.7128, -74.006);
  t.mock.timers.tick(DISMISSAL_WINDOW_MS);
  await refreshHazards(40.7128, -74.006);

  assert.deepEqual(
    setHazardsCalls[1].map((hazard) => hazard.id),
    [dismissedHazard.id, otherHazard.id],
    'the dismissed hazard may return once its five-minute local suppression window has elapsed',
  );
  assert.ok(
    !suppressedHazardIds.has(dismissedHazard.id),
    'the expired suppression entry must be evicted so future polls remain visible',
  );
});
