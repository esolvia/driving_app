/**
 * Tests for getLastMoodNote in lib/tripHistory.ts.
 *
 * Confirms that:
 *  - Empty history returns null
 *  - Last trip without hadBadDay returns null
 *  - Last trip with hadBadDay: true returns a non-null context hint
 *  - The context hint mentions the destination name when available
 *  - The context hint uses a generic fallback for unknown destinations
 *  - hadBadDay: false explicitly returns null
 *  - Errors in storage are swallowed and return null
 *
 * Integration-style:
 *  - After saving a trip with hadBadDay: true, getLastMoodNote returns a
 *    non-null string — i.e. the value that drive-start passes to fireEvent
 *    as the greeting context.
 *  - After saving a trip with hadBadDay: false (or absent), getLastMoodNote
 *    returns null — fireEvent gets no bad-day context and the greeting stays
 *    silent about it.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  _setStorageForTesting,
  saveTripSummary,
  getLastMoodNote,
  type TripSummary,
} from '../lib/tripHistory.js';
import { enrichContextWithName } from '../lib/driverNameContext.js';

// ---------------------------------------------------------------------------
// In-memory storage stub
// ---------------------------------------------------------------------------

function makeMemStorage(): { getItem: (k: string) => Promise<string | null>; setItem: (k: string, v: string) => Promise<void> } {
  const store = new Map<string, string>();
  return {
    getItem: (k) => Promise.resolve(store.get(k) ?? null),
    setItem: (k, v) => { store.set(k, v); return Promise.resolve(); },
  };
}

function makeTripSummary(overrides: Partial<TripSummary> = {}): TripSummary {
  return {
    id: `trip-${Math.random().toString(36).slice(2)}`,
    date: new Date().toISOString(),
    destinationName: 'Whole Foods',
    distanceMeters: 5000,
    durationSeconds: 600,
    rageScore: 42,
    rageLevel: 2,
    wrongTurns: 1,
    speedingEvents: 0,
    finalVerdict: 'Mediocre but survivable.',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// Empty history
// ---------------------------------------------------------------------------

test('getLastMoodNote returns null when history is empty', async () => {
  _setStorageForTesting(makeMemStorage());
  const note = await getLastMoodNote();
  assert.strictEqual(note, null, 'empty history must return null');
});

// ---------------------------------------------------------------------------
// Last trip without bad day
// ---------------------------------------------------------------------------

test('getLastMoodNote returns null when last trip has no hadBadDay flag', async () => {
  _setStorageForTesting(makeMemStorage());
  await saveTripSummary(makeTripSummary({ hadBadDay: undefined }));
  const note = await getLastMoodNote();
  assert.strictEqual(note, null, 'missing hadBadDay must return null');
});

test('getLastMoodNote returns null when last trip has hadBadDay: false', async () => {
  _setStorageForTesting(makeMemStorage());
  await saveTripSummary(makeTripSummary({ hadBadDay: false }));
  const note = await getLastMoodNote();
  assert.strictEqual(note, null, 'hadBadDay: false must return null');
});

// ---------------------------------------------------------------------------
// Last trip WITH bad day
// ---------------------------------------------------------------------------

test('getLastMoodNote returns a non-null string when last trip has hadBadDay: true', async () => {
  _setStorageForTesting(makeMemStorage());
  await saveTripSummary(makeTripSummary({ hadBadDay: true, destinationName: 'Trader Joe\'s' }));
  const note = await getLastMoodNote();
  assert.ok(note !== null, 'hadBadDay: true must return a non-null context hint');
  assert.ok(typeof note === 'string' && note.length > 0, 'context hint must be a non-empty string');
});

test('getLastMoodNote context hint references the destination name', async () => {
  _setStorageForTesting(makeMemStorage());
  await saveTripSummary(makeTripSummary({ hadBadDay: true, destinationName: 'Target' }));
  const note = await getLastMoodNote();
  assert.ok(note !== null);
  assert.ok(note!.includes('Target'), `expected note to mention "Target", got: ${note}`);
});

test('getLastMoodNote uses generic fallback when destination is "Unknown destination"', async () => {
  _setStorageForTesting(makeMemStorage());
  await saveTripSummary(makeTripSummary({ hadBadDay: true, destinationName: 'Unknown destination' }));
  const note = await getLastMoodNote();
  assert.ok(note !== null);
  assert.ok(
    note!.includes('their last trip') && !note!.includes('Unknown destination'),
    `expected generic fallback, got: ${note}`,
  );
});

test('getLastMoodNote hint instructs AI to reference bad day with sympathy', async () => {
  _setStorageForTesting(makeMemStorage());
  await saveTripSummary(makeTripSummary({ hadBadDay: true, destinationName: 'CVS' }));
  const note = await getLastMoodNote();
  assert.ok(note !== null);
  // The hint must tell the AI to reference the bad day — not just be any string
  assert.ok(
    note!.toLowerCase().includes('bad day'),
    `hint must mention "bad day" so the AI knows the context, got: ${note}`,
  );
});

// ---------------------------------------------------------------------------
// Only the LAST trip matters — not an older one
// ---------------------------------------------------------------------------

test('getLastMoodNote returns null when last trip is fine but an older one had a bad day', async () => {
  _setStorageForTesting(makeMemStorage());
  // Save older bad-day trip first (will be index 1 after the second save)
  await saveTripSummary(makeTripSummary({ hadBadDay: true, destinationName: 'IKEA' }));
  // Save a more recent fine trip on top
  await saveTripSummary(makeTripSummary({ hadBadDay: false, destinationName: 'Starbucks' }));
  const note = await getLastMoodNote();
  assert.strictEqual(note, null, 'only the most recent trip should be checked');
});

test('getLastMoodNote returns non-null when last trip had a bad day even if older ones did not', async () => {
  _setStorageForTesting(makeMemStorage());
  // Older fine trip
  await saveTripSummary(makeTripSummary({ hadBadDay: false, destinationName: 'Gym' }));
  // Most recent bad-day trip
  await saveTripSummary(makeTripSummary({ hadBadDay: true, destinationName: 'Pharmacy' }));
  const note = await getLastMoodNote();
  assert.ok(note !== null, 'most recent trip had bad day — hint must fire');
  assert.ok(note!.includes('Pharmacy'), `expected "Pharmacy" in hint, got: ${note}`);
});

// ---------------------------------------------------------------------------
// Storage errors are swallowed
// ---------------------------------------------------------------------------

test('getLastMoodNote returns null when storage throws', async () => {
  _setStorageForTesting({
    getItem: () => Promise.reject(new Error('disk error')),
    setItem: () => Promise.resolve(),
  });
  const note = await getLastMoodNote();
  assert.strictEqual(note, null, 'storage errors must be swallowed and return null');
});

// ---------------------------------------------------------------------------
// Integration: saveTripSummary + getLastMoodNote pipeline
// (mirrors the drive-end → next drive-start path that feeds fireEvent)
// ---------------------------------------------------------------------------

test('integration: saving hadBadDay: true then reading produces the greeting note for fireEvent', async () => {
  _setStorageForTesting(makeMemStorage());

  // Simulate ending a trip where the driver activated Bad Day mode
  await saveTripSummary(makeTripSummary({
    hadBadDay: true,
    destinationName: 'Costco',
    rageScore: 60,
  }));

  // Simulate what drive-start does: read the note, pass it to fireEvent if non-null
  const driveStartNote = await getLastMoodNote();

  // The note must be non-null so fireEvent actually receives it as the greeting context
  assert.ok(driveStartNote !== null, 'drive-start note must be non-null so fireEvent fires with bad-day context');
  assert.ok(driveStartNote!.includes('Costco'), 'greeting context must reference the destination');
});

test('integration: saving hadBadDay: false means fireEvent receives no bad-day context', async () => {
  _setStorageForTesting(makeMemStorage());

  // Simulate ending a normal trip
  await saveTripSummary(makeTripSummary({
    hadBadDay: false,
    destinationName: 'Airport',
    rageScore: 10,
  }));

  // drive-start reads the note
  const driveStartNote = await getLastMoodNote();

  // null → the drive-start if-block skips → fireEvent is called WITHOUT the bad-day context
  assert.strictEqual(driveStartNote, null, 'no bad-day note means fireEvent fires a plain greeting, not a bad-day one');
});

// ---------------------------------------------------------------------------
// Task 171: enrichContextWithName preserves the mood note intact
//
// In map.tsx, fireEvent passes the driveStartNote through enrichContextWithName
// before sending it to the API.  The enrichment may append the driver name but
// must never truncate or overwrite the original mood note string.
// ---------------------------------------------------------------------------

test('enrichContextWithName preserves the full mood note when no driver name is set', async () => {
  _setStorageForTesting(makeMemStorage());
  await saveTripSummary(makeTripSummary({ hadBadDay: true, destinationName: 'Trader Joe\'s' }));
  const note = await getLastMoodNote();
  assert.ok(note !== null, 'precondition: note must be non-null');

  // Empty driverName → enrichment is a no-op
  const enriched = enrichContextWithName('', note!);
  assert.strictEqual(
    enriched,
    note,
    'with no driver name enrichContextWithName must return the mood note unchanged',
  );
});

test('enrichContextWithName appends the driver name without truncating the mood note', async () => {
  _setStorageForTesting(makeMemStorage());
  await saveTripSummary(makeTripSummary({ hadBadDay: true, destinationName: 'Target' }));
  const note = await getLastMoodNote();
  assert.ok(note !== null, 'precondition: note must be non-null');

  const enriched = enrichContextWithName('Karen', note!);
  assert.ok(
    typeof enriched === 'string',
    'enriched context must be a string',
  );
  // The full original mood note must be present — not truncated
  assert.ok(
    enriched!.includes(note!),
    `enriched context must contain the complete mood note.\nNote:     ${note}\nEnriched: ${enriched}`,
  );
  // The driver name must also be present (append, not override)
  assert.ok(
    enriched!.includes('Karen'),
    `enriched context must include the driver name.\nEnriched: ${enriched}`,
  );
});

test('enrichContextWithName with driver name places the mood note before the name suffix', async () => {
  _setStorageForTesting(makeMemStorage());
  await saveTripSummary(makeTripSummary({ hadBadDay: true, destinationName: 'Costco' }));
  const note = await getLastMoodNote();
  assert.ok(note !== null, 'precondition: note must be non-null');

  const enriched = enrichContextWithName('Dave', note!);
  assert.ok(enriched !== null && enriched !== undefined);
  const noteIdx = enriched!.indexOf(note!);
  const nameIdx = enriched!.indexOf('Dave');
  assert.ok(noteIdx >= 0, 'mood note must appear in enriched string');
  assert.ok(nameIdx > noteIdx, 'driver name suffix must come after the mood note, not before or instead of it');
});
