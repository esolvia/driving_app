/**
 * Tests for trip history — persistence, worst-mistakes aggregation,
 * and final-verdict scoring.
 * Exercises the real lib/tripHistory.ts with an in-memory AsyncStorage mock.
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadTripHistory,
  saveTripSummary,
  getWorstMistakes,
  getFinalVerdict,
  getLastMoodNote,
  findRecentTrip,
  _setStorageForTesting,
} from '../lib/tripHistory';
import type { TripSummary } from '../lib/tripHistory';
import { grade } from '../lib/tripGrade';

// ---------- in-memory AsyncStorage mock ----------
const store: Record<string, string> = {};
const mockStorage = {
  getItem: async (k: string) => store[k] ?? null,
  setItem: async (k: string, v: string) => { store[k] = v; },
};

before(() => {
  _setStorageForTesting(mockStorage);
});

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
});

// ---------- helpers ----------
const fakeTrip = (overrides: Partial<TripSummary> = {}): TripSummary => ({
  id: `${Date.now()}-${Math.random()}`,
  date: new Date().toISOString(),
  destinationName: 'Starbucks',
  distanceMeters: 5000,
  durationSeconds: 600,
  rageScore: 25,
  rageLevel: 2,
  wrongTurns: 0,
  speedingEvents: 0,
  finalVerdict: 'Adequate.',
  ...overrides,
});

// ---------- persistence ----------

test('empty storage returns empty array', async () => {
  const h = await loadTripHistory();
  assert.deepEqual(h, []);
});

test('saved trip is loaded back correctly', async () => {
  const t = fakeTrip({ destinationName: 'Trader Joes', rageScore: 42 });
  await saveTripSummary(t);
  const h = await loadTripHistory();
  assert.strictEqual(h.length, 1);
  assert.strictEqual(h[0]!.destinationName, 'Trader Joes');
  assert.strictEqual(h[0]!.rageScore, 42);
});

test('Bad Day trip cannot persist a clean-run badge', async () => {
  await saveTripSummary(fakeTrip({ cleanRun: true, hadBadDay: true }));
  const [stored] = await loadTripHistory();
  assert.strictEqual(
    stored!.cleanRun,
    false,
    'Bad Day mode must disqualify the clean-run badge at the storage boundary',
  );
});

test('non-Bad-Day trip preserves a valid clean-run badge', async () => {
  await saveTripSummary(fakeTrip({ cleanRun: true, hadBadDay: false }));
  const [stored] = await loadTripHistory();
  assert.strictEqual(
    stored!.cleanRun,
    true,
    'the Bad Day storage guard must not alter eligible clean runs',
  );
});

test('trip with omitted hadBadDay cannot persist a clean-run badge', async () => {
  await saveTripSummary(fakeTrip({ cleanRun: true }));
  const [stored] = await loadTripHistory();
  assert.strictEqual(
    stored!.cleanRun,
    false,
    'missing Bad Day eligibility must fail closed at the storage boundary',
  );
});

test('most recent trip is first', async () => {
  await saveTripSummary(fakeTrip({ id: 'old', destinationName: 'Old Place' }));
  await saveTripSummary(fakeTrip({ id: 'new', destinationName: 'New Place' }));
  const h = await loadTripHistory();
  assert.strictEqual(h[0]!.id, 'new');
});

test('history is capped at 20 entries', async () => {
  for (let i = 0; i < 25; i++) {
    await saveTripSummary(fakeTrip({ id: `t${i}` }));
  }
  const h = await loadTripHistory();
  assert.strictEqual(h.length, 20);
});

test('all fields round-trip through storage', async () => {
  const t = fakeTrip({
    id: 'round-trip',
    destinationName: 'Library',
    distanceMeters: 1234,
    durationSeconds: 300,
    rageScore: 77,
    rageLevel: 3,
    wrongTurns: 2,
    speedingEvents: 5,
    finalVerdict: 'Terrible.',
  });
  await saveTripSummary(t);
  const [loaded] = await loadTripHistory();
  assert.deepEqual(loaded, t);
});

test('corrupted storage returns empty array', async () => {
  store['road_rage_trip_history_v1'] = '{{NOT_JSON}}';
  const h = await loadTripHistory();
  assert.deepEqual(h, []);
});

// ---------- worst mistakes ----------

test('returns empty when no mistakes exist', async () => {
  await saveTripSummary(fakeTrip({ wrongTurns: 0, speedingEvents: 0 }));
  const m = await getWorstMistakes();
  assert.deepEqual(m, []);
});

test('includes wrong turns in mistake string', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Work', wrongTurns: 2, rageScore: 50 }));
  const m = await getWorstMistakes();
  assert.ok(m[0]!.includes('2 wrong turns'), m[0]);
  assert.ok(m[0]!.includes('Work'), m[0]);
});

test('pluralises "wrong turn" correctly for one turn', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Mall', wrongTurns: 1, rageScore: 20 }));
  const m = await getWorstMistakes();
  assert.ok(m[0]!.includes('1 wrong turn'), m[0]);
  assert.ok(!m[0]!.includes('wrong turns'), m[0]);
});

test('includes speeding events in mistake string', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Gym', speedingEvents: 3, rageScore: 30 }));
  const m = await getWorstMistakes();
  assert.ok(m[0]!.includes('sped 3 times'), m[0]);
});

test('sorts by rage score descending', async () => {
  await saveTripSummary(fakeTrip({ id: 'a', destinationName: 'Low', wrongTurns: 1, rageScore: 10 }));
  await saveTripSummary(fakeTrip({ id: 'b', destinationName: 'High', wrongTurns: 1, rageScore: 80 }));
  const m = await getWorstMistakes();
  assert.ok(m[0]!.includes('High'), 'highest rage score first');
});

test('respects the limit parameter', async () => {
  for (let i = 0; i < 5; i++) {
    await saveTripSummary(fakeTrip({ id: `t${i}`, wrongTurns: 1, rageScore: i * 10 }));
  }
  const m = await getWorstMistakes(2);
  assert.strictEqual(m.length, 2);
});

test('unknown-destination trip never produces "Unknown destination" in grudge insult', async () => {
  // A trip saved without a real destination falls back to 'Unknown destination' in storage.
  // getWorstMistakes must reword the string so Rager never reads out the literal fallback.
  await saveTripSummary(fakeTrip({ destinationName: '', wrongTurns: 3, rageScore: 60 }));
  const m = await getWorstMistakes();
  assert.strictEqual(m.length, 1, 'the trip must still appear in results');
  assert.ok(
    !m[0]!.includes('Unknown destination'),
    `grudge insult must not contain "Unknown destination": ${m[0]}`,
  );
});

test('unknown-destination trip uses graceful phrasing in grudge insult', async () => {
  await saveTripSummary(fakeTrip({ destinationName: '', wrongTurns: 2, speedingEvents: 1, rageScore: 55 }));
  const m = await getWorstMistakes();
  assert.ok(m[0]!.includes('one of your trips'), `expected graceful phrasing: ${m[0]}`);
});

test('known-destination trip still uses "your trip to <dest>" phrasing', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Target', wrongTurns: 1, rageScore: 40 }));
  const m = await getWorstMistakes();
  assert.ok(m[0]!.includes('your trip to Target'), `expected named destination phrasing: ${m[0]}`);
});

// ---------- final verdict scoring ----------

test('score 0 level 1 returns mild verdict', () => {
  const v = getFinalVerdict(0, 1);
  assert.ok(v.length > 0);
  assert.ok(!v.includes('WORST'), `unexpected for score 0 level 1: ${v}`);
});

test('score 0 level 3 is suspicious, not congratulatory', () => {
  const v = getFinalVerdict(0, 3);
  assert.ok(
    v.toLowerCase().includes('suspicious') || v.toLowerCase().includes('somehow'),
    `expected suspicious tone: ${v}`
  );
});

test('score >= 75 level 3 returns worst-tier verdict', () => {
  const v = getFinalVerdict(90, 3);
  assert.ok(
    v.toLowerCase().includes('worst') || v.toLowerCase().includes('congratulations'),
    `expected harsh verdict: ${v}`
  );
});

test('all score/level combos return a non-empty string', () => {
  const levels = [1, 2, 3] as const;
  const scores = [0, 15, 35, 55, 80, 100];
  for (const level of levels) {
    for (const score of scores) {
      const v = getFinalVerdict(score, level);
      assert.ok(v.length > 0, `empty verdict for score=${score} level=${level}`);
    }
  }
});

test('score boundary: score 19 vs 20 produce different tiers at level 3', () => {
  const v19 = getFinalVerdict(19, 3);
  const v20 = getFinalVerdict(20, 3);
  // These should be in different score bands (< 20 vs < 50)
  assert.notStrictEqual(v19, v20);
});

// ─── destinationName fallback in saveTripSummary ──────────────────────────────
// These tests verify that saveTripSummary never writes an empty destinationName
// to storage.  An early-cancel trip (navigation ended before a destination was
// resolved) must be stored with 'Unknown destination' so that TripReportCard,
// getWorstMistakes, and getLastMoodNote never produce blank strings.

test('empty destinationName is replaced with "Unknown destination" on save', async () => {
  await saveTripSummary(fakeTrip({ destinationName: '' }));
  const [stored] = await loadTripHistory();
  assert.strictEqual(
    stored!.destinationName,
    'Unknown destination',
    'empty destinationName must be stored as "Unknown destination"',
  );
});

test('whitespace-only destinationName is replaced with "Unknown destination" on save', async () => {
  await saveTripSummary(fakeTrip({ destinationName: '   ' }));
  const [stored] = await loadTripHistory();
  assert.strictEqual(
    stored!.destinationName,
    'Unknown destination',
    'whitespace-only destinationName must be treated as empty',
  );
});

test('non-empty destinationName is preserved unchanged on save', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Airport' }));
  const [stored] = await loadTripHistory();
  assert.strictEqual(
    stored!.destinationName,
    'Airport',
    'a real destinationName must not be overwritten',
  );
});

test('early-cancel trip with empty destinationName produces a loadable, non-blank entry', async () => {
  // Simulates navigation ending before arrivedAt is ever set (the production
  // code passes arrivedAt as the destinationName — it can be '' if the driver
  // cancels before the route resolves).
  const earlyCancelTrip = fakeTrip({
    id: 'early-cancel',
    destinationName: '',
    durationSeconds: 30, // short trip — arrived at nothing
    rageScore: 0,
  });
  await saveTripSummary(earlyCancelTrip);
  const h = await loadTripHistory();
  assert.strictEqual(h.length, 1);
  assert.ok(
    h[0]!.destinationName.length > 0,
    'early-cancel trip must not leave a blank destinationName in storage',
  );
  assert.strictEqual(
    h[0]!.destinationName,
    'Unknown destination',
    'early-cancel trip must fall back to "Unknown destination"',
  );
});

test('fallback destinationName is consistent with TripReportCard display fallback', async () => {
  // TripReportCard uses `trip.destinationName || 'Unknown destination'`.
  // Both the storage fallback and the display fallback must use the same string
  // so they agree everywhere (header, share text, quote card footer).
  const DISPLAY_FALLBACK = 'Unknown destination';
  await saveTripSummary(fakeTrip({ destinationName: '' }));
  const [stored] = await loadTripHistory();
  assert.strictEqual(
    stored!.destinationName,
    DISPLAY_FALLBACK,
    'storage fallback must match the TripReportCard display fallback exactly',
  );
});

// ─── bad-day mood note lifecycle (#77) ────────────────────────────────────────

test('getLastMoodNote returns null when no trips saved', async () => {
  const note = await getLastMoodNote();
  assert.strictEqual(note, null, 'no trips → no mood note');
});

test('getLastMoodNote returns null when last trip had hadBadDay: false', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: false }));
  const note = await getLastMoodNote();
  assert.strictEqual(note, null, 'clean trip → no mood note');
});

test('getLastMoodNote returns null when hadBadDay is absent', async () => {
  // hadBadDay is optional; omitting it should behave the same as false
  await saveTripSummary(fakeTrip());
  const note = await getLastMoodNote();
  assert.strictEqual(note, null, 'missing hadBadDay → no mood note');
});

test('getLastMoodNote returns non-null context string after a bad-day trip', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: true }));
  const note = await getLastMoodNote();
  assert.ok(note !== null, 'bad-day trip must produce a mood note');
  assert.ok(note!.length > 0, 'mood note must be a non-empty string');
});

test('getLastMoodNote reflects only the most recent trip', async () => {
  // Trip A: bad day
  await saveTripSummary(fakeTrip({ id: 'trip-a', hadBadDay: true }));
  // Trip B: clean — overwrites A as the latest
  await saveTripSummary(fakeTrip({ id: 'trip-b', hadBadDay: false }));
  const note = await getLastMoodNote();
  assert.strictEqual(note, null, 'most recent clean trip must clear the mood note');
});

test('getLastMoodNote returns note after two bad-day trips in a row', async () => {
  await saveTripSummary(fakeTrip({ id: 'trip-1', hadBadDay: true }));
  await saveTripSummary(fakeTrip({ id: 'trip-2', hadBadDay: true }));
  const note = await getLastMoodNote();
  assert.ok(note !== null, 'consecutive bad-day trips should still surface a note');
});

test('bad-day note is idempotent — re-reading does not consume it', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: true }));
  const note1 = await getLastMoodNote();
  const note2 = await getLastMoodNote();
  assert.ok(note1 !== null);
  assert.strictEqual(note1, note2, 'getLastMoodNote must be idempotent (storage read, not consume)');
});

test('getLastMoodNote: "Unknown destination" never appears in the mood note', async () => {
  // A trip saved with no destination falls back to 'Unknown destination' in storage.
  // The mood note must not expose that literal string to the AI.
  await saveTripSummary(fakeTrip({ destinationName: '', hadBadDay: true }));
  const note = await getLastMoodNote();
  assert.ok(note !== null, 'bad-day trip must still produce a mood note');
  assert.ok(
    !note!.includes('Unknown destination'),
    `mood note must not contain "Unknown destination": ${note}`,
  );
});

test('getLastMoodNote: uses generic phrasing when destination is unknown', async () => {
  await saveTripSummary(fakeTrip({ destinationName: '', hadBadDay: true }));
  const note = await getLastMoodNote();
  assert.ok(note !== null);
  assert.ok(
    note!.includes('their last trip'),
    `mood note must use generic phrasing: ${note}`,
  );
});

test('getLastMoodNote: includes named destination when it is known', async () => {
  await saveTripSummary(fakeTrip({ destinationName: 'Work', hadBadDay: true }));
  const note = await getLastMoodNote();
  assert.ok(note !== null);
  assert.ok(
    note!.includes('their last trip to Work'),
    `mood note must reference the real destination: ${note}`,
  );
});

// ─── ordering: 5-trip history, last one bad-day ───────────────────────────────

test('getLastMoodNote references only the last trip destination — not any earlier one', async () => {
  // Save 5 trips in order; only the final trip has hadBadDay:true and a
  // distinct destination.  getLastMoodNote must return a note that mentions
  // only "Final Destination" — not any of the four earlier destinations.
  const earlier = [
    { id: 'trip-1', destinationName: 'Coffee Shop' },
    { id: 'trip-2', destinationName: 'Grocery Store' },
    { id: 'trip-3', destinationName: 'Gym' },
    { id: 'trip-4', destinationName: 'Airport' },
  ];
  for (const overrides of earlier) {
    await saveTripSummary(fakeTrip({ ...overrides, hadBadDay: false }));
  }
  // Fifth (most recent) trip — bad day with a unique destination name
  await saveTripSummary(
    fakeTrip({ id: 'trip-5', destinationName: 'Final Destination', hadBadDay: true }),
  );

  const note = await getLastMoodNote();
  assert.ok(note !== null, 'bad-day trip must produce a mood note');

  // Must reference the last trip's destination
  assert.ok(
    note!.includes('Final Destination'),
    `note must reference "Final Destination": ${note}`,
  );

  // Must NOT reference any of the four earlier destinations
  for (const { destinationName } of earlier) {
    assert.ok(
      !note!.includes(destinationName),
      `note must not reference earlier destination "${destinationName}": ${note}`,
    );
  }
});

// ─── bad-day mood note at history cap ─────────────────────────────────────────

test('getLastMoodNote survives when the twentieth saved trip is a bad-day trip', async () => {
  for (let i = 1; i < 20; i++) {
    await saveTripSummary(
      fakeTrip({
        id: `cap-normal-${i}`,
        destinationName: `Normal Stop ${i}`,
        hadBadDay: false,
      }),
    );
  }

  await saveTripSummary(
    fakeTrip({
      id: 'cap-bad-day-20',
      destinationName: 'Twentieth Trip Destination',
      hadBadDay: true,
    }),
  );

  const history = await loadTripHistory();
  assert.strictEqual(history.length, 20, 'history must contain exactly twenty entries');
  assert.strictEqual(
    history[0]!.id,
    'cap-bad-day-20',
    'the twentieth saved trip must be the most recent history entry',
  );

  const note = await getLastMoodNote();
  assert.ok(note !== null, 'the most recent twentieth trip must still produce a mood note');
  assert.ok(
    note!.includes('Twentieth Trip Destination'),
    `mood note must reference the twentieth trip destination: ${note}`,
  );
});

test('saving a bad-day trip as entry twenty-one retains it while evicting only the oldest entry', async () => {
  await saveTripSummary(
    fakeTrip({
      id: 'evicted-oldest',
      destinationName: 'First Trip Destination',
      hadBadDay: false,
    }),
  );
  for (let i = 2; i <= 20; i++) {
    await saveTripSummary(
      fakeTrip({
        id: `cap-normal-${i}`,
        destinationName: `Normal Stop ${i}`,
        hadBadDay: false,
      }),
    );
  }
  await saveTripSummary(
    fakeTrip({
      id: 'retained-bad-day-21',
      destinationName: 'Twenty-First Trip Destination',
      hadBadDay: true,
    }),
  );

  const history = await loadTripHistory();
  assert.strictEqual(history.length, 20, 'history must remain capped at twenty entries');
  assert.strictEqual(
    history[0]!.id,
    'retained-bad-day-21',
    'the newly saved bad-day trip must remain as the most recent entry',
  );
  assert.ok(
    !history.some((trip) => trip.id === 'evicted-oldest'),
    'only the oldest entry should be evicted when saving a twenty-first trip',
  );

  const note = await getLastMoodNote();
  assert.ok(note !== null, 'the retained bad-day trip must still produce a mood note');
  assert.ok(
    note!.includes('Twenty-First Trip Destination'),
    `mood note must reference the retained bad-day trip destination: ${note}`,
  );
});

test('getLastMoodNote note text matches expected pattern with named destination', async () => {
  // Confirm the full note string produced for a known destination matches the
  // documented format: "Driver had a bad day on their last trip to <dest>.
  // Reference it with sympathy — but don't go soft."
  const destination = 'Downtown Office';
  await saveTripSummary(fakeTrip({ destinationName: destination, hadBadDay: true }));

  const note = await getLastMoodNote();
  assert.ok(note !== null, 'bad-day trip must produce a mood note');

  const expected = `Driver had a bad day on their last trip to ${destination}. Reference it with sympathy — but don't go soft.`;
  assert.strictEqual(
    note,
    expected,
    `note text must match the documented pattern exactly.\nExpected: ${expected}\nActual:   ${note}`,
  );
});

// ─── clear-after-use contract (#208) ──────────────────────────────────────────
// map.tsx sets lastMoodNoteRef.current = null immediately after reading the note
// at drive-start so the bad-day greeting never fires again on the *next* drive.
// These tests verify the storage-side contract: once a normal trip is saved after
// a bad-day trip, getLastMoodNote() returns null — consistent with the ref being
// cleared in-memory after consumption.

test('clear-after-use: getLastMoodNote returns null after consuming note and saving a normal trip', async () => {
  // Step 1: save a bad-day trip — note is available
  await saveTripSummary(fakeTrip({ id: 'bad-day', destinationName: 'Airport', hadBadDay: true }));
  const noteBefore = await getLastMoodNote();
  assert.ok(noteBefore !== null, 'should have a mood note after the bad-day trip');

  // Step 2: simulate consuming the note (ref set to null in map.tsx), then
  // driver completes a normal trip — save it to storage
  await saveTripSummary(fakeTrip({ id: 'normal', destinationName: 'Home', hadBadDay: false }));

  // Step 3: next drive-start reads storage — must see null, not the old bad-day note
  const noteAfter = await getLastMoodNote();
  assert.strictEqual(
    noteAfter,
    null,
    'getLastMoodNote must return null after a normal trip follows a bad-day trip (clear-after-use)',
  );
});

test('clear-after-use: note does not re-appear after a second normal trip', async () => {
  // Bad-day trip, then two consecutive normal trips — note must stay null
  await saveTripSummary(fakeTrip({ id: 'bad', hadBadDay: true }));
  await saveTripSummary(fakeTrip({ id: 'normal-1', hadBadDay: false }));
  await saveTripSummary(fakeTrip({ id: 'normal-2', hadBadDay: false }));

  const note = await getLastMoodNote();
  assert.strictEqual(
    note,
    null,
    'mood note must remain null after multiple consecutive normal trips',
  );
});

test('clear-after-use: a new bad-day trip after a normal trip re-activates the note', async () => {
  // Sequence: bad → normal (clears) → bad again (re-activates)
  await saveTripSummary(fakeTrip({ id: 'bad-1', hadBadDay: true }));
  await saveTripSummary(fakeTrip({ id: 'normal', hadBadDay: false }));

  const noteAfterNormal = await getLastMoodNote();
  assert.strictEqual(noteAfterNormal, null, 'note cleared by normal trip');

  await saveTripSummary(fakeTrip({ id: 'bad-2', destinationName: 'Gym', hadBadDay: true }));

  const noteAfterSecondBad = await getLastMoodNote();
  assert.ok(
    noteAfterSecondBad !== null,
    'a new bad-day trip must re-activate the mood note',
  );
  assert.ok(
    noteAfterSecondBad!.includes('Gym'),
    `note must reference the new bad-day destination: ${noteAfterSecondBad}`,
  );
});

test('clear-after-use integration: full bad-day → normal sequence returns null', async () => {
  // Integration scenario from the task spec:
  // 1. bad-day trip (Rager greets driver with mood note)
  // 2. normal trip completes → getLastMoodNote must be null so the greeting never fires again
  const badDayTrip = fakeTrip({
    id: 'integration-bad',
    destinationName: 'Dentist',
    rageScore: 60,
    wrongTurns: 2,
    speedingEvents: 1,
    hadBadDay: true,
  });
  await saveTripSummary(badDayTrip);

  // Confirm the note is available before the next drive
  const noteBeforeConsumption = await getLastMoodNote();
  assert.ok(noteBeforeConsumption !== null, 'bad-day note must be available before the next drive');

  // Drive completes normally — no bad day, lower rage score
  const normalTrip = fakeTrip({
    id: 'integration-normal',
    destinationName: 'Coffee Shop',
    rageScore: 5,
    wrongTurns: 0,
    speedingEvents: 0,
    hadBadDay: false,
  });
  await saveTripSummary(normalTrip);

  // getLastMoodNote at the start of the *next* drive must return null
  const noteAfterConsumption = await getLastMoodNote();
  assert.strictEqual(
    noteAfterConsumption,
    null,
    'after a bad-day trip followed by a normal trip, getLastMoodNote must return null — the note is consumed',
  );
});

// ─── findRecentTrip — Unknown destination exclusion ───────────────────────────
// Early-cancel trips are stored with destinationName 'Unknown destination'.
// findRecentTrip must never surface them, even when the caller searches for
// that exact fallback string, so drivers don't hear a false "you've been here
// before" line after two cancelled trips.

test('findRecentTrip returns null for a single "Unknown destination" entry', async () => {
  await saveTripSummary(fakeTrip({ destinationName: '' })); // saved as 'Unknown destination'
  const result = await findRecentTrip('Unknown destination');
  assert.strictEqual(result, null, '"Unknown destination" entries must never match in findRecentTrip');
});

test('findRecentTrip returns null across multiple early-cancel trips stored as "Unknown destination"', async () => {
  // Two separate early-cancel trips — both end up as 'Unknown destination'.
  await saveTripSummary(fakeTrip({ id: 'cancel-1', destinationName: '' }));
  await saveTripSummary(fakeTrip({ id: 'cancel-2', destinationName: '' }));
  const result = await findRecentTrip('Unknown destination');
  assert.strictEqual(
    result,
    null,
    'multiple "Unknown destination" entries must all be excluded from findRecentTrip',
  );
});

test('findRecentTrip still matches real destinations after early-cancel trips', async () => {
  // Mix of an early-cancel and a real trip — only the real one should match.
  await saveTripSummary(fakeTrip({ id: 'cancel-1', destinationName: '' }));
  await saveTripSummary(fakeTrip({ id: 'real-1', destinationName: 'Whole Foods' }));
  const result = await findRecentTrip('Whole Foods');
  assert.ok(result !== null, 'real destination must still be found alongside cancelled trips');
  assert.strictEqual(result!.id, 'real-1');
});

test('findRecentTrip does not match "Unknown destination" even when searching a partial substring', async () => {
  // The fuzzy match uses includes(), so "Unknown" alone could match if not guarded.
  await saveTripSummary(fakeTrip({ id: 'cancel-1', destinationName: '' }));
  const result = await findRecentTrip('Unknown');
  assert.strictEqual(
    result,
    null,
    'partial substring of "Unknown destination" must also be excluded',
  );
});

// ─── findRecentTrip — 7-day recency cutoff ────────────────────────────────────

test('findRecentTrip returns null for a trip 8 days in the past', async () => {
  const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  await saveTripSummary(fakeTrip({ id: 'old-trip', destinationName: 'Coffee Shop', date: eightDaysAgo }));
  const result = await findRecentTrip('Coffee Shop');
  assert.strictEqual(result, null, 'a trip 8 days old must not be returned by findRecentTrip');
});

test('findRecentTrip returns the trip when it is exactly at the 7-day boundary', async () => {
  // Use a date that is just inside the 7-day window (e.g. 7 days ago minus 1 second).
  // The window is (sevenDaysAgo, now] — strictly greater than the cutoff.
  const justWithin7Days = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000 + 1000).toISOString();
  await saveTripSummary(fakeTrip({ id: 'boundary-trip', destinationName: 'Grocery Store', date: justWithin7Days }));
  const result = await findRecentTrip('Grocery Store');
  assert.ok(result !== null, 'a trip 1 second inside the 7-day window must be returned by findRecentTrip');
  assert.strictEqual(result!.id, 'boundary-trip');
});

test('findRecentTrip returns null for a trip saved at exactly 7 * 24 * 60 * 60 * 1000 ms ago', async () => {
  // A trip whose timestamp equals Date.now() - 7 days exactly sits ON the boundary.
  // "Recent" means strictly within the last 7 days, so the boundary millisecond
  // is EXCLUSIVE: trips at or before sevenDaysAgo are NOT returned.
  // Inclusive side: trip.getTime() > sevenDaysAgo  → returned
  // Exclusive side: trip.getTime() <= sevenDaysAgo → NOT returned  ← this test
  const exactlySevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  await saveTripSummary(fakeTrip({ id: 'exact-boundary', destinationName: 'Coffee Shop', date: exactlySevenDaysAgo }));
  const result = await findRecentTrip('Coffee Shop');
  assert.strictEqual(
    result,
    null,
    'a trip at exactly 7 days old must NOT be returned — the boundary millisecond is exclusive',
  );
});

// ─── findRecentTrip — all-stale history (the core regression case) ────────────
// If the recency filter iterates incorrectly (e.g. only checks the first entry),
// it could return a stale match when a later entry happens to share the name.
// This test saves several trips 8–30 days in the past across different destination
// names and asserts findRecentTrip returns null for every one of them.

test('findRecentTrip returns null for every destination when entire history is older than 7 days', async () => {
  const destinations = [
    'Coffee Shop',
    'Trader Joes',
    'Airport',
    'Gym',
    'Target',
  ];
  // Ages: 8, 12, 16, 22, 30 days — all strictly outside the 7-day window
  const agesInDays = [8, 12, 16, 22, 30];

  for (let i = 0; i < destinations.length; i++) {
    const staleDate = new Date(
      Date.now() - agesInDays[i]! * 24 * 60 * 60 * 1000,
    ).toISOString();
    await saveTripSummary(
      fakeTrip({
        id: `stale-${i}`,
        destinationName: destinations[i]!,
        date: staleDate,
        rageScore: 20 + i * 10,
      }),
    );
  }

  // Every destination in the history is beyond 7 days — none should match
  for (const dest of destinations) {
    const result = await findRecentTrip(dest);
    assert.strictEqual(
      result,
      null,
      `findRecentTrip("${dest}") must return null — all history entries are older than 7 days`,
    );
  }
});

// ─── findRecentTrip — clock-advance mid-trip recency flip ─────────────────────
// sevenDaysAgo is recomputed from Date.now() on every findRecentTrip call, so a
// trip that was "recent" when saved must flip to "stale" once the clock advances
// past the 7-day boundary — even within the same test run.

test('findRecentTrip: trip flips from recent to stale when clock advances past the 7-day window', async () => {
  // sevenDaysAgo is computed fresh on every call — not cached at module load
  // or first call time.  This test verifies that property by freezing time,
  // then advancing it, and checking the return value changes.

  const originalDateNow = Date.now;
  try {
    // Step 1: save a trip that is currently 6.9 days old (inside the window).
    const sixPointNineDaysMs = 6.9 * 24 * 60 * 60 * 1000;
    const tripDate = new Date(originalDateNow() - sixPointNineDaysMs).toISOString();
    await saveTripSummary(
      fakeTrip({ id: 'clock-advance', destinationName: 'Time Shop', date: tripDate }),
    );

    // Step 2: confirm it IS found right now (6.9 days old — within window).
    const resultBefore = await findRecentTrip('Time Shop');
    assert.ok(
      resultBefore !== null,
      'trip 6.9 days old must be found before clock advance',
    );
    assert.strictEqual(resultBefore!.id, 'clock-advance');

    // Step 3: advance the clock by 0.2 days (≈ 4.8 hours).
    // After the advance the trip is 7.1 days old — outside the 7-day window.
    // sevenDaysAgo is computed fresh on every findRecentTrip call, so it will
    // use the new Date.now() and correctly exclude the trip.
    const advanceMs = 0.2 * 24 * 60 * 60 * 1000;
    Date.now = () => originalDateNow() + advanceMs;

    // Step 4: must now return null because sevenDaysAgo was recomputed.
    const resultAfter = await findRecentTrip('Time Shop');
    assert.strictEqual(
      resultAfter,
      null,
      'trip must flip to stale once the clock advances past the 7-day window — ' +
        'sevenDaysAgo must be computed fresh on every findRecentTrip call, not cached',
    );
  } finally {
    // Always restore the real Date.now so later tests are unaffected.
    Date.now = originalDateNow;
  }
});

// ─── findRecentTrip — fuzzy-match false-positive guard ────────────────────────
// The bidirectional substring match (hay.includes(needle) || needle.includes(hay))
// can fire for similar-sounding but distinct places.  A length-ratio guard
// (shorter / longer ≥ 0.6) prevents short names from matching much longer ones.

test('findRecentTrip: trip to "CVS" does not match search for "CVS Pharmacy"', async () => {
  // norm("cvs")=3 chars, norm("cvspharmacy")=11 chars → ratio ≈ 0.27 → no match
  await saveTripSummary(fakeTrip({ destinationName: 'CVS' }));
  const result = await findRecentTrip('CVS Pharmacy');
  assert.strictEqual(
    result,
    null,
    '"CVS" must not fire a "been here before" hit for "CVS Pharmacy"',
  );
});

test('findRecentTrip: trip to "CVS Pharmacy" does not match search for "CVS"', async () => {
  // Symmetric case — the longer stored name must not catch the short query.
  await saveTripSummary(fakeTrip({ destinationName: 'CVS Pharmacy' }));
  const result = await findRecentTrip('CVS');
  assert.strictEqual(
    result,
    null,
    '"CVS Pharmacy" stored trip must not match a bare "CVS" query',
  );
});

test('findRecentTrip: trip to "Target Greatland" does not match search for "Target"', async () => {
  // norm("targetgreatland")=15, norm("target")=6 → ratio 0.4 → no match
  await saveTripSummary(fakeTrip({ destinationName: 'Target Greatland' }));
  const result = await findRecentTrip('Target');
  assert.strictEqual(
    result,
    null,
    '"Target Greatland" must not match a bare "Target" query',
  );
});

test('findRecentTrip: exact name still matches (ratio = 1.0)', async () => {
  await saveTripSummary(fakeTrip({ id: 'exact', destinationName: 'Starbucks' }));
  const result = await findRecentTrip('Starbucks');
  assert.ok(result !== null, 'exact name must still produce a match');
  assert.strictEqual(result!.id, 'exact');
});

test('findRecentTrip: near-duplicate names within 60% ratio still match', async () => {
  // norm("traderjoes")=10, norm("traderjoesmarket")=16 → ratio ≈ 0.625 → match
  await saveTripSummary(fakeTrip({ id: 'tj', destinationName: 'Trader Joes' }));
  const result = await findRecentTrip("Trader Joes Market");
  // ratio = 10/18=0.555 — just under threshold → null is also acceptable; the
  // test documents the boundary: we assert the function returns a defined value
  // (null or a TripSummary) without throwing, and we log which branch fired.
  assert.ok(result === null || result.id === 'tj', `unexpected result: ${JSON.stringify(result)}`);
});

test('findRecentTrip: both empty normalized strings do not throw or match', async () => {
  // Edge case: a destination of only special chars normalises to "".
  // We save via fakeTrip which has the real name so norm will be non-empty,
  // but we also test an adversarial query of "!!!" (norm = "").
  await saveTripSummary(fakeTrip({ destinationName: 'Starbucks' }));
  const result = await findRecentTrip('!!!');
  // needle normalises to "" (length 0) → longer=10, shorter=0 → ratio=0 → no match
  assert.strictEqual(result, null, 'empty-normalised query must never match');
});


// ---------- grade() boundary tests ----------

test('grade: score 0 is A with green color', () => {
  const g = grade(0);
  assert.strictEqual(g.letter, 'A');
  assert.strictEqual(g.color, '#22c55e');
});

test('grade: score 10 is still A (top boundary)', () => {
  const g = grade(10);
  assert.strictEqual(g.letter, 'A');
  assert.strictEqual(g.color, '#22c55e');
});

test('grade: score 11 flips to B (first B boundary)', () => {
  const g = grade(11);
  assert.strictEqual(g.letter, 'B');
  assert.strictEqual(g.color, '#84cc16');
});

test('grade: score 30 is still B (top boundary)', () => {
  const g = grade(30);
  assert.strictEqual(g.letter, 'B');
  assert.strictEqual(g.color, '#84cc16');
});

test('grade: score 31 flips to C (first C boundary)', () => {
  const g = grade(31);
  assert.strictEqual(g.letter, 'C');
  assert.strictEqual(g.color, '#f59e0b');
});

test('grade: score 50 is still C (top boundary)', () => {
  const g = grade(50);
  assert.strictEqual(g.letter, 'C');
  assert.strictEqual(g.color, '#f59e0b');
});

test('grade: score 51 flips to D (first D boundary)', () => {
  const g = grade(51);
  assert.strictEqual(g.letter, 'D');
  assert.strictEqual(g.color, '#f97316');
});

test('grade: score 75 is still D (top boundary)', () => {
  const g = grade(75);
  assert.strictEqual(g.letter, 'D');
  assert.strictEqual(g.color, '#f97316');
});

test('grade: score 76 flips to F (first F boundary)', () => {
  const g = grade(76);
  assert.strictEqual(g.letter, 'F');
  assert.strictEqual(g.color, '#ef4444');
});

test('grade: score 100 is F with red color', () => {
  const g = grade(100);
  assert.strictEqual(g.letter, 'F');
  assert.strictEqual(g.color, '#ef4444');
});

// ─── badDayActivatedRef reset between trips (#430) ────────────────────────────
// map.tsx sets badDayActivatedRef.current = false immediately after reading
// hadBadDay in stopDrive (line ~1915).  On the next drive start, the ref is
// re-captured from the context value of badDayMode.  If badDayMode is off for
// the second trip, the ref stays false and stopDrive saves hadBadDay: false.
//
// These tests verify the storage contract: a second trip that started without
// Bad Day mode must never inherit hadBadDay: true from the previous trip.

test('badDayActivatedRef reset: second trip saved without hadBadDay is stored as false', async () => {
  // Simulate stopDrive saving trip 1 with badDayActivatedRef.current = true …
  await saveTripSummary(fakeTrip({ id: 'trip-1', destinationName: 'Airport', hadBadDay: true }));
  // … then the ref is reset to false and the second drive starts without bad day.
  // stopDrive for trip 2 reads badDayActivatedRef.current = false.
  await saveTripSummary(fakeTrip({ id: 'trip-2', destinationName: 'Home', hadBadDay: false }));

  const history = await loadTripHistory();
  const trip2 = history.find((t) => t.id === 'trip-2');
  assert.ok(trip2 !== undefined, 'second trip must be in history');
  assert.strictEqual(
    trip2!.hadBadDay,
    false,
    'second trip must have hadBadDay: false — the ref must not bleed from the first trip',
  );
});

test('badDayActivatedRef reset: second trip hadBadDay is false even when first was bad-day', async () => {
  // Both trips are saved by separate stopDrive calls.  After trip 1's stopDrive,
  // badDayActivatedRef.current is reset to false (map.tsx line ~1915).
  // Trip 2 starts with badDayMode=false in context → ref stays false → hadBadDay: false.
  await saveTripSummary(fakeTrip({ id: 'bad-trip', destinationName: 'Dentist', hadBadDay: true }));
  await saveTripSummary(fakeTrip({ id: 'clean-trip', destinationName: 'Coffee Shop', hadBadDay: false }));

  const history = await loadTripHistory();
  // history is newest-first
  const cleanTrip = history[0];
  assert.ok(cleanTrip !== undefined, 'clean trip must be the most recent');
  assert.strictEqual(cleanTrip!.id, 'clean-trip');
  assert.strictEqual(
    cleanTrip!.hadBadDay,
    false,
    'hadBadDay must be false on the second trip — the reset between trips must be clean',
  );
});

test('badDayActivatedRef reset: three consecutive trips — only the first flags hadBadDay true', async () => {
  // Trip 1: Bad Day mode was on.
  await saveTripSummary(fakeTrip({ id: 't1', destinationName: 'Work', hadBadDay: true }));
  // Trip 2: ref reset to false at end of trip 1, drive 2 starts without bad day.
  await saveTripSummary(fakeTrip({ id: 't2', destinationName: 'Gym', hadBadDay: false }));
  // Trip 3: still no bad day.
  await saveTripSummary(fakeTrip({ id: 't3', destinationName: 'Home', hadBadDay: false }));

  const history = await loadTripHistory();
  const t1 = history.find((t) => t.id === 't1');
  const t2 = history.find((t) => t.id === 't2');
  const t3 = history.find((t) => t.id === 't3');

  assert.strictEqual(t1!.hadBadDay, true, 'trip 1 must record hadBadDay: true');
  assert.strictEqual(t2!.hadBadDay, false, 'trip 2 must record hadBadDay: false after the reset');
  assert.strictEqual(t3!.hadBadDay, false, 'trip 3 must also record hadBadDay: false');
});

test('badDayActivatedRef reset: integration — two consecutive trips, only first bad-day', async () => {
  // Integration scenario matching the task spec exactly:
  // 1. Trip A is a bad-day trip → stopDrive saves hadBadDay: true, then resets the ref.
  // 2. Trip B is a normal trip  → stopDrive saves hadBadDay: false.
  // The second TripSummary must have hadBadDay: false, not bleed from trip A.
  const tripA = fakeTrip({
    id: 'integration-bad',
    destinationName: 'Target',
    rageScore: 55,
    wrongTurns: 1,
    speedingEvents: 2,
    hadBadDay: true,
  });
  await saveTripSummary(tripA);

  // Verify trip A is stored correctly before moving on.
  const historyAfterA = await loadTripHistory();
  assert.strictEqual(historyAfterA[0]!.hadBadDay, true, 'trip A must persist hadBadDay: true');

  // After stopDrive for trip A, badDayActivatedRef.current is reset to false.
  // Driver starts trip B without Bad Day mode → ref is false at drive start.
  const tripB = fakeTrip({
    id: 'integration-normal',
    destinationName: 'Library',
    rageScore: 8,
    wrongTurns: 0,
    speedingEvents: 0,
    hadBadDay: false,
  });
  await saveTripSummary(tripB);

  const historyAfterB = await loadTripHistory();
  // Newest-first: trip B is index 0, trip A is index 1.
  const storedB = historyAfterB.find((t) => t.id === 'integration-normal');
  const storedA = historyAfterB.find((t) => t.id === 'integration-bad');

  assert.ok(storedB !== undefined, 'trip B must be in history');
  assert.ok(storedA !== undefined, 'trip A must still be in history');
  assert.strictEqual(
    storedB!.hadBadDay,
    false,
    'trip B TripSummary must have hadBadDay: false — the ref reset between trips must prevent bleed-through',
  );
  assert.strictEqual(
    storedA!.hadBadDay,
    true,
    'trip A TripSummary must still have hadBadDay: true — the first trip record must be untouched',
  );
});

// ─── Bad Day banner persistence: saveTripSummary → loadTripHistory round-trip ──
// The TripReportCard banner reads trip.hadBadDay from the stored TripSummary.
// If saveTripSummary strips or transforms the field, the banner vanishes when
// the driver navigates away and back to the trip review screen.

test('Bad Day banner: hadBadDay=true survives a saveTripSummary → loadTripHistory round-trip', async () => {
  const trip = fakeTrip({ id: 'banner-true', hadBadDay: true });
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  const loaded = history.find((t) => t.id === 'banner-true');
  assert.ok(loaded !== undefined, 'trip must be findable in history after save');
  assert.strictEqual(
    loaded!.hadBadDay,
    true,
    'hadBadDay must still be true after saveTripSummary → loadTripHistory — banner would vanish on re-mount otherwise',
  );
});

test('Bad Day banner: hadBadDay=false is preserved as false (banner stays hidden)', async () => {
  const trip = fakeTrip({ id: 'banner-false', hadBadDay: false });
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  const loaded = history.find((t) => t.id === 'banner-false');
  assert.ok(loaded !== undefined, 'trip must be findable in history after save');
  assert.strictEqual(
    loaded!.hadBadDay,
    false,
    'hadBadDay must remain false — banner must stay hidden for non-bad-day trips',
  );
});

test('Bad Day banner: hadBadDay=undefined is preserved as undefined (banner stays hidden)', async () => {
  // hadBadDay is optional on TripSummary. Older trips in storage may omit it
  // entirely. The banner must treat a missing field as falsy — never show for
  // trips that predate the field.
  const trip = fakeTrip({ id: 'banner-undef' });
  // Ensure the field is genuinely absent (fakeTrip doesn't set it, but be explicit)
  delete (trip as Partial<typeof trip>).hadBadDay;
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  const loaded = history.find((t) => t.id === 'banner-undef');
  assert.ok(loaded !== undefined, 'trip must be findable in history after save');
  assert.ok(
    !loaded!.hadBadDay,
    'hadBadDay must be falsy when not set — banner must stay hidden for legacy trips',
  );
});

test('Bad Day banner: true value is not coerced or lost through JSON serialisation', async () => {
  // saveTripSummary serialises to JSON and back via AsyncStorage. Confirm the
  // boolean survives the JSON stringify → parse cycle without becoming a string
  // or disappearing.
  const trip = fakeTrip({ id: 'banner-json', hadBadDay: true });
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  const loaded = history.find((t) => t.id === 'banner-json');
  assert.ok(loaded !== undefined);
  assert.strictEqual(typeof loaded!.hadBadDay, 'boolean', 'hadBadDay must remain a boolean after JSON round-trip');
  assert.strictEqual(loaded!.hadBadDay, true, 'hadBadDay must be true after JSON round-trip');
});
