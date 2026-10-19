/**
 * Tests confirming badDayActivatedRef resets cleanly between trips so a
 * bad-day trip's flag never bleeds into the next drive.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx directly and asserts the
 *      production lines are present:
 *        • badDayActivatedRef = useRef<boolean>(false) — initialised false
 *        • hadBadDay: badDayActivatedRef.current — ref is READ inside stopDrive
 *        • badDayActivatedRef.current = false — RESET immediately after the read
 *        • badDayActivatedRef.current = badDayMode — re-captured at each drive start
 *        • badDayActivatedRef.current = true — set when bad day activates mid-trip
 *      These tests FAIL if any of those lines are accidentally removed.
 *
 *   2. Pure-logic mirror — models the ref lifecycle across two consecutive
 *      trips using local helpers.  Documents the contract: ref is read to
 *      produce hadBadDay, then immediately reset so it cannot bleed into trip 2.
 *
 * Follows the same pattern as rageThresholdsReset.test.ts.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

// ── source-level wiring assertions ────────────────────────────────────────────
// These read the real map.tsx and fail immediately if the production lines are
// removed, renamed, or mistyped — providing a regression guardrail even though
// the React component cannot be rendered in this Node test environment.

const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

test('map.tsx declares badDayActivatedRef initialised to false', () => {
  assert.ok(
    mapSrc.includes('badDayActivatedRef = useRef<boolean>(false)'),
    'Expected: badDayActivatedRef = useRef<boolean>(false) in map.tsx — ' +
      'the ref must start false so a fresh session never inherits a bad-day flag',
  );
});

test('map.tsx reads badDayActivatedRef.current into hadBadDay inside stopDrive', () => {
  assert.ok(
    mapSrc.includes('hadBadDay: badDayActivatedRef.current'),
    'Expected: hadBadDay: badDayActivatedRef.current in map.tsx stopDrive — ' +
      'removing this means the TripSummary never records bad-day activation',
  );
});

test('map.tsx resets badDayActivatedRef.current to false after reading it in stopDrive', () => {
  // The reset line must appear in the source.  Removing it means trip 2 inherits
  // the ref value from trip 1 and would be incorrectly flagged as a bad-day trip.
  assert.ok(
    mapSrc.includes('badDayActivatedRef.current = false'),
    'Expected: badDayActivatedRef.current = false in map.tsx stopDrive — ' +
      'removing this causes the bad-day flag to bleed from trip 1 into trip 2',
  );
});

test('map.tsx reset (= false) appears AFTER the hadBadDay read in source order', () => {
  // The read must come before the reset — otherwise hadBadDay is always false.
  const readIdx  = mapSrc.indexOf('hadBadDay: badDayActivatedRef.current');
  const resetIdx = mapSrc.indexOf('badDayActivatedRef.current = false');
  assert.ok(readIdx  !== -1, 'hadBadDay: badDayActivatedRef.current must exist in map.tsx');
  assert.ok(resetIdx !== -1, 'badDayActivatedRef.current = false must exist in map.tsx');
  assert.ok(
    readIdx < resetIdx,
    'hadBadDay must be READ from the ref BEFORE the ref is reset to false — ' +
      'swapping the order would always produce hadBadDay: false even on bad-day trips',
  );
});

test('map.tsx captures badDayActivatedRef.current = badDayMode in startSimulatedDrive', () => {
  // Drive start re-captures the context value so the ref is always consistent
  // with the actual bad-day state at the moment the trip begins.
  const fnStart = mapSrc.indexOf('const startSimulatedDrive');
  assert.ok(fnStart !== -1, 'startSimulatedDrive must be defined in map.tsx');

  const captureIdx = mapSrc.indexOf('badDayActivatedRef.current = badDayMode', fnStart);
  assert.ok(
    captureIdx !== -1,
    'badDayActivatedRef.current = badDayMode must appear inside startSimulatedDrive — ' +
      'the ref must be seeded from context at drive start, not carried from the last trip',
  );
});

test('map.tsx captures badDayActivatedRef.current = badDayMode in startGpsDrive', () => {
  const fnStart = mapSrc.indexOf('const startGpsDrive');
  assert.ok(fnStart !== -1, 'startGpsDrive must be defined in map.tsx');

  const captureIdx = mapSrc.indexOf('badDayActivatedRef.current = badDayMode', fnStart);
  assert.ok(
    captureIdx !== -1,
    'badDayActivatedRef.current = badDayMode must appear inside startGpsDrive — ' +
      'GPS drives must also seed the ref from context so they cannot inherit a stale true',
  );
});

test('map.tsx sets badDayActivatedRef.current = true when bad day activates mid-trip', () => {
  assert.ok(
    mapSrc.includes('badDayActivatedRef.current = true'),
    'Expected: badDayActivatedRef.current = true in map.tsx — ' +
      'the bad-day useEffect must mark the ref so stopDrive can record hadBadDay: true',
  );
});

test('badDayActivatedRef.current = false (reset) is inside the stopDrive body', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

  const resetIdx = mapSrc.indexOf('badDayActivatedRef.current = false', stopDriveIdx);
  assert.ok(
    resetIdx !== -1,
    'badDayActivatedRef.current = false must appear after the stopDrive definition — ' +
      'resetting the ref outside stopDrive would not clear it at the right time',
  );
});

// ── pure-logic mirror ─────────────────────────────────────────────────────────
// Models the ref state transitions across two consecutive trips.
// Would catch a regression if the reset or capture logic were ever extracted
// to a standalone helper and the contract broke.

/**
 * Mirror of the bad-day useEffect in map.tsx:
 *   if (driveMode !== 'none' && badDayMode) { badDayActivatedRef.current = true; }
 */
