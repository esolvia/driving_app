/**
 * Regression coverage for the saved-trip → report-share path.
 * The report card can be opened after navigation unmounts, so its Bad Day line
 * must come from the persisted TripSummary rather than live map state.
 */
import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  _setStorageForTesting,
  loadTripHistory,
  saveTripSummary,
  type TripSummary,
} from '../lib/tripHistory';
import { buildTripReportShareText } from '../lib/tripReportShareText';

const store: Record<string, string> = {};
_setStorageForTesting({
  getItem: async (key) => store[key] ?? null,
  setItem: async (key, value) => { store[key] = value; },
});

beforeEach(() => {
  for (const key of Object.keys(store)) delete store[key];
});

function makeTrip(hadBadDay: boolean): TripSummary {
  return {
    id: `trip-${hadBadDay}`,
    date: '2026-01-01T12:00:00.000Z',
    destinationName: 'Library',
    distanceMeters: 2400,
    durationSeconds: 480,
    rageScore: 38,
    rageLevel: 2,
    wrongTurns: 1,
    speedingEvents: 0,
    finalVerdict: 'Mediocre but survivable.',
    hadBadDay,
  };
}

test('saved Bad Day trip keeps its Bad Day line in the report share text', async () => {
  await saveTripSummary(makeTrip(true));
  const [loadedTrip] = await loadTripHistory();

  assert.ok(loadedTrip, 'saved trip must be available after history reload');
  const shareText = buildTripReportShareText(loadedTrip);
  assert.match(
    shareText,
    /😤 Bad Day Mode was on — Rager went easy/,
    'a persisted hadBadDay=true must appear in the exported report text',
  );
});

test('saved normal trip omits the Bad Day line from report share text', async () => {
  await saveTripSummary(makeTrip(false));
  const [loadedTrip] = await loadTripHistory();

  assert.ok(loadedTrip, 'saved trip must be available after history reload');
  const shareText = buildTripReportShareText(loadedTrip);
  assert.doesNotMatch(
    shareText,
    /Bad Day Mode was on/,
    'a persisted hadBadDay=false must not appear in the exported report text',
  );
});