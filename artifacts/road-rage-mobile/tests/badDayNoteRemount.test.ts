/**
 * Task 435: Confirm the bad-day note survives an app backgrounding between
 * mount and drive start — catch it being wiped by a context re-render.
 *
 * Background
 * ----------
 * `greetedRef` in map.tsx is a useRef that starts as `false` on every fresh
 * component mount.  When the app is backgrounded and the screen is recreated,
 * greetedRef resets and the mount effect fires again — calling
 * `loadMoodNoteInto(lastMoodNoteRef)` a second time.
 *
 * The scenarios tested here:
 *   1. Mount → remount (same storage) → drive start: note is still valid.
 *   2. Mount → clean trip saved between mount and remount → remount → drive
 *      start: note is correctly null (the remount re-reads storage, finds the
 *      newer clean trip, and clears the holder).
 *   3. Mount → newer bad-day trip saved between mount and remount → remount →
 *      drive start: note references the newer trip, not the older one.
 *   4. Drive 1 consumes a note, then a foreground remount sees the same
 *      stored trip: drive 2 must not receive the note again.
 *   5. Double remount (background + foreground twice before driving): holder
 *      holds the latest storage value after each cycle.
 *
 * All tests use the real production functions from
 * lib/badDayGreetingState.ts and lib/tripHistory.ts.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  loadMoodNoteInto,
  consumeMoodNote,
  type MoodNoteHolder,
} from '../lib/badDayGreetingState';
import { saveTripSummary, _setStorageForTesting } from '../lib/tripHistory';
import type { TripSummary } from '../lib/tripHistory';

// ---------------------------------------------------------------------------
// In-memory storage stub (shared across all tests, reset before each)
// ---------------------------------------------------------------------------

const store: Record<string, string> = {};
const mockStorage = {
  getItem:  async (k: string) => store[k] ?? null,
  setItem:  async (k: string, v: string) => { store[k] = v; },
};
before(() => { _setStorageForTesting(mockStorage); });
beforeEach(() => { for (const k of Object.keys(store)) delete store[k]; });

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Simulate a fresh component mount: greetedRef goes false → loadMoodNoteInto fires. */
async function simulateMount(holder: MoodNoteHolder): Promise<void> {
  // greetedRef resets to false on unmount; the effect guard fires once.
  await loadMoodNoteInto(holder);
}

function makeHolder(): MoodNoteHolder {
  return { current: null };
}

let _tripCounter = 0;
function fakeTrip(overrides: Partial<TripSummary> = {}): TripSummary {
  _tripCounter += 1;
  return {
    id:              `trip-${_tripCounter}`,
    date:            new Date().toISOString(),
    destinationName: 'Trader Joe\'s',
    distanceMeters:  5000,
    durationSeconds: 600,
    rageScore:       40,
    rageLevel:       2,
    wrongTurns:      0,
    speedingEvents:  0,
    finalVerdict:    'Mediocre.',
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Note survives a remount when storage hasn't changed
// ---------------------------------------------------------------------------

test('note is still valid after remount when storage is unchanged', async () => {
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'Costco' }));

  const holder = makeHolder();

  // First mount
  await simulateMount(holder);
  assert.ok(holder.current !== null, 'precondition: holder populated on first mount');

  // App backgrounded → screen recreated → greetedRef resets → mount effect fires again
  await simulateMount(holder);

  // Drive start: consume the note
  const driveNote = consumeMoodNote(holder);

  assert.ok(
    driveNote !== null,
    'note must still be non-null at drive start after a remount with unchanged storage',
  );
  assert.ok(
    driveNote!.includes('Costco'),
    `note must still reference the destination after remount; got: ${driveNote}`,
  );
});

// ---------------------------------------------------------------------------
// 2. Clean trip saved between mount and remount → note correctly cleared
// ---------------------------------------------------------------------------

