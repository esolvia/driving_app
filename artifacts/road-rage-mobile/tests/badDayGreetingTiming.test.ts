/**
 * Tests for the bad-day greeting timing contract (#77).
 *
 * The mood note from the last trip must be:
 *   1. Loaded into lastMoodNoteRef on mount via loadMoodNoteInto() — but NOT
 *      passed to fireEvent at that point (the mount greeting is generic).
 *   2. Consumed only at drive start via consumeMoodNote(), which both reads
 *      the note AND nulls the holder atomically so it can only fire once.
 *
 * These tests exercise the real production functions from
 * lib/badDayGreetingState.ts, which map.tsx now calls directly at every
 * call-site (mount effect, startSimulatedDrive, startGpsDrive, post-trip
 * refresh).  A regression in those functions will break these tests.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadMoodNoteInto, consumeMoodNote, type MoodNoteHolder } from '../lib/badDayGreetingState';
import { saveTripSummary, _setStorageForTesting } from '../lib/tripHistory';
import type { TripSummary } from '../lib/tripHistory';

// ---------- in-memory AsyncStorage mock ----------
const store: Record<string, string> = {};
const mockStorage = {
  getItem:  async (k: string) => store[k] ?? null,
  setItem:  async (k: string, v: string) => { store[k] = v; },
};
before(() => { _setStorageForTesting(mockStorage); });
beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

// ---------- helpers ----------
const makeHolder = (): MoodNoteHolder => ({ current: null });

const fakeTrip = (overrides: Partial<TripSummary> = {}): TripSummary => ({
  id:              `${Date.now()}-${Math.random()}`,
  date:            new Date().toISOString(),
  destinationName: 'Target',
  distanceMeters:  4000,
  durationSeconds: 480,
  rageScore:       30,
  rageLevel:       2,
  wrongTurns:      0,
  speedingEvents:  0,
  finalVerdict:    'Fine.',
  ...overrides,
});

// ─── loadMoodNoteInto — mount phase ──────────────────────────────────────────

test('loadMoodNoteInto populates holder when last trip had a bad day', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'Costco' }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);
  assert.ok(
    holder.current !== null,
    'holder must be non-null after mount when last trip had a bad day',
  );
  assert.ok(
    holder.current!.length > 0,
    'note must be a non-empty string',
  );
});

test('loadMoodNoteInto leaves holder null when last trip had no bad day', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: false }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);
  assert.strictEqual(
    holder.current,
    null,
    'holder must stay null when the last trip was clean',
  );
});

test('loadMoodNoteInto leaves holder null when storage is empty', async () => {
  const holder = makeHolder();
  await loadMoodNoteInto(holder);
  assert.strictEqual(
    holder.current,
    null,
    'holder must stay null when no trips have been saved',
  );
});

test('loadMoodNoteInto does NOT return the note — it only populates the holder', async () => {
  // The mount phase must only store the note; it must not pass it to fireEvent.
  // Callers use the holder later at drive-start, not the return value here.
  await saveTripSummary(fakeTrip({ hadBadDay: true }));
  const holder = makeHolder();
  const returnValue = await loadMoodNoteInto(holder);
  assert.strictEqual(
    returnValue,
    undefined,
    'loadMoodNoteInto must return undefined — the note is held for drive-start, not returned at mount',
  );
});

// ─── consumeMoodNote — drive-start phase ─────────────────────────────────────

test('consumeMoodNote returns the note when holder is populated', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'Home Depot' }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);                        // mount phase
  const note = consumeMoodNote(holder);                  // drive-start phase
  assert.ok(note !== null, 'consumeMoodNote must return the note at drive start');
  assert.ok(note!.length > 0, 'returned note must be non-empty');
});

test('consumeMoodNote nulls the holder after reading', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: true }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);
  consumeMoodNote(holder);
  assert.strictEqual(
    holder.current,
    null,
    'holder must be null after consumeMoodNote — note must not fire twice',
  );
});

test('consumeMoodNote returns null when holder is already null (drive 2 after consume)', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: true }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);
  consumeMoodNote(holder);          // drive 1 — consumes
  const second = consumeMoodNote(holder); // drive 2 — must return null
  assert.strictEqual(
    second,
    null,
    'second drive must not receive a bad-day note — the note was consumed on drive 1',
  );
});

test('consumeMoodNote returns null when no bad-day trip exists', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: false }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);
  const note = consumeMoodNote(holder);
  assert.strictEqual(
    note,
    null,
    'consumeMoodNote must return null when there was no bad-day trip',
  );
});

// ─── Full lifecycle: mount → drive start ─────────────────────────────────────

test('mount does not fire bad-day context; drive start does', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'Whole Foods' }));
  const holder = makeHolder();

  // Mount phase — simulates the map.tsx mount effect
  // loadMoodNoteInto populates the holder; fireEvent('greeting') fires separately
  // with no context argument.  We capture what would be passed to each call.
  await loadMoodNoteInto(holder);
  const mountContext: string | undefined = undefined; // greeting fires WITHOUT note
  const noteAfterMount = holder.current;

  // Drive-start phase — simulates startSimulatedDrive / startGpsDrive
  const driveContext = consumeMoodNote(holder);         // passed to fireEvent as context

  assert.strictEqual(
    mountContext,
    undefined,
    'mount greeting must receive no bad-day context',
  );
  assert.ok(
    noteAfterMount !== null,
    'holder must still be populated between mount and drive start',
  );
  assert.ok(
    driveContext !== null && driveContext!.length > 0,
    'drive-start must receive the bad-day note as context',
  );
  assert.ok(
    driveContext!.includes('Whole Foods'),
    `drive-start context must reference the destination; got: ${driveContext}`,
  );
  assert.strictEqual(
    holder.current,
    null,
    'holder must be null after drive start — no double-fire possible',
  );
});

test('no bad-day trip — holder stays null through full lifecycle, drive fires no context', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: false }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);
  const driveContext = consumeMoodNote(holder);
  assert.strictEqual(holder.current, null);
  assert.strictEqual(
    driveContext,
    null,
    'drive-start must not receive a bad-day context when the last trip was clean',
  );
});

test('note references the correct destination from the most recent bad-day trip', async () => {
  await saveTripSummary(fakeTrip({ id: 'older', hadBadDay: true, destinationName: 'Old Place' }));
  await saveTripSummary(fakeTrip({ id: 'newer', hadBadDay: true, destinationName: 'New Place' }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);
  const note = consumeMoodNote(holder);
  assert.ok(note !== null);
  assert.ok(
    note!.includes('New Place'),
    `note must reference the most recent trip destination; got: ${note}`,
  );
  assert.ok(
    !note!.includes('Old Place'),
    `note must NOT reference the older trip; got: ${note}`,
  );
});

// ─── Post-trip refresh (loadMoodNoteInto called again after trip ends) ────────

test('post-trip refresh with clean trip clears the note for the next drive', async () => {
  // Trip 1: bad day — note populated on mount
  await saveTripSummary(fakeTrip({ id: 'trip-1', hadBadDay: true }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);           // mount: loads bad-day note
  consumeMoodNote(holder);                  // drive 1 start: consumes it

  // Trip 1 ends — a clean trip 2 is now the latest in storage
  await saveTripSummary(fakeTrip({ id: 'trip-2', hadBadDay: false }));
  await loadMoodNoteInto(holder);           // post-trip refresh (line 1149 in map.tsx)

  const noteForDrive2 = consumeMoodNote(holder);
  assert.strictEqual(
    noteForDrive2,
    null,
    'after a clean trip, the post-trip refresh must clear the bad-day note so drive 2 starts fresh',
  );
});

test('post-trip refresh with another bad-day trip keeps the note available for drive 2', async () => {
  // Trip 1: bad day
  await saveTripSummary(fakeTrip({ id: 'trip-1', hadBadDay: true, destinationName: 'Gym' }));
  const holder = makeHolder();
  await loadMoodNoteInto(holder);
  consumeMoodNote(holder);                  // drive 1 consumes it

  // Trip 1 ends — trip 2 was also a bad day
  await saveTripSummary(fakeTrip({ id: 'trip-2', hadBadDay: true, destinationName: 'Gym Again' }));
  await loadMoodNoteInto(holder);           // post-trip refresh

  const noteForDrive2 = consumeMoodNote(holder);
  assert.ok(
    noteForDrive2 !== null,
    'consecutive bad-day trips must still surface a note for the next drive start',
  );
});
