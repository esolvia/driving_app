/**
 * Quote of the Day (#quote-of-day) — pure quote-pool selection logic.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quotesFromTrips, isSameLocalDay, MAX_QUOTE_POOL } from '../lib/quoteOfDay';
import type { TripSummary } from '../lib/tripHistory';

const NOW = new Date(2026, 7, 14, 18, 0, 0); // Aug 14 2026, 6pm local

function trip(overrides: Partial<TripSummary>): TripSummary {
  return {
    id: Math.random().toString(36),
    date: NOW.toISOString(),
    destinationName: 'Somewhere',
    distanceMeters: 1000,
    durationSeconds: 600,
    rageScore: 10,
    rageLevel: 1 as TripSummary['rageLevel'],
    wrongTurns: 0,
    speedingEvents: 0,
    finalVerdict: 'fine',
    ...overrides,
  };
}

test('collects quotes from all of today\'s trips, newest first, deduped', () => {
  const trips = [
    trip({ date: new Date(2026, 7, 14, 17, 0).toISOString(), quotes: ['B', 'C'] }),
    trip({ date: new Date(2026, 7, 14, 9, 0).toISOString(), quotes: ['A', 'B'] }),
    trip({ date: new Date(2026, 7, 13, 9, 0).toISOString(), quotes: ['OLD'] }),
  ];
  assert.deepEqual(quotesFromTrips(trips, NOW), ['B', 'C', 'A']);
});

test('falls back to the most recent trip with quotes when today is empty', () => {
  const trips = [
    trip({ date: new Date(2026, 7, 13, 22, 0).toISOString(), quotes: ['LAST NIGHT'] }),
    trip({ date: new Date(2026, 7, 10, 9, 0).toISOString(), quotes: ['ANCIENT'] }),
  ];
  assert.deepEqual(quotesFromTrips(trips, NOW), ['LAST NIGHT']);
});

test('uses lastRagerQuote when a trip has no quotes array', () => {
  const trips = [trip({ lastRagerQuote: 'only line' })];
  assert.deepEqual(quotesFromTrips(trips, NOW), ['only line']);
});

test('returns empty when no trip has any quotes', () => {
  assert.deepEqual(quotesFromTrips([trip({}), trip({ quotes: [] })], NOW), []);
});

test('caps the pool at MAX_QUOTE_POOL', () => {
  const many = Array.from({ length: 80 }, (_, i) => `q${i}`);
  const trips = [trip({ quotes: many })];
  assert.equal(quotesFromTrips(trips, NOW).length, MAX_QUOTE_POOL);
});

test('isSameLocalDay respects local calendar boundaries', () => {
  assert.equal(isSameLocalDay(new Date(2026, 7, 14, 0, 1).toISOString(), NOW), true);
  assert.equal(isSameLocalDay(new Date(2026, 7, 13, 23, 59).toISOString(), NOW), false);
});