test('clean trip saved between mount and remount clears the note on remount', async () => {
  // First trip: bad day
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'Whole Foods' }));

  const holder = makeHolder();

  // First mount: bad-day note loaded
  await simulateMount(holder);
  assert.ok(holder.current !== null, 'precondition: bad-day note loaded on first mount');

  // Between mount and drive start, a clean trip is completed and saved
  // (e.g. the driver finishes a quick errand; the post-trip refresh
  // from stopDrive fires just as the screen is being recreated)
  await saveTripSummary(fakeTrip({ hadBadDay: false, destinationName: 'Gas Station' }));

  // App backgrounded → remount → mount effect fires again, re-reads storage
  await simulateMount(holder);

  // Drive start: the remount re-loaded from storage → clean trip → null
  const driveNote = consumeMoodNote(holder);

  assert.strictEqual(
    driveNote,
    null,
    'after a clean trip is saved, the remount must clear the note so drive start fires no bad-day context',
  );
});

// ---------------------------------------------------------------------------
// 3. Newer bad-day trip saved between mount and remount → note reflects new trip
// ---------------------------------------------------------------------------

test('newer bad-day trip saved between mount and remount updates the note on remount', async () => {
  // Older bad-day trip
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'Old Place' }));

  const holder = makeHolder();

  // First mount: loads "Old Place" note
  await simulateMount(holder);
  assert.ok(holder.current?.includes('Old Place'), 'precondition: first mount loads old trip note');

  // Newer bad-day trip completes before the remount
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'New Place' }));

  // Remount: re-reads storage → picks up "New Place"
  await simulateMount(holder);

  // Drive start: note must reference the newer trip
  const driveNote = consumeMoodNote(holder);

  assert.ok(driveNote !== null, 'note must be non-null — newer bad-day trip must surface on remount');
  assert.ok(
    driveNote!.includes('New Place'),
    `note must reference the newer trip destination; got: ${driveNote}`,
  );
  assert.ok(
    !driveNote!.includes('Old Place'),
    `note must NOT reference the older trip after remount; got: ${driveNote}`,
  );
});

// ---------------------------------------------------------------------------
// 4. Drive started → app foregrounded mid-session → same note stays consumed
// ---------------------------------------------------------------------------

test('does not replay an acknowledged bad-day note after foreground remount between drives', async () => {
  // A bad-day trip from before this session
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'IKEA' }));

  const holder = makeHolder();

  // Mount: holder populated
  await simulateMount(holder);

  // Drive 1 starts: note consumed
  const noteForDrive1 = consumeMoodNote(holder);
  assert.ok(noteForDrive1 !== null, 'precondition: drive 1 gets the note');
  assert.strictEqual(holder.current, null, 'precondition: holder is null after consume');

  // The app is backgrounded/foregrounded between drives and the screen is
  // recreated, so its ref starts fresh. The same completed bad-day trip
  // remains latest in storage when the new mount effect runs.
  const remountedHolder = makeHolder();
  await simulateMount(remountedHolder);

  // Drive 2 starts: the trip was already acknowledged by drive 1.
  const noteForDrive2 = consumeMoodNote(remountedHolder);

  assert.strictEqual(
    noteForDrive2,
    null,
    'drive 2 must not re-fire the bad-day callback for the same trip after a foreground remount',
  );
});

// ---------------------------------------------------------------------------
// 5. Double remount — holder always reflects latest storage value
// ---------------------------------------------------------------------------

test('double remount leaves holder holding the final storage value', async () => {
  // Bad-day trip
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'First Stop' }));

  const holder = makeHolder();

  // Mount 1
  await simulateMount(holder);
  assert.ok(holder.current?.includes('First Stop'), 'precondition: first mount loads First Stop');

  // App backgrounded → clean trip saves → remount 1
  await saveTripSummary(fakeTrip({ hadBadDay: false, destinationName: 'Quick Errand' }));
  await simulateMount(holder);
  assert.strictEqual(holder.current, null, 'after clean trip, first remount clears holder');

  // App backgrounded again → another bad-day trip saves → remount 2
  await saveTripSummary(fakeTrip({ hadBadDay: true, destinationName: 'Last Stop' }));
  await simulateMount(holder);

  // Drive start after the double remount
  const driveNote = consumeMoodNote(holder);

  assert.ok(driveNote !== null, 'after second remount with a bad-day trip, note must be non-null');
  assert.ok(
    driveNote!.includes('Last Stop'),
    `note must reflect the trip saved before the last remount; got: ${driveNote}`,
  );
});