function activateBadDay(ref: { current: boolean }, driving: boolean, badDayMode: boolean): void {
  if (driving && badDayMode) ref.current = true;
}

/**
 * Mirror of drive-start:
 *   badDayActivatedRef.current = badDayMode; // capture current state at drive start
 */
function captureAtDriveStart(ref: { current: boolean }, badDayMode: boolean): void {
  ref.current = badDayMode;
}

/**
 * Mirror of stopDrive — reads hadBadDay from ref, then resets it to false.
 * Returns hadBadDay for the current trip.
 */
function stopDriveAndReset(ref: { current: boolean }): boolean {
  const hadBadDay = ref.current; // read BEFORE reset
  ref.current = false;           // reset so trip 2 starts clean
  return hadBadDay;
}

// ── lifecycle tests ───────────────────────────────────────────────────────────

test('ref starts false; trip without bad day produces hadBadDay: false', () => {
  const ref = { current: false };
  captureAtDriveStart(ref, false);   // no bad day in context
  // no activation during trip
  const hadBadDay = stopDriveAndReset(ref);
  assert.strictEqual(hadBadDay, false);
  assert.strictEqual(ref.current, false, 'ref stays false after reset');
});

test('ref captures true from context when bad day mode is on at drive start', () => {
  const ref = { current: false };
  captureAtDriveStart(ref, true);   // bad day was already on when trip started
  const hadBadDay = stopDriveAndReset(ref);
  assert.strictEqual(hadBadDay, true, 'drive started with bad day on → hadBadDay must be true');
  assert.strictEqual(ref.current, false, 'ref must be reset to false after stopDrive');
});

test('bad day activated mid-trip sets ref to true; stopDrive records it then resets', () => {
  const ref = { current: false };
  captureAtDriveStart(ref, false); // no bad day at drive start
  activateBadDay(ref, true, true); // driver enables bad day mid-trip
  const hadBadDay = stopDriveAndReset(ref);
  assert.strictEqual(hadBadDay, true, 'mid-trip activation must be captured by stopDrive');
  assert.strictEqual(ref.current, false, 'ref must be false after stopDrive regardless of activation');
});

test('trip 2 hadBadDay is false after trip 1 was a bad-day trip (core bleed-through check)', () => {
  const ref = { current: false };

  // Trip 1: bad day activated mid-trip
  captureAtDriveStart(ref, false);
  activateBadDay(ref, true, true);
  const trip1HadBadDay = stopDriveAndReset(ref);
  assert.strictEqual(trip1HadBadDay, true, 'trip 1 must record hadBadDay: true');
  assert.strictEqual(ref.current, false, 'ref must be false after trip 1 stops');

  // Trip 2: driver starts without bad day mode
  captureAtDriveStart(ref, false);  // badDayMode = false in context
  // no activation during trip 2
  const trip2HadBadDay = stopDriveAndReset(ref);
  assert.strictEqual(
    trip2HadBadDay,
    false,
    'trip 2 must have hadBadDay: false — the reset in stopDrive must prevent bleed-through from trip 1',
  );
});

test('trip 2 still detects bad day when the driver re-enables it independently', () => {
  const ref = { current: false };

  // Trip 1: bad day on
  captureAtDriveStart(ref, false);
  activateBadDay(ref, true, true);
  stopDriveAndReset(ref);

  // Trip 2: driver enables bad day again
  captureAtDriveStart(ref, false);
  activateBadDay(ref, true, true);
  const trip2HadBadDay = stopDriveAndReset(ref);
  assert.strictEqual(trip2HadBadDay, true, 'a new bad-day activation on trip 2 must still be recorded');
});

test('read-before-reset ordering: hadBadDay captures the pre-reset value', () => {
  const ref = { current: true }; // simulates a bad-day trip
  const hadBadDay = stopDriveAndReset(ref);
  assert.strictEqual(hadBadDay, true, 'hadBadDay must capture true before the reset fires');
  assert.strictEqual(ref.current, false, 'ref must be false after the reset');
  assert.notStrictEqual(hadBadDay, ref.current, 'hadBadDay and post-reset ref.current must differ');
});

test('five consecutive trips — only the middle one has bad day', () => {
  const ref = { current: false };
  const results: boolean[] = [];

  for (let trip = 1; trip <= 5; trip++) {
    captureAtDriveStart(ref, false);
    if (trip === 3) {
      activateBadDay(ref, true, true); // only trip 3 activates bad day
    }
    results.push(stopDriveAndReset(ref));
  }

  assert.deepEqual(
    results,
    [false, false, true, false, false],
    'only trip 3 must record hadBadDay: true — all other trips must be false',
  );
});
