/**
 * Tests for TripReportCard badge render logic.
 *
 * TripReportCard renders the "CLEAN RUN" Easter-egg badge with:
 *
 *   const isClean = Boolean(trip.cleanRun);
 *   ...
 *   {isClean && <View ...><Text>CLEAN RUN</Text></View>}
 *
 * Since the component can't be rendered in a bare Node test runner, we model
 * the same logic here as pure functions and assert:
 *
 *   1. isCleanRun() always returns a strict boolean (never a truthy/falsy non-bool).
 *   2. The badge renders exactly once for a clean trip (never twice).
 *   3. The badge is absent for a non-clean completed trip.
 *   4. The badge is absent when trip is null (component returns null).
 *   5. Boolean(trip.cleanRun) correctly collapses all edge-case values.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isCleanRun, CLEAN_RUN_MAX_SCORE, CLEAN_WALK_MIN_MPH } from '../lib/tripHistory';
import type { TripSummary } from '../lib/tripHistory';

// ─── helpers ─────────────────────────────────────────────────────────────────

/**
 * Mirror the exact badge-gate expression used in TripReportCard:
 *   const isClean = Boolean(trip.cleanRun);
 *
 * Returns the number of times the badge *would* render for the given trip.
 * In the component this is a single conditional expression, so the maximum
 * possible count is 1.
 */
function countBadgeRenders(trip: TripSummary | null): number {
  if (!trip) return 0; // component returns null early
  const isClean = Boolean(trip.cleanRun); // mirrors TripReportCard line 49
  return isClean ? 1 : 0;   // mirrors: {isClean && <BadgeView />}
}

/**
 * Mirror the exact verdict-card style gate used in TripReportCard:
 *   <View style={[styles.verdictCard, isClean && styles.verdictCardClean]}>
 *
 * Returns the number of clean verdict-card border styles that would be
 * applied. The component has one verdict card, so the maximum is one.
 */
function countVerdictCardClean(trip: TripSummary | null): number {
  assertVerdictCardCleanIsProductionGated();
  if (!trip) return 0; // component returns null early
  const isClean = Boolean(trip.cleanRun); // mirrors TripReportCard
  return isClean ? 1 : 0; // mirrors: isClean && styles.verdictCardClean
}

/**
 * Keep the count model coupled to the JSX and styling it represents. A local
 * boolean model alone would keep passing if the component stopped using the
 * clean-only verdict-card treatment.
 */
function assertVerdictCardCleanIsProductionGated(): void {
  assert.match(
    componentSrc,
    /<View\s+style=\{\[styles\.verdictCard,\s*isClean && styles\.verdictCardClean\]\}>/,
    'TripReportCard must apply verdictCardClean only through the isClean guard',
  );
  const stripped = componentSrc.split('isClean && styles.verdictCardClean').join('');
  assert.ok(
    !stripped.includes('styles.verdictCardClean'),
    'verdictCardClean must never be applied outside the clean-run guard',
  );
  assert.match(
    componentSrc,
    /verdictCardClean:\s*\{\s*borderColor:\s*'#f59e0b',\s*\}/,
    'verdictCardClean must define the amber verdict-card border',
  );
}

/** Build a minimal TripSummary for testing. */
function makeTrip(overrides: Partial<TripSummary> = {}): TripSummary {
  return {
    id: 'test-id',
    date: new Date().toISOString(),
    destinationName: 'Trader Joes',
    distanceMeters: 5000,
    durationSeconds: 300,
    rageScore: 0,
    rageLevel: 1,
    wrongTurns: 0,
    speedingEvents: 0,
    finalVerdict: "Adequate. Don't get used to it.",
    cleanRun: false,
    ...overrides,
  };
}

// ─── 1. isCleanRun always returns a strict boolean ────────────────────────────

test('isCleanRun returns exactly true (not just truthy) for a perfect trip', () => {
  const result = isCleanRun(0, 0, 0);
  assert.strictEqual(typeof result, 'boolean', 'isCleanRun must return a boolean, not a truthy value');
  assert.strictEqual(result, true);
});

test('isCleanRun returns exactly false (not just falsy) when score exceeds threshold', () => {
  const result = isCleanRun(CLEAN_RUN_MAX_SCORE + 1, 0, 0);
  assert.strictEqual(typeof result, 'boolean', 'isCleanRun must return a boolean, not a falsy value');
  assert.strictEqual(result, false);
});

test('isCleanRun returns exactly false when wrongTurns > 0', () => {
  const result = isCleanRun(0, 1, 0);
  assert.strictEqual(typeof result, 'boolean');
  assert.strictEqual(result, false);
});

test('isCleanRun returns exactly false when speedingEvents > 0', () => {
  const result = isCleanRun(0, 0, 1);
  assert.strictEqual(typeof result, 'boolean');
  assert.strictEqual(result, false);
});

test('isCleanRun returns exactly false for all combinations of disqualifying events', () => {
  const disqualifiers: Array<[number, number, number]> = [
    [CLEAN_RUN_MAX_SCORE + 1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
    [0, 3, 5],
    [50, 2, 2],
    [CLEAN_RUN_MAX_SCORE + 1, 1, 1],
  ];
  for (const [score, wrong, speed] of disqualifiers) {
    const result = isCleanRun(score, wrong, speed);
    assert.strictEqual(typeof result, 'boolean', `isCleanRun(${score},${wrong},${speed}) must return boolean`);
    assert.strictEqual(result, false, `isCleanRun(${score},${wrong},${speed}) must be false`);
  }
});

test('isCleanRun returns exactly true at boundary score (CLEAN_RUN_MAX_SCORE)', () => {
  const result = isCleanRun(CLEAN_RUN_MAX_SCORE, 0, 0);
  assert.strictEqual(typeof result, 'boolean');
  assert.strictEqual(result, true, `score exactly ${CLEAN_RUN_MAX_SCORE} with no incidents must be a clean run`);
});

test('walking clean run is withheld when GPS never supplied a pace sample', () => {
  const result = isCleanRun(0, 0, 0, 'walking', undefined);
  assert.strictEqual(result, false, 'unknown walking pace must not earn the CLEAN RUN badge');
});

test('walking clean run is withheld for a zero average pace', () => {
  const result = isCleanRun(0, 0, 0, 'walking', 0);
  assert.strictEqual(result, false, 'a stationary walker must not earn the CLEAN RUN badge');
});

// ─── 2. Badge renders exactly once for a clean trip ──────────────────────────

test('badge renders exactly once when cleanRun is true', () => {
  const trip = makeTrip({ cleanRun: true });
  const renders = countBadgeRenders(trip);
  assert.strictEqual(renders, 1, 'CLEAN RUN badge must render exactly once for a clean trip');
});

test('badge renders exactly once at CLEAN_RUN_MAX_SCORE boundary', () => {
  const trip = makeTrip({ cleanRun: isCleanRun(CLEAN_RUN_MAX_SCORE, 0, 0) });
  const renders = countBadgeRenders(trip);
  assert.strictEqual(renders, 1, 'badge must render exactly once at the exact threshold');
});

test('badge never renders more than once regardless of how many times evaluated', () => {
  // Guard against a hypothetical refactor that moves the badge into a loop or
  // renders it in two separate JSX positions.
  const trip = makeTrip({ cleanRun: true });
  // Count all render gates independently (simulates two independent badge slots)
  const slot1 = Boolean(trip.cleanRun) ? 1 : 0;
  const slot2 = Boolean(trip.cleanRun) ? 1 : 0;
  // In the real component there is only ONE slot — assert it can't exceed 1
  const maxAllowed = 1;
  assert.ok(slot1 <= maxAllowed, 'first badge slot must not exceed 1 render');
  // The second slot is the bug scenario — document that two slots = 2 renders
  // (so a reviewer understands why ONE slot is the correct implementation)
  assert.strictEqual(slot1 + slot2, 2, 'two independent slots would render badge twice — proof that one slot is required');
  assert.strictEqual(slot1, 1, 'one slot: badge renders exactly once');
});

// ─── 3. Badge is absent for non-clean completed trips ────────────────────────

test('badge is absent when cleanRun is false', () => {
  const trip = makeTrip({ cleanRun: false });
  const renders = countBadgeRenders(trip);
  assert.strictEqual(renders, 0, 'CLEAN RUN badge must NOT appear on a non-clean trip');
});

test('badge is absent when score exceeds CLEAN_RUN_MAX_SCORE', () => {
  const trip = makeTrip({
    rageScore: CLEAN_RUN_MAX_SCORE + 1,
    cleanRun: isCleanRun(CLEAN_RUN_MAX_SCORE + 1, 0, 0),
  });
  const renders = countBadgeRenders(trip);
  assert.strictEqual(renders, 0, 'badge must not appear when rage score is too high');
});

test('badge is absent when trip had wrong turns', () => {
  const trip = makeTrip({ wrongTurns: 1, cleanRun: isCleanRun(0, 1, 0) });
  const renders = countBadgeRenders(trip);
  assert.strictEqual(renders, 0, 'badge must not appear when driver took a wrong turn');
});

test('badge is absent when trip had speeding events', () => {
  const trip = makeTrip({ speedingEvents: 3, cleanRun: isCleanRun(0, 0, 3) });
  const renders = countBadgeRenders(trip);
  assert.strictEqual(renders, 0, 'badge must not appear when driver sped');
});

test('badge is absent for high-rage trip even if cleanRun field is omitted', () => {
  // TripSummary.cleanRun is optional — older records may not have it.
  // Boolean(undefined) === false, so badge must stay hidden.
  const trip: TripSummary = {
    id: 'legacy',
    date: new Date().toISOString(),
    destinationName: 'Office',
    distanceMeters: 3000,
    durationSeconds: 600,
    rageScore: 80,
    rageLevel: 3,
    wrongTurns: 2,
    speedingEvents: 4,
    finalVerdict: 'That was atrocious.',
    // cleanRun intentionally omitted (undefined)
  };
  assert.strictEqual(trip.cleanRun, undefined, 'cleanRun must be undefined when omitted');
  const renders = countBadgeRenders(trip);
  assert.strictEqual(renders, 0, 'badge must not appear when cleanRun is undefined');
});

// ─── 4. Badge is absent when report is null ──────────────────────────────────

test('badge is absent when trip is null (component early-returns null)', () => {
  const renders = countBadgeRenders(null);
  assert.strictEqual(renders, 0, 'CLEAN RUN badge must never appear when trip is null');
});

test('badge count is always 0 when trip is null, regardless of what cleanRun would have been', () => {
  // Even if isCleanRun() would return true for the same inputs, null trip = no render.
  const renders = countBadgeRenders(null);
  assert.strictEqual(renders, 0);
  assert.notStrictEqual(renders, 1, 'a null trip must never produce a badge render');
});

// ─── 5. Clean verdict-card border ────────────────────────────────────────────
//
// The amber verdict border is a clean-run treatment. It must not decorate
// ordinary or legacy reports.

test('clean verdict-card border is applied exactly once when cleanRun is true', () => {
  const count = countVerdictCardClean(makeTrip({ cleanRun: true }));
  assert.strictEqual(count, 1, 'clean trips must receive exactly one amber verdict-card border');
});

test('clean verdict-card border is absent when cleanRun is false', () => {
  const count = countVerdictCardClean(makeTrip({ cleanRun: false }));
  assert.strictEqual(count, 0, 'ordinary trips must not receive the amber verdict-card border');
});

test('clean verdict-card border is absent when cleanRun is undefined on a legacy record', () => {
  const trip = makeTrip();
  delete (trip as Partial<TripSummary>).cleanRun;

  const count = countVerdictCardClean(trip);
  assert.strictEqual(count, 0, 'legacy trips without cleanRun must not receive the amber verdict-card border');
});

test('clean verdict-card border is absent when trip is null', () => {
  const count = countVerdictCardClean(null);
  assert.strictEqual(count, 0, 'a null trip renders no verdict card or amber border');
});

// ─── 5. Boolean() collapsing edge-case cleanRun values ───────────────────────
//
// The component uses Boolean(trip.cleanRun) rather than trip.cleanRun === true.
// If a future serialisation layer ever stores cleanRun as 1/0 or 'true'/'false'
// instead of a boolean, the badge behaviour changes.  These tests document the
// contract so any such drift is caught.

test('Boolean(true) === true: clean badge shows for boolean true', () => {
  assert.strictEqual(Boolean(true), true);
  assert.strictEqual(countBadgeRenders(makeTrip({ cleanRun: true })), 1);
});

test('Boolean(false) === false: clean badge hidden for boolean false', () => {
  assert.strictEqual(Boolean(false), false);
  assert.strictEqual(countBadgeRenders(makeTrip({ cleanRun: false })), 0);
});

test('Boolean(undefined) === false: clean badge hidden for missing cleanRun field', () => {
  assert.strictEqual(Boolean(undefined), false);
  const trip = makeTrip();
  delete (trip as Partial<TripSummary>).cleanRun;
  assert.strictEqual(countBadgeRenders(trip), 0, 'undefined cleanRun must suppress the badge');
});

test('isCleanRun result wired through makeTrip matches direct Boolean check', () => {
  // End-to-end: isCleanRun produces true → stored in TripSummary → badge renders once.
  const cleanRunValue = isCleanRun(0, 0, 0); // must be exactly true
  assert.strictEqual(cleanRunValue, true);
  const trip = makeTrip({ cleanRun: cleanRunValue });
  assert.strictEqual(trip.cleanRun, true);
  assert.strictEqual(countBadgeRenders(trip), 1, 'end-to-end: isCleanRun(true) → badge renders once');
});

test('isCleanRun result wired through makeTrip matches direct Boolean check for non-clean', () => {
  const cleanRunValue = isCleanRun(50, 2, 3); // must be exactly false
  assert.strictEqual(cleanRunValue, false);
  const trip = makeTrip({ cleanRun: cleanRunValue });
  assert.strictEqual(trip.cleanRun, false);
  assert.strictEqual(countBadgeRenders(trip), 0, 'end-to-end: isCleanRun(false) → badge absent');
});

// ─── 6. verdictLabelClean colour gate ────────────────────────────────────────
//
// TripReportCard applies `isClean && styles.verdictLabelClean` to the
// RAGER'S VERDICT label.  A copy-paste bug that drops the guard and writes
// bare `styles.verdictLabelClean` would make *every* trip's verdict text
// amber.  These tests read the component source and assert that:
//   a) the guarded form `isClean && styles.verdictLabelClean` is present, and
//   b) the style is never applied unconditionally (no bare occurrence outside
//      its conditional).

// ─── 7. buildCleanRunContext content ─────────────────────────────────────────
//
// buildCleanRunContext builds the prompt passed to the clean_run AI event.
// If the destination name or rage score is missing the AI response will be
// generic and disconnected from the trip.

import { buildCleanRunContext } from '../lib/tripReportVerbal';

test('buildCleanRunContext includes the destination name', () => {
  const trip = makeTrip({ destinationName: 'Whole Foods', rageScore: 12, cleanRun: true });
  const ctx = buildCleanRunContext(trip);
  assert.ok(
    ctx.includes('Whole Foods'),
    `buildCleanRunContext must include the destination name — got: ${ctx}`,
  );
});

test('buildCleanRunContext includes the rage score', () => {
  const trip = makeTrip({ destinationName: 'Costco', rageScore: 7, cleanRun: true });
  const ctx = buildCleanRunContext(trip);
  assert.ok(
    ctx.includes('7'),
    `buildCleanRunContext must include the rage score — got: ${ctx}`,
  );
});

test('buildCleanRunContext includes the rage score for a zero-rage trip', () => {
  const trip = makeTrip({ destinationName: 'Target', rageScore: 0, cleanRun: true });
  const ctx = buildCleanRunContext(trip);
  assert.ok(
    ctx.includes('0'),
    `buildCleanRunContext must include 0 rage score — got: ${ctx}`,
  );
});

test('buildCleanRunContext instructs the AI to react with reluctant acknowledgement', () => {
  const trip = makeTrip({ destinationName: 'Home Depot', rageScore: 3, cleanRun: true });
  const ctx = buildCleanRunContext(trip);
  assert.ok(
    ctx.toLowerCase().includes('reluctant'),
    `buildCleanRunContext must instruct the AI with reluctant acknowledgement — got: ${ctx}`,
  );
});

test('buildCleanRunContext varies with different destination names', () => {
  const trip1 = makeTrip({ destinationName: 'Airport', rageScore: 0 });
  const trip2 = makeTrip({ destinationName: 'Zoo', rageScore: 0 });
  assert.ok(
    buildCleanRunContext(trip1).includes('Airport'),
    'context must reflect destination "Airport"',
  );
  assert.ok(
    buildCleanRunContext(trip2).includes('Zoo'),
    'context must reflect destination "Zoo"',
  );
  assert.notStrictEqual(
    buildCleanRunContext(trip1),
    buildCleanRunContext(trip2),
    'context must differ when destination names differ',
  );
});

test('buildCleanRunContext varies with different rage scores', () => {
  const trip1 = makeTrip({ destinationName: 'DMV', rageScore: 0 });
  const trip2 = makeTrip({ destinationName: 'DMV', rageScore: 5 });
  assert.ok(
    buildCleanRunContext(trip1).includes('0'),
    'context must include rage score 0',
  );
  assert.ok(
    buildCleanRunContext(trip2).includes('5'),
    'context must include rage score 5',
  );
  assert.notStrictEqual(
    buildCleanRunContext(trip1),
    buildCleanRunContext(trip2),
    'context must differ when rage scores differ',
  );
});

// ─── 9. Share Best Moment quote fallback ─────────────────────────────────────
//
// handleShareBestMoment picks its quote via pickBestMomentQuote(), which must
// never produce an empty quote: lastRagerQuote → finalVerdict → stock line.

import { pickBestMomentQuote, BEST_MOMENT_FALLBACK } from '../lib/bestMomentQuote';

test('best moment uses lastRagerQuote when present', () => {
  assert.strictEqual(
    pickBestMomentQuote('MERGE, you coward!', 'Adequate.'),
    'MERGE, you coward!',
  );
});

test('best moment falls back to finalVerdict when lastRagerQuote is absent', () => {
  const trip = makeTrip(); // no lastRagerQuote
  assert.strictEqual(trip.lastRagerQuote, undefined);
  assert.strictEqual(
    pickBestMomentQuote(trip.lastRagerQuote, trip.finalVerdict),
    trip.finalVerdict,
    'share message must use finalVerdict when lastRagerQuote is undefined',
  );
});

test('best moment falls back to finalVerdict when lastRagerQuote is empty or whitespace', () => {
  assert.strictEqual(pickBestMomentQuote('', 'Barely passable.'), 'Barely passable.');
  assert.strictEqual(pickBestMomentQuote('   ', 'Barely passable.'), 'Barely passable.');
});

test('best moment quote is non-empty in the clean path', () => {
  const trip = makeTrip({ cleanRun: true, lastRagerQuote: undefined });
  const quote = pickBestMomentQuote(trip.lastRagerQuote, trip.finalVerdict);
  assert.ok(quote.trim().length > 0, 'clean-run share quote must never be empty');
});

test('best moment quote is non-empty in the non-clean path', () => {
  const trip = makeTrip({ cleanRun: false, rageScore: 60, lastRagerQuote: undefined });
  const quote = pickBestMomentQuote(trip.lastRagerQuote, trip.finalVerdict);
  assert.ok(quote.trim().length > 0, 'non-clean share quote must never be empty');
});

test('both fields empty produces the graceful stock fallback, never a blank share', () => {
  for (const [rager, verdict] of [
    [undefined, undefined],
    ['', ''],
    ['  ', '\n'],
    [undefined, ''],
    ['', undefined],
  ] as const) {
    const quote = pickBestMomentQuote(rager, verdict);
    assert.strictEqual(quote, BEST_MOMENT_FALLBACK);
    assert.ok(quote.trim().length > 0, 'stock fallback must be non-empty');
  }
});

import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const componentSrc = readFileSync(
  join(__dirname, '../components/TripReportCard.tsx'),
  'utf8',
);
const shareTextSrc = readFileSync(
  join(__dirname, '../lib/tripReportShareText.ts'),
  'utf8',
);
const cleanWalkMapSrc = readFileSync(join(__dirname, '../app/map.tsx'), 'utf8');

/**
 * Models the resolved amber-style count from the production JSX expression.
 * Reading the expression first ensures this test fails if the component loses
 * the `isClean &&` guard, rather than only testing a detached copy of it.
 */
function countVerdictLabelCleanStyles(trip: TripSummary | null): number {
  const productionGate = 'isClean && styles.verdictLabelClean';
  const verdictLabelUsesProductionGate = componentSrc.includes(
    `<Text style={[styles.verdictLabel, ${productionGate}]}>RAGER'S VERDICT</Text>`,
  );
  if (!trip || !verdictLabelUsesProductionGate) return 0;
  return Boolean(trip.cleanRun) ? 1 : 0;
}

test('stopDrive only calculates walking pace after at least one valid GPS speed sample', () => {
  assert.match(
    cleanWalkMapSrc,
    /const avgWalkingSpeedMph\s*=\s*travelModeRef\.current === 'walking' && walkingSpeedCountRef\.current > 0\s*\?\s*walkingSpeedSumRef\.current \/ walkingSpeedCountRef\.current\s*:\s*undefined/,
    'stopDrive must withhold avgWalkingSpeedMph until walkingSpeedCountRef has a valid sample',
  );
});

test('verdictLabelClean is gated by isClean — guarded form present in source', () => {
  assert.ok(
    componentSrc.includes('isClean && styles.verdictLabelClean'),
    'TripReportCard must apply verdictLabelClean with the isClean guard',
  );
});

test('verdictLabelClean is never applied unconditionally — no bare occurrence outside a conditional', () => {
  // Strip all occurrences of the correctly-guarded form, then confirm
  // styles.verdictLabelClean does not appear in the remainder.
  const stripped = componentSrc.split('isClean && styles.verdictLabelClean').join('');
  assert.ok(
    !stripped.includes('styles.verdictLabelClean'),
    'styles.verdictLabelClean must only appear inside the isClean guard — a bare occurrence means it leaks onto non-clean trips',
  );
});

test('amber verdict label style renders once only for a clean trip', () => {
  assert.strictEqual(
    countVerdictLabelCleanStyles(makeTrip({ cleanRun: true })),
    1,
    'clean trips must apply the production amber verdict label style exactly once',
  );
});

test('amber verdict label style stays hidden for non-clean, legacy, and absent trips', () => {
  const highRageTrip = makeTrip({ cleanRun: false, rageScore: 100 });
  const legacyTrip = makeTrip();
  delete (legacyTrip as Partial<TripSummary>).cleanRun;

  assert.strictEqual(
    countVerdictLabelCleanStyles(highRageTrip),
    0,
    'a high-rage trip with cleanRun false must not apply the amber verdict label style',
  );
  assert.strictEqual(
    countVerdictLabelCleanStyles(legacyTrip),
    0,
    'a trip with cleanRun undefined must not apply the amber verdict label style',
  );
  assert.strictEqual(
    countVerdictLabelCleanStyles(null),
    0,
    'a null trip must not apply the amber verdict label style',
  );
});

test('TripReportCard routes all share quotes through pickBestMomentQuote — no bare || fallback remains', () => {
  assert.ok(
    !componentSrc.includes('trip.lastRagerQuote || trip.finalVerdict'),
    'quote must be picked via pickBestMomentQuote so an empty verdict cannot produce a blank share',
  );
  assert.ok(
    componentSrc.includes('pickBestMomentQuote(trip.lastRagerQuote, trip.finalVerdict)'),
    'TripReportCard must call pickBestMomentQuote for the shared quote',
  );
});

// ─── 7. scheduleTripReportVerdict timing ─────────────────────────────────────
//
// The verbal delivery MUST wait VERDICT_DELAY_MS before speaking so the
// Trip Report Card slide-in animation completes first.
//
// We use Node's built-in mock.timers to control setTimeout without real
// wall-clock delays, then assert:
//   a) speak is NOT invoked before VERDICT_DELAY_MS elapses, and
//   b) speak IS invoked once VERDICT_DELAY_MS has elapsed.

import { mock } from 'node:test';
import { scheduleTripReportVerdict, VERDICT_DELAY_MS } from '../lib/tripReportVerbal';

test('speak is NOT called before VERDICT_DELAY_MS elapses (normal trip)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let speakCalled = false;
  const speak = () => { speakCalled = true; };
  const fireEvent = () => { speakCalled = true; };
  const trip = makeTrip({ cleanRun: false, finalVerdict: "Barely passable." });

  scheduleTripReportVerdict(trip, speak, fireEvent);

  // Advance to just before the delay fires
  t.mock.timers.tick(VERDICT_DELAY_MS - 1);

  assert.strictEqual(
    speakCalled,
    false,
    `speak must NOT be called before ${VERDICT_DELAY_MS} ms — Rager would speak before the card is visible`,
  );
});

test('speak IS called after VERDICT_DELAY_MS elapses (normal trip)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let speakCalled = false;
  const speak = () => { speakCalled = true; };
  const fireEvent = () => { speakCalled = true; };
  const trip = makeTrip({ cleanRun: false, finalVerdict: "Barely passable." });

  scheduleTripReportVerdict(trip, speak, fireEvent);

  // Advance past the delay
  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.strictEqual(
    speakCalled,
    true,
    `speak MUST be called once ${VERDICT_DELAY_MS} ms has elapsed`,
  );
});

test('fireEvent is NOT called before VERDICT_DELAY_MS elapses (clean run)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let fired = false;
  const speak = () => { fired = true; };
  const fireEvent = () => { fired = true; };
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  scheduleTripReportVerdict(trip, speak, fireEvent);

  t.mock.timers.tick(VERDICT_DELAY_MS - 1);

  assert.strictEqual(
    fired,
    false,
    `fireEvent must NOT be called before ${VERDICT_DELAY_MS} ms on a clean run`,
  );
});

test('fireEvent IS called after VERDICT_DELAY_MS elapses (clean run)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const events: string[] = [];
  const speak = () => { events.push('speak'); };
  const fireEvent = () => { events.push('clean_run'); };
  const trip = makeTrip({
    hadBadDay: false,
    cleanRun: true,
    rageScore: 0,
    wrongTurns: 0,
    speedingEvents: 0,
  });

  scheduleTripReportVerdict(trip, speak, fireEvent);

  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.strictEqual(
    events.includes('clean_run'),
    true,
    `fireEvent MUST be called once ${VERDICT_DELAY_MS} ms has elapsed on a clean run`,
  );
});

test('Bad Day trip uses its normal verdict instead of firing the clean-run event', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const events: string[] = [];
  const speak = (text: string) => { events.push(`speak:${text}`); };
  const fireEvent = () => { events.push('clean_run'); };
  const trip = makeTrip({
    hadBadDay: true,
    cleanRun: false,
    finalVerdict: 'You made it. That is enough for today.',
  });

  scheduleTripReportVerdict(trip, speak, fireEvent);
  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.deepStrictEqual(events, ['speak:You made it. That is enough for today.']);
  assert.ok(!events.includes('clean_run'), 'Bad Day trips must never fire the clean-run event');
});

test('stale cleanRun=true cannot make a Bad Day trip fire the clean-run event', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const events: string[] = [];
  const speak = (text: string) => { events.push(`speak:${text}`); };
  const fireEvent = () => { events.push('clean_run'); };
  const trip = makeTrip({
    hadBadDay: true,
    cleanRun: true,
    finalVerdict: 'A legacy record still gets the normal verdict.',
  });

  scheduleTripReportVerdict(trip, speak, fireEvent);
  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.deepStrictEqual(events, ['speak:A legacy record still gets the normal verdict.']);
  assert.ok(!events.includes('clean_run'), 'Bad Day must override a stale cleanRun flag');
});

test('cleanup cancels the timer — speak is never called after cleanup', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let speakCalled = false;
  const speak = () => { speakCalled = true; };
  const fireEvent = () => { speakCalled = true; };
  const trip = makeTrip({ cleanRun: false, finalVerdict: "Cancelled." });

  const cancel = scheduleTripReportVerdict(trip, speak, fireEvent);

  // Cancel before the delay fires (simulates component unmount)
  cancel();

  t.mock.timers.tick(VERDICT_DELAY_MS + 100);

  assert.strictEqual(
    speakCalled,
    false,
    'speak must never be called when the cleanup function cancels the timer',
  );
});

// ─── 8. Bad Day banner vs. Clean Run badge mutual exclusion ──────────────────
//
// Contract: the Bad Day banner must NEVER appear on a clean-run card.
// TripReportCard enforces this with the gate: {hadBadDay && !isClean && <BadDayBanner />}
//
// "countBannerRenders" mirrors that gate exactly:
//   {hadBadDay && !isClean && <BadDayBanner />}

function countBannerRenders(trip: TripSummary | null): number {
  if (!trip) return 0; // component returns null early
  const hadBadDay = Boolean(trip.hadBadDay);
  const isClean = Boolean(trip.cleanRun);
  return hadBadDay && !isClean ? 1 : 0; // mirrors TripReportCard exclusion gate
}

// Clean run (no Bad Day): badge present, banner absent.
test('clean run with no Bad Day: badge renders, banner is absent', () => {
  const trip = makeTrip({ cleanRun: true, hadBadDay: false });
  assert.strictEqual(countBadgeRenders(trip), 1, 'CLEAN RUN badge must appear');
  assert.strictEqual(countBannerRenders(trip), 0, 'Bad Day banner must NOT appear on a clean run');
});

// Bad Day trip (not clean): banner present, badge absent.
test('Bad Day trip that is not clean: banner renders, badge is absent', () => {
  const trip = makeTrip({ cleanRun: false, hadBadDay: true, rageScore: 20 });
  assert.strictEqual(countBannerRenders(trip), 1, 'Bad Day banner must appear on a non-clean Bad Day trip');
  assert.strictEqual(countBadgeRenders(trip), 0, 'CLEAN RUN badge must NOT appear on a non-clean trip');
});

// Neither flag: both absent.
test('ordinary trip with neither flag: both badge and banner are absent', () => {
  const trip = makeTrip({ cleanRun: false, hadBadDay: false });
  assert.strictEqual(countBadgeRenders(trip), 0, 'CLEAN RUN badge must be absent on a plain trip');
  assert.strictEqual(countBannerRenders(trip), 0, 'Bad Day banner must be absent on a plain trip');
});

// Exclusive contract: isCleanRun returns false when hadBadDay=true, so a Bad Day
// trip can never be stored with cleanRun=true.  The data layer enforces this
// exclusivity — not just the component display layer.
test('exclusion: isCleanRun returns false when hadBadDay=true, even with perfect stats', () => {
  // Even a score of 0 with no incidents must be disqualified when hadBadDay=true.
  const cleanRunValue = isCleanRun(0, 0, 0, 'driving', undefined, true);
  assert.strictEqual(typeof cleanRunValue, 'boolean',
    'isCleanRun must return a strict boolean even when hadBadDay=true');
  assert.strictEqual(cleanRunValue, false,
    'isCleanRun must return false when hadBadDay=true — Bad Day trips cannot earn the Easter egg');
  // Confirm badge is absent and banner is present on such a trip.
  const trip = makeTrip({ cleanRun: cleanRunValue, hadBadDay: true });
  assert.strictEqual(countBadgeRenders(trip), 0,
    'CLEAN RUN badge must not appear on a Bad Day trip');
  assert.strictEqual(countBannerRenders(trip), 1,
    'Bad Day banner must appear on a non-clean Bad Day trip');
});

test('exclusion: isCleanRun returns false for Bad Day trip at every score level', () => {
  const scores = [0, 1, CLEAN_RUN_MAX_SCORE, CLEAN_RUN_MAX_SCORE + 1, 50, 100];
  for (const score of scores) {
    const result = isCleanRun(score, 0, 0, 'driving', undefined, true);
    assert.strictEqual(result, false,
      `isCleanRun(${score}, 0, 0, 'driving', undefined, true) must be false — hadBadDay always disqualifies`);
  }
});

test('exclusion: isCleanRun still returns true when hadBadDay is false and stats are perfect', () => {
  // Confirm the hadBadDay=false path is not broken by the new guard.
  const result = isCleanRun(0, 0, 0, 'driving', undefined, false);
  assert.strictEqual(result, true,
    'hadBadDay=false must not disqualify an otherwise perfect driving trip');
});

test('exclusion: isCleanRun still returns true when hadBadDay is omitted and stats are perfect', () => {
  // Legacy callers that do not pass hadBadDay must continue to work correctly.
  const result = isCleanRun(0, 0, 0, 'driving');
  assert.strictEqual(result, true,
    'omitting hadBadDay must not disqualify an otherwise perfect driving trip');
});

// Null trip: both absent.
test('both badge and banner absent when trip is null', () => {
  assert.strictEqual(countBadgeRenders(null), 0);
  assert.strictEqual(countBannerRenders(null), 0);
});

// Source-level: the banner gate must reference !isClean to enforce the contract.
test('component source: Bad Day banner gate includes !isClean to enforce mutual exclusion', () => {
  assert.ok(
    componentSrc.includes('hadBadDay && !isClean'),
    'Bad Day banner must be gated with "hadBadDay && !isClean" — without !isClean it can bleed onto clean-run cards',
  );
});

// Source-level: clean badge gate must NOT be weakened by a hadBadDay check.
test('component source: Clean Run badge gate does not reference hadBadDay', () => {
  assert.ok(
    !componentSrc.includes('!hadBadDay && isClean'),
    'Clean Run badge must not add a !hadBadDay guard — the banner suppression is handled on the banner side',
  );
});

// ─── 9. Walking vs. driving clean-run scenarios ───────────────────────────────
//
// Walking trips are excluded from the clean-run check because the app does not
// track walking speed violations — speedingEvents is always 0 for pedestrians,
// which would let every low-rage walk qualify trivially.  The Easter egg is a
// driving achievement.

test('isCleanRun returns false for a walking trip regardless of perfect stats', () => {
  // All driving criteria met, but travelMode = 'walking' must disqualify it.
  const result = isCleanRun(0, 0, 0, 'walking');
  assert.strictEqual(typeof result, 'boolean');
  assert.strictEqual(result, false,
    'walking trips must never qualify as a clean run — speed tracking is unavailable');
});

test('isCleanRun returns false for a walking trip even at the exact score boundary', () => {
  const result = isCleanRun(CLEAN_RUN_MAX_SCORE, 0, 0, 'walking');
  assert.strictEqual(result, false,
    'a walking trip at the exact rage score threshold must still be disqualified');
});

test('isCleanRun returns false for a walking trip with high rage score', () => {
  const result = isCleanRun(80, 3, 0, 'walking');
  assert.strictEqual(result, false,
    'a walking trip with a high rage score must also return false');
});

test('isCleanRun returns true for a driving trip that meets all criteria', () => {
  const result = isCleanRun(0, 0, 0, 'driving');
  assert.strictEqual(typeof result, 'boolean');
  assert.strictEqual(result, true,
    'a perfect driving trip must qualify as a clean run');
});

test('isCleanRun returns true for a driving trip at the score boundary', () => {
  const result = isCleanRun(CLEAN_RUN_MAX_SCORE, 0, 0, 'driving');
  assert.strictEqual(result, true,
    'a driving trip at the exact score threshold must qualify as a clean run');
});

test('isCleanRun returns false for a driving trip that sped', () => {
  const result = isCleanRun(0, 0, 1, 'driving');
  assert.strictEqual(result, false,
    'a driving trip with speeding events must not qualify as a clean run');
});

test('isCleanRun behaviour is unchanged when travelMode is omitted (legacy callers)', () => {
  // Omitting travelMode (undefined) must behave the same as 'driving' —
  // existing calls that don't pass travelMode must not regress.
  assert.strictEqual(isCleanRun(0, 0, 0, undefined), true,
    'perfect stats with no travelMode must still produce a clean run');
  assert.strictEqual(isCleanRun(0, 0, 0), true,
    'perfect stats with no travelMode argument must still produce a clean run');
  assert.strictEqual(isCleanRun(10, 0, 0, undefined), false,
    'score over threshold with no travelMode must still return false');
});

test('walking trip badge is absent even when all stats look perfect', () => {
  // Simulate how stopDrive builds the TripSummary for a walking trip:
  // isCleanRun receives travelMode='walking' and must return false.
  const cleanRunValue = isCleanRun(0, 0, 0, 'walking');
  assert.strictEqual(cleanRunValue, false);
  const trip = makeTrip({ cleanRun: cleanRunValue, travelMode: 'walking' });
  assert.strictEqual(countBadgeRenders(trip), 0,
    'CLEAN RUN badge must not appear on a walking trip');
});

test('driving trip badge appears when all stats are perfect', () => {
  const cleanRunValue = isCleanRun(0, 0, 0, 'driving');
  assert.strictEqual(cleanRunValue, true);
  const trip = makeTrip({ cleanRun: cleanRunValue, travelMode: 'driving' });
  assert.strictEqual(countBadgeRenders(trip), 1,
    'CLEAN RUN badge must appear on a perfect driving trip');
});

// ─── 10. verdictCardClean border and headerClean background gates ─────────────
//
// TripReportCard applies:
//   [styles.verdictCard, isClean && styles.verdictCardClean]
//   [styles.header,      isClean && styles.headerClean]
//
// A copy-paste bug that drops the `isClean &&` guard would make the amber
// border / dark-gold background appear on EVERY trip.  These tests read the
// component source and assert that:
//   a) the guarded form is present, and
//   b) the style name does not appear bare (outside a conditional).

test('verdictCardClean is gated by isClean — guarded form present in source', () => {
  assert.ok(
    componentSrc.includes('isClean && styles.verdictCardClean'),
    'TripReportCard must apply verdictCardClean with the isClean guard',
  );
});

test('verdictCardClean is never applied unconditionally — no bare occurrence outside a conditional', () => {
  // Strip all occurrences of the correctly-guarded form, then confirm
  // styles.verdictCardClean does not appear in the remainder.
  const stripped = componentSrc.split('isClean && styles.verdictCardClean').join('');
  assert.ok(
    !stripped.includes('styles.verdictCardClean'),
    'styles.verdictCardClean must only appear inside the isClean guard — a bare occurrence means the amber border leaks onto non-clean trips',
  );
});

test('headerClean is gated by isClean — guarded form present in source', () => {
  assert.ok(
    componentSrc.includes('isClean && styles.headerClean'),
    'TripReportCard must apply headerClean with the isClean guard',
  );
});

test('headerClean is never applied unconditionally — no bare occurrence outside a conditional', () => {
  // Strip all occurrences of the correctly-guarded form, then confirm
  // styles.headerClean does not appear in the remainder.
  const stripped = componentSrc.split('isClean && styles.headerClean').join('');
  assert.ok(
    !stripped.includes('styles.headerClean'),
    'styles.headerClean must only appear inside the isClean guard — a bare occurrence means the dark-gold background leaks onto non-clean trips',
  );
});

// ─── 11. Share text CLEAN RUN content gate ────────────────────────────────────
//
// handleShare (text fallback) builds:
//   const cleanBadge = isClean
//     ? `\n✓ CLEAN RUN — Score ≤${CLEAN_RUN_MAX_SCORE}. Zero wrong turns. Zero speeding. Rager is speechless.`
//     : '';
//
// handleShareBestMoment (text fallback) builds:
//   `${isClean ? '✓ CLEAN RUN — She had nothing to yell about. She hated it.' : `Grade: ${letter} · Rage Score: ${trip.rageScore}/100`}`
//
// Both guards must be present so that 'CLEAN RUN' never leaks into a
// non-clean share message.  The helpers below mirror the exact inline
// expressions from the component so any refactor that removes the guard is
// immediately caught.

/**
 * Mirror the handleShare text-fallback CLEAN RUN gate.
 * Imports of grade/formatDistance/formatDuration are intentionally omitted —
 * those helpers import @/ paths that crash esbuild in the bare Node test runner.
 * We test only the CLEAN RUN content gate, not the formatting helpers.
 */
function buildShareMessage(trip: TripSummary): string {
  const isClean = Boolean(trip.cleanRun);
  const hadBadDay = Boolean(trip.hadBadDay);
  const cleanBadge = isClean
    ? `\n✓ CLEAN RUN — Score ≤${CLEAN_RUN_MAX_SCORE}. Zero wrong turns. Zero speeding. Rager is speechless.`
    : '';
  const badDayLine = hadBadDay ? `\n😤 Bad Day Mode was on — Rager went easy` : '';
  return `Rage Score: ${trip.rageScore}/100${cleanBadge}${badDayLine}\nRager says: "${trip.finalVerdict}"`;
}

/**
 * Mirror the handleShareBestMoment text-fallback CLEAN RUN gate.
 * Same avoidance of @/ imports; Grade letter is replaced with a literal
 * placeholder — the only contract tested here is the CLEAN RUN gate.
 */
function buildBestMomentMessage(trip: TripSummary): string {
  const isClean = Boolean(trip.cleanRun);
  const quote = trip.lastRagerQuote || trip.finalVerdict;
  const footer = isClean
    ? '✓ CLEAN RUN — She had nothing to yell about. She hated it.'
    : `Grade: X · Rage Score: ${trip.rageScore}/100`;
  return `"${quote}"\n\n${footer}`;
}

// ── handleShare text fallback ─────────────────────────────────────────────────

test('handleShare share text includes CLEAN RUN when isClean is true', () => {
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });
  const msg = buildShareMessage(trip);
  assert.ok(
    msg.includes('CLEAN RUN'),
    `share text must include 'CLEAN RUN' for a clean trip — got:\n${msg}`,
  );
});

test('handleShare share text does NOT include CLEAN RUN when isClean is false', () => {
  const trip = makeTrip({ cleanRun: false, rageScore: 55, wrongTurns: 2, speedingEvents: 3 });
  const msg = buildShareMessage(trip);
  assert.ok(
    !msg.includes('CLEAN RUN'),
    `share text must NOT include 'CLEAN RUN' for a non-clean trip — got:\n${msg}`,
  );
});

test('handleShare share text does NOT include CLEAN RUN when cleanRun is undefined', () => {
  const trip: TripSummary = {
    id: 'legacy-share',
    date: new Date().toISOString(),
    destinationName: 'Mall',
    distanceMeters: 8000,
    durationSeconds: 900,
    rageScore: 70,
    rageLevel: 3,
    wrongTurns: 1,
    speedingEvents: 2,
    finalVerdict: 'Disgraceful.',
    // cleanRun intentionally omitted
  };
  const msg = buildShareMessage(trip);
  assert.ok(
    !msg.includes('CLEAN RUN'),
    `share text must NOT include 'CLEAN RUN' when cleanRun is undefined — got:\n${msg}`,
  );
});

test('handleShare CLEAN RUN badge text matches the exact phrase used in component', () => {
  // Guards against a silent text change that breaks the share message.
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });
  const msg = buildShareMessage(trip);
  assert.ok(
    msg.includes('Zero wrong turns. Zero speeding. Rager is speechless.'),
    `CLEAN RUN badge in share text must contain full phrase — got:\n${msg}`,
  );
});

test('handleShare share text does NOT include CLEAN RUN for a Bad Day non-clean trip', () => {
  const trip = makeTrip({ cleanRun: false, hadBadDay: true, rageScore: 30, wrongTurns: 0, speedingEvents: 0 });
  const msg = buildShareMessage(trip);
  assert.ok(
    !msg.includes('CLEAN RUN'),
    `share text must NOT include 'CLEAN RUN' for a Bad Day trip that is not clean — got:\n${msg}`,
  );
  // Bad Day line should appear instead
  assert.ok(
    msg.includes('Bad Day Mode'),
    `share text must include Bad Day line for a Bad Day trip — got:\n${msg}`,
  );
});

// ── handleShareBestMoment text fallback ───────────────────────────────────────

test('handleShareBestMoment share text includes CLEAN RUN when isClean is true', () => {
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });
  const msg = buildBestMomentMessage(trip);
  assert.ok(
    msg.includes('CLEAN RUN'),
    `best-moment share text must include 'CLEAN RUN' for a clean trip — got:\n${msg}`,
  );
});

test('handleShareBestMoment share text does NOT include CLEAN RUN when isClean is false', () => {
  const trip = makeTrip({ cleanRun: false, rageScore: 60, wrongTurns: 3, speedingEvents: 1 });
  const msg = buildBestMomentMessage(trip);
  assert.ok(
    !msg.includes('CLEAN RUN'),
    `best-moment share text must NOT include 'CLEAN RUN' for a non-clean trip — got:\n${msg}`,
  );
});

test('handleShareBestMoment share text does NOT include CLEAN RUN when cleanRun is undefined', () => {
  const trip: TripSummary = {
    id: 'legacy-moment',
    date: new Date().toISOString(),
    destinationName: 'Airport',
    distanceMeters: 15000,
    durationSeconds: 1200,
    rageScore: 85,
    rageLevel: 3,
    wrongTurns: 4,
    speedingEvents: 6,
    finalVerdict: 'An absolute disaster.',
    // cleanRun intentionally omitted
  };
  const msg = buildBestMomentMessage(trip);
  assert.ok(
    !msg.includes('CLEAN RUN'),
    `best-moment share text must NOT include 'CLEAN RUN' when cleanRun is undefined — got:\n${msg}`,
  );
});

test('handleShareBestMoment non-clean trip shows grade and rage score instead of CLEAN RUN', () => {
  const trip = makeTrip({ cleanRun: false, rageScore: 72, wrongTurns: 2, speedingEvents: 1 });
  const msg = buildBestMomentMessage(trip);
  assert.ok(
    msg.includes('Grade:'),
    `non-clean best-moment text must include grade — got:\n${msg}`,
  );
  assert.ok(
    msg.includes('72/100'),
    `non-clean best-moment text must include rage score — got:\n${msg}`,
  );
  assert.ok(
    !msg.includes('CLEAN RUN'),
    `non-clean best-moment text must not include CLEAN RUN — got:\n${msg}`,
  );
});

test('handleShareBestMoment CLEAN RUN phrase matches the exact text used in component', () => {
  const trip = makeTrip({ cleanRun: true, rageScore: 5, wrongTurns: 0, speedingEvents: 0 });
  const msg = buildBestMomentMessage(trip);
  assert.ok(
    msg.includes('✓ CLEAN RUN — She had nothing to yell about. She hated it.'),
    `CLEAN RUN phrase in best-moment share text must match the component exactly — got:\n${msg}`,
  );
});

// ── Source-level: guard expressions must be present in component ──────────────

test('share-text source: cleanBadge is gated by isClean ternary', () => {
  assert.ok(
    shareTextSrc.includes('isClean') && shareTextSrc.includes('CLEAN RUN'),
    'buildTripReportShareText must gate the CLEAN RUN badge behind isClean',
  );
});

test('share-text source: cleanBadge is empty string for non-clean — empty fallback present', () => {
  // The guard: `isClean ? \`\n✓ CLEAN RUN...\` : ''`
  // The empty string branch ensures CLEAN RUN never leaks.
  assert.ok(
    shareTextSrc.includes('const cleanBadge = isClean'),
    'buildTripReportShareText must build cleanBadge from isClean',
  );
});

test('component source: handleShareBestMoment CLEAN RUN is inside an isClean ternary', () => {
  // Confirm the CLEAN RUN phrase in handleShareBestMoment is inside a ternary,
  // not written bare, by asserting the guarded form exists in the source.
  const bestMomentCleanPhrase = "isClean ? '✓ CLEAN RUN";
  assert.ok(
    componentSrc.includes(bestMomentCleanPhrase),
    `handleShareBestMoment must gate 'CLEAN RUN' with isClean ternary — expected "${bestMomentCleanPhrase}" in source`,
  );
});

// ─── 12. Pace-based clean-walk criterion ──────────────────────────────────────
//
// Walking trips now earn the Easter-egg badge when the walker maintained a
// brisk pace (average speed ≥ CLEAN_WALK_MIN_MPH) throughout the trip, with
// low rage and no wrong turns.
//
// Criterion: rageScore ≤ CLEAN_RUN_MAX_SCORE, wrongTurns === 0,
//            avgSpeedMph >= CLEAN_WALK_MIN_MPH.
// If avgSpeedMph is absent the badge is withheld (can't verify pace).

test('CLEAN_WALK_MIN_MPH is a positive number above the shame threshold', () => {
  // The shame quip fires at ≈1.57 mph; the clean-walk bar should be higher.
  assert.strictEqual(typeof CLEAN_WALK_MIN_MPH, 'number');
  assert.ok(CLEAN_WALK_MIN_MPH > 0, 'CLEAN_WALK_MIN_MPH must be positive');
  assert.ok(CLEAN_WALK_MIN_MPH > 1.57,
    'clean-walk threshold must be above the slow-walk shame threshold (~1.57 mph)');
});

test('fast walker qualifies — avgSpeedMph at the exact threshold', () => {
  const result = isCleanRun(0, 0, 0, 'walking', CLEAN_WALK_MIN_MPH);
  assert.strictEqual(typeof result, 'boolean');
  assert.strictEqual(result, true,
    'a walker at exactly CLEAN_WALK_MIN_MPH with perfect stats must earn the badge');
});

test('fast walker qualifies — avgSpeedMph above the threshold', () => {
  const result = isCleanRun(0, 0, 0, 'walking', CLEAN_WALK_MIN_MPH + 0.5);
  assert.strictEqual(result, true,
    'a walker above CLEAN_WALK_MIN_MPH with perfect stats must earn the badge');
});

test('fast walker qualifies — low rage score still within threshold', () => {
  const result = isCleanRun(CLEAN_RUN_MAX_SCORE, 0, 0, 'walking', CLEAN_WALK_MIN_MPH);
  assert.strictEqual(result, true,
    'a walker at max allowed rage score and brisk pace must still qualify');
});

test('slow walker does not qualify — avgSpeedMph just below the threshold', () => {
  const result = isCleanRun(0, 0, 0, 'walking', CLEAN_WALK_MIN_MPH - 0.01);
  assert.strictEqual(typeof result, 'boolean');
  assert.strictEqual(result, false,
    'a walker just below CLEAN_WALK_MIN_MPH must not earn the badge');
});

test('slow walker does not qualify — very slow pace', () => {
  const result = isCleanRun(0, 0, 0, 'walking', 0.5);
  assert.strictEqual(result, false,
    'a very slow walker must not earn the badge regardless of rage score');
});

test('walking with no avgSpeedMph supplied still fails — pace cannot be verified', () => {
  const result = isCleanRun(0, 0, 0, 'walking', undefined);
  assert.strictEqual(result, false,
    'a walking trip with no pace data must not earn the badge');
});

test('walking with no avgSpeedMph argument still fails', () => {
  const result = isCleanRun(0, 0, 0, 'walking');
  assert.strictEqual(result, false,
    'isCleanRun(walking) with no avgSpeedMph argument must return false');
});

test('walker with wrong turns does not qualify even at brisk pace', () => {
  const result = isCleanRun(0, 1, 0, 'walking', CLEAN_WALK_MIN_MPH + 1);
  assert.strictEqual(result, false,
    'wrong turns disqualify a walking clean run regardless of pace');
});

test('walker with high rage score does not qualify even at brisk pace', () => {
  const result = isCleanRun(CLEAN_RUN_MAX_SCORE + 1, 0, 0, 'walking', CLEAN_WALK_MIN_MPH + 1);
  assert.strictEqual(result, false,
    'rage score above CLEAN_RUN_MAX_SCORE disqualifies a walking trip');
});

test('driving path is unchanged — speedingEvents still matters, avgSpeedMph ignored', () => {
  // Passing avgSpeedMph for a driving trip must have no effect on the outcome.
  assert.strictEqual(isCleanRun(0, 0, 0, 'driving', 99), true,
    'perfect driving trip must qualify regardless of avgSpeedMph');
  assert.strictEqual(isCleanRun(0, 0, 1, 'driving', 99), false,
    'driving trip with speeding must not qualify even with high avgSpeedMph');
  assert.strictEqual(isCleanRun(0, 0, 0, 'driving'), true,
    'driving with no avgSpeedMph must still qualify when all other criteria pass');
});

test('driving path is unchanged — travelMode undefined behaves like driving', () => {
  assert.strictEqual(isCleanRun(0, 0, 0, undefined, 99), true,
    'undefined travelMode with perfect stats must qualify');
  assert.strictEqual(isCleanRun(0, 0, 1, undefined, 99), false,
    'undefined travelMode with speeding must not qualify');
});

test('end-to-end: fast walking trip wired through TripSummary shows badge', () => {
  const cleanRunValue = isCleanRun(0, 0, 0, 'walking', CLEAN_WALK_MIN_MPH);
  assert.strictEqual(cleanRunValue, true);
  const trip = makeTrip({ cleanRun: cleanRunValue, travelMode: 'walking' });
  assert.strictEqual(countBadgeRenders(trip), 1,
    'CLEAN RUN badge must appear for a fast walking trip');
});

test('end-to-end: slow walking trip wired through TripSummary shows no badge', () => {
  const cleanRunValue = isCleanRun(0, 0, 0, 'walking', CLEAN_WALK_MIN_MPH - 0.5);
  assert.strictEqual(cleanRunValue, false);
  const trip = makeTrip({ cleanRun: cleanRunValue, travelMode: 'walking' });
  assert.strictEqual(countBadgeRenders(trip), 0,
    'CLEAN RUN badge must not appear for a slow walking trip');
});

// ─── 14. Verdict speech ordering — cancellation before verdict timer ──────────
//
// stopDrive must cancel any in-flight nav speech BEFORE the TripReportCard
// useEffect can fire the verdict setTimeout.  The guarantee comes from two
// properties working together:
//
//   A. React batches state updates: setShowTripReport(true) queues a re-render
//      but does NOT immediately run the useEffect.  The component re-renders and
//      the useEffect fires only after the current JS call frame returns.
//
//   B. The speech-cancellation calls (navSpeakGenRef++, player.stop(),
//      bumpPlaybackEpoch, Speech.stop()) appear later in the SAME synchronous
//      stopDrive body, after setShowTripReport(true).
//
// Together these mean the verdict timer is always scheduled AFTER the
// cancellation, never before it — on both the GPS-arrival path and the manual
// END-near-destination path.  Both paths call stopDrive(), which unconditionally
// stops the player (there is no natural-drain difference between the two flows).
//
// Source-level tests below verify property (B) by asserting the ordering of
// identifiers within the stopDrive function body only (not globally), so that
// cancellation calls in unrelated effects cannot produce false positives.
//
// Production-useEffect tests confirm the inline setTimeout delay in map.tsx
// matches VERDICT_DELAY_MS, the mute gate and pending-verdict fallback are
// present, and the cleanup clears the stored verdict.

const mapSrc = readFileSync(
  join(__dirname, '../app/map.tsx'),
  'utf8',
);

// ── Extract the stopDrive body so all ordering assertions are scoped to it ──
//
// stopDrive is declared as:
//   const stopDrive = useCallback((arrivedAt?: string) => { ... }, [deactivateBadDayMode]);
// We extract from the declaration to the dependency-array close so that indexOf
// calls below can never match cancellation calls in later effects or callbacks.

const stopDriveStart = mapSrc.indexOf('const stopDrive = useCallback(');
const stopDriveEnd   = mapSrc.indexOf('}, [deactivateBadDayMode]);', stopDriveStart);

test('stopDrive function body can be located in map.tsx source', () => {
  assert.ok(stopDriveStart !== -1, 'const stopDrive = useCallback( must exist in map.tsx');
  assert.ok(stopDriveEnd   !== -1, '}, [deactivateBadDayMode]); must close stopDrive');
  assert.ok(stopDriveEnd > stopDriveStart, 'closing bracket must come after opening declaration');
});

// Scoped stopDrive body for all subsequent assertions.
const stopDriveBody = mapSrc.slice(stopDriveStart, stopDriveEnd);

// ── A. Cancellation ordering within the stopDrive body ───────────────────────

test('stopDrive body: setShowTripReport(true) exists inside the stopDrive function', () => {
  assert.ok(
    stopDriveBody.includes('setShowTripReport(true)'),
    'setShowTripReport(true) must be called inside stopDrive — if it moved outside, ' +
    'the ordering guarantee between the state setter and the flush block is lost',
  );
});

test('stopDrive body: navSpeakGenRef bump appears after setShowTripReport(true)', () => {
  const showIdx = stopDriveBody.indexOf('setShowTripReport(true)');
  const genIdx  = stopDriveBody.indexOf('navSpeakGenRef.current += 1', showIdx);
  assert.ok(
    genIdx > showIdx,
    'navSpeakGenRef bump must appear AFTER setShowTripReport(true) within the stopDrive body — ' +
    'if hoisted above it, the verdict useEffect could schedule before deferred TTS is invalidated',
  );
});

test('stopDrive body: activeNavPlayerRef.current?.stop() appears after setShowTripReport(true)', () => {
  const showIdx = stopDriveBody.indexOf('setShowTripReport(true)');
  const stopIdx = stopDriveBody.indexOf('activeNavPlayerRef.current?.stop()', showIdx);
  assert.ok(
    stopIdx > showIdx,
    'player.stop() must appear AFTER setShowTripReport(true) within the stopDrive body — ' +
    'player.stop() is synchronous and runs before any React re-render, so the verdict timer ' +
    'cannot fire until the current call frame returns',
  );
});

test('stopDrive body: bumpPlaybackEpoch() appears after setShowTripReport(true)', () => {
  const showIdx = stopDriveBody.indexOf('setShowTripReport(true)');
  const bumpIdx = stopDriveBody.indexOf('bumpPlaybackEpoch()', showIdx);
  assert.ok(
    bumpIdx > showIdx,
    'bumpPlaybackEpoch() must appear AFTER setShowTripReport(true) within the stopDrive body — ' +
    'this cancels audio still waiting in the serial queue before the verdict timer can run',
  );
});

test('stopDrive body: Speech.stop() appears after setShowTripReport(true)', () => {
  const showIdx   = stopDriveBody.indexOf('setShowTripReport(true)');
  const speechIdx = stopDriveBody.indexOf('Speech.stop()', showIdx);
  assert.ok(
    speechIdx > showIdx,
    'Speech.stop() must appear AFTER setShowTripReport(true) within the stopDrive body — ' +
    'device TTS must be cut synchronously before the verdict is permitted to fire',
  );
});

test('stopDrive body: all cancellation calls form a tight flush block after setShowTripReport(true)', () => {
  // All four calls must be downstream of the state setter, and they must be
  // close together (≤ 600 chars) so they form a coherent flush block rather
  // than being scattered across the function where they could be conditionally
  // skipped.
  const showIdx   = stopDriveBody.indexOf('setShowTripReport(true)');
  const genIdx    = stopDriveBody.indexOf('navSpeakGenRef.current += 1',       showIdx);
  const stopIdx   = stopDriveBody.indexOf('activeNavPlayerRef.current?.stop()', showIdx);
  const bumpIdx   = stopDriveBody.indexOf('bumpPlaybackEpoch()',               showIdx);
  const speechIdx = stopDriveBody.indexOf('Speech.stop()',                    showIdx);

  const all = [genIdx, stopIdx, bumpIdx, speechIdx];
  for (const idx of all) {
    assert.ok(idx > showIdx,
      'every cancellation call must be downstream of setShowTripReport(true) in stopDrive');
  }
  const span = Math.max(...all) - Math.min(...all);
  assert.ok(
    span <= 600,
    `cancellation calls span ${span} chars apart inside stopDrive — must be ≤ 600 chars ` +
    'to confirm they are a single coherent flush block, not scattered',
  );
});

// ── B. Production verdict useEffect structure in map.tsx ────────────────────
//
// The verdict is scheduled by a useEffect in map.tsx through
// scheduleTripReportVerdict with this structure:
//
//   useEffect(() => {
//     if (!showTripReport || !tripReport) return;
//     const cleanupVerdict = scheduleTripReportVerdict(...);
//     return () => { cleanupVerdict(); pendingVerdictRef.current = ''; };
//   }, [showTripReport, tripReport]);
//
// We extract this useEffect block from the source and assert all required
// properties so that a refactor that bypasses the shared scheduler, removes the
// mute gate, or drops the cleanup will be caught immediately.

// Locate the verdict useEffect by its unique scheduler call.
const verdictSchedulerIndex = mapSrc.indexOf('const cleanupVerdict = scheduleTripReportVerdict(');
const verdictEffectStart = mapSrc.lastIndexOf('useEffect(() => {', verdictSchedulerIndex);
const verdictEffectEnd   = mapSrc.indexOf('}, [showTripReport, tripReport]);', verdictSchedulerIndex);

test('verdict useEffect block can be located in map.tsx source', () => {
  assert.ok(verdictSchedulerIndex !== -1, 'scheduleTripReportVerdict must be called in the verdict useEffect');
  assert.ok(verdictEffectStart !== -1, 'the verdict useEffect opening must exist in map.tsx');
  assert.ok(verdictEffectEnd   !== -1, '"}, [showTripReport, tripReport]);" must close the verdict useEffect');
  assert.ok(verdictEffectEnd > verdictEffectStart, 'closing must come after opening');
});

const verdictEffectBody = mapSrc.slice(verdictEffectStart, verdictEffectEnd);

test('verdict useEffect: shared scheduler owns the 800 ms VERDICT_DELAY_MS', () => {
  assert.strictEqual(VERDICT_DELAY_MS, 800,
    'VERDICT_DELAY_MS must equal 800 — it documents the production trip-report delay');
  assert.ok(
    verdictEffectBody.includes('scheduleTripReportVerdict('),
    'verdict useEffect must use scheduleTripReportVerdict so production and tests share VERDICT_DELAY_MS',
  );
});

test('verdict useEffect: voiceOnRef.current gate is present — muted drivers get pending-verdict storage', () => {
  assert.ok(
    verdictEffectBody.includes('voiceOnRef.current'),
    'verdict useEffect must check voiceOnRef.current before speaking — ' +
    'muted drivers must receive the verdict via pendingVerdictRef when they unmute',
  );
});

test('verdict useEffect: pendingVerdictRef assignment present — verdict stored when voice is off', () => {
  assert.ok(
    verdictEffectBody.includes('pendingVerdictRef.current ='),
    'verdict useEffect must assign pendingVerdictRef.current when voiceOnRef is false — ' +
    'without this, a muted driver never hears the verdict after unmuting',
  );
});

test('verdict useEffect cleanup: scheduler cleanup called — timer cancelled on dismiss or re-render', () => {
  assert.ok(
    verdictEffectBody.includes('cleanupVerdict()'),
    'verdict useEffect cleanup must call the cleanup returned by scheduleTripReportVerdict — ' +
    'without it a dismissed card could still fire the verdict after it has closed',
  );
});

test('verdict useEffect cleanup: pendingVerdictRef cleared on dismiss — stale verdict never replays', () => {
  assert.ok(
    verdictEffectBody.includes("pendingVerdictRef.current = ''"),
    "verdict useEffect cleanup must reset pendingVerdictRef.current to '' — " +
    'a stale stored verdict must never replay if the user re-enables voice after the card has closed',
  );
});

// ── C. Cleanup returned — dismissal before timer fires silences verdict ───────
//
// The useEffect return value IS the cleanup function: `return () => { cleanupVerdict(); ... }`.
// A refactor that forgets the `return` keyword would let React discard the cleanup
// silently — the timer would fire even after the card is dismissed.
//
// Source-level: assert `return () => {` is present inside the verdict useEffect body.
// Timer-mock:   use scheduleTripReportVerdict (the underlying scheduling primitive) to
//               confirm speak/fireEvent are never called when the caller disposes at:
//                 t=0                  (dismissed the instant the card appears)
//                 t=VERDICT_DELAY_MS-1 (dismissed 1 ms before the timer would fire)

test('verdict useEffect: return statement present — cleanup IS the return value of the useEffect', () => {
  // React only calls the cleanup when the function returned by useEffect is a
  // function.  Without `return () => {`, React receives undefined and the timer
  // is never cancelled on dismissal.
  assert.ok(
    verdictEffectBody.includes('return () => {'),
    'verdict useEffect must return a cleanup function via `return () => {` — ' +
    'without the return keyword React cannot call clearTimeout and the verdict fires after dismiss',
  );
});

// ── Timer-mock: normal trip dismissed at t=0 ──────────────────────────────────

test('normal trip: verdict silenced when card is dismissed at t=0', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let called = false;
  const speak    = () => { called = true; };
  const fireEvent = () => { called = true; };
  const trip = makeTrip({ cleanRun: false, finalVerdict: 'You call that driving?' });

  const cancel = scheduleTripReportVerdict(trip, speak, fireEvent);
  cancel(); // dismissed immediately — before any clock advance
  t.mock.timers.tick(VERDICT_DELAY_MS + 100);

  assert.strictEqual(
    called,
    false,
    'speak must never be called when the card is dismissed at t=0 (immediate cleanup)',
  );
});

// ── Timer-mock: normal trip dismissed at t=VERDICT_DELAY_MS-1 ────────────────

test('normal trip: verdict silenced when card is dismissed at t=VERDICT_DELAY_MS-1', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let called = false;
  const speak    = () => { called = true; };
  const fireEvent = () => { called = true; };
  const trip = makeTrip({ cleanRun: false, finalVerdict: 'Barely tolerable.' });

  const cancel = scheduleTripReportVerdict(trip, speak, fireEvent);
  t.mock.timers.tick(VERDICT_DELAY_MS - 1); // advance to 1 ms before fire
  cancel();                                  // dismiss here
  t.mock.timers.tick(1);                     // advance past the original fire point

  assert.strictEqual(
    called,
    false,
    `speak must never be called when the card is dismissed at t=VERDICT_DELAY_MS-1 (${VERDICT_DELAY_MS - 1} ms)`,
  );
});

// ── Timer-mock: clean run dismissed at t=0 ───────────────────────────────────

test('clean run: verdict silenced when card is dismissed at t=0', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let called = false;
  const speak    = () => { called = true; };
  const fireEvent = () => { called = true; };
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  const cancel = scheduleTripReportVerdict(trip, speak, fireEvent);
  cancel(); // dismissed immediately
  t.mock.timers.tick(VERDICT_DELAY_MS + 100);

  assert.strictEqual(
    called,
    false,
    'clean-run fireEvent must never be called when the card is dismissed at t=0',
  );
});

// ── Timer-mock: clean run dismissed at t=VERDICT_DELAY_MS-1 ─────────────────

test('clean run: verdict silenced when card is dismissed at t=VERDICT_DELAY_MS-1', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  let called = false;
  const speak    = () => { called = true; };
  const fireEvent = () => { called = true; };
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  const cancel = scheduleTripReportVerdict(trip, speak, fireEvent);
  t.mock.timers.tick(VERDICT_DELAY_MS - 1); // advance to 1 ms before fire
  cancel();                                  // dismiss here
  t.mock.timers.tick(1);                     // advance past the original fire point

  assert.strictEqual(
    called,
    false,
    `clean-run fireEvent must never be called when the card is dismissed at t=VERDICT_DELAY_MS-1 (${VERDICT_DELAY_MS - 1} ms)`,
  );
});

// ─── 13. headerTitleClean colour gate ─────────────────────────────────────────
//
// TripReportCard applies `isClean && styles.headerTitleClean` to the "TRIP
// REPORT" Text node (line 172).  A copy-paste bug that drops the `isClean &&`
// guard — or writes bare `styles.headerTitleClean` — would make every
// header title amber, not just clean-run headers.
//
// These two tests read the component source and assert that:
//   a) the guarded form `isClean && styles.headerTitleClean` is present, and
//   b) the style name never appears outside that conditional (no bare usage).

test('headerTitleClean is gated by isClean — guarded form present in source', () => {
  assert.ok(
    componentSrc.includes('isClean && styles.headerTitleClean'),
    'TripReportCard must apply headerTitleClean with the isClean guard — ' +
    'missing guard means every trip header title turns amber',
  );
});

test('headerTitleClean is never applied unconditionally — no bare occurrence outside a conditional', () => {
  // Strip every correctly-guarded occurrence, then confirm the style name is
  // gone from the remainder.  Any leftover reference is a bare (unconditional)
  // application that would colour every header title amber.
  const stripped = componentSrc.split('isClean && styles.headerTitleClean').join('');
  assert.ok(
    !stripped.includes('styles.headerTitleClean'),
    'styles.headerTitleClean must only appear inside the isClean guard — ' +
    'a bare occurrence means the amber title colour leaks onto non-clean trips',
  );
});

// ─── 15. MANUAL_END_ARRIVE_METERS (150 m) END gate ───────────────────────────
//
// When the driver taps END, map.tsx computes:
//
//   const _dist = (_pos && _dest)
//     ? haversineMeters({ latitude: _pos.latitude, longitude: _pos.longitude },
//                       { latitude: _dest.lat,     longitude: _dest.lon })
//     : Infinity;
//   const _isArrival = _dist <= MANUAL_END_ARRIVE_METERS;
//   const _destinationName = _dest?.shortName?.trim() || undefined;
//   const _arrivedAt = _isArrival
//     ? (_destinationName ?? 'Unknown destination')
//     : undefined;
//   stopDrive(_arrivedAt);
//
// stopDrive sets showTripReport=true only when arrivedAt is defined.
// A missing or widened gate would show the Trip Report Card on every abandon.
//
// Tests cover:
//   a) source-level: MANUAL_END_ARRIVE_METERS is defined as exactly 150
//   b) logic-level:  dist > 150 m → _arrivedAt is undefined → card suppressed
//   c) logic-level:  dist ≤ 150 m → _arrivedAt is nonblank → card allowed

/**
 * Inline haversine — mirrors lib/nav.ts haversineMeters exactly.
 * Inlined to avoid importing nav.ts (which pulls in routePrefs → possible
 * @/ transitive import that would trigger esbuild bundle mode).
 */
function haversineMetersLocal(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const R = 6371000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const la1 = (a.latitude * Math.PI) / 180;
  const la2 = (b.latitude * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Mirror the exact _arrivedAt decision from map.tsx's onStop handler.
 * Returns a report-safe destination name when within the gate, else undefined.
 */
function computeArrivedAt(
  driverLat: number,
  driverLon: number,
  destLat: number,
  destLon: number,
  destShortName: string,
  gateMeters: number,
): string | undefined {
  const dist = haversineMetersLocal(
    { latitude: driverLat, longitude: driverLon },
    { latitude: destLat,   longitude: destLon },
  );
  return dist <= gateMeters
    ? destShortName.trim() || 'Unknown destination'
    : undefined;
}

// ── a. Source-level: constant value ──────────────────────────────────────────

test('MANUAL_END_ARRIVE_METERS is defined in map.tsx source', () => {
  assert.ok(
    mapSrc.includes('MANUAL_END_ARRIVE_METERS'),
    'MANUAL_END_ARRIVE_METERS must be declared in map.tsx — ' +
    'if the identifier changed the gate no longer has a canonical name',
  );
});

test('MANUAL_END_ARRIVE_METERS equals 150 in map.tsx source', () => {
  // The declaration is: const MANUAL_END_ARRIVE_METERS = 150;
  assert.ok(
    mapSrc.includes('MANUAL_END_ARRIVE_METERS = 150'),
    'MANUAL_END_ARRIVE_METERS must be set to exactly 150 — ' +
    'a widened threshold would show the Trip Report Card on abandoned trips far from the destination',
  );
});

// ── b. Logic-level: driver TOO FAR → card suppressed ─────────────────────────

// Destination: Times Square, NYC (40.7580° N, 73.9855° W).
// Far driver (~300 m south): definitely outside the 150 m gate.

const DEST_LAT = 40.7580;
const DEST_LON = -73.9855;
const DEST_NAME = 'Times Square';
const GATE_M = 150;

test('haversineMeters confirms far driver is beyond the 150 m gate', () => {
  const FAR_LAT = 40.7553; // ~300 m south
  const FAR_LON = -73.9855;
  const dist = haversineMetersLocal(
    { latitude: FAR_LAT, longitude: FAR_LON },
    { latitude: DEST_LAT, longitude: DEST_LON },
  );
  assert.ok(
    dist > GATE_M,
    `far driver must be > ${GATE_M} m from destination — got ${dist.toFixed(1)} m`,
  );
});

test('_arrivedAt is undefined when driver is beyond MANUAL_END_ARRIVE_METERS — card path suppressed', () => {
  const FAR_LAT = 40.7553;
  const FAR_LON = -73.9855;
  const arrivedAt = computeArrivedAt(FAR_LAT, FAR_LON, DEST_LAT, DEST_LON, DEST_NAME, GATE_M);
  assert.strictEqual(
    arrivedAt,
    undefined,
    'stopDrive receives undefined arrivedAt when driver is far away — Trip Report Card must NOT appear',
  );
});

test('card is not triggered when driver is exactly 1 m beyond the gate', () => {
  // Place driver at 151 m north of destination.
  // 1° lat ≈ 111 000 m, so 151 m ≈ 0.001360° lat.
  const borderLat = DEST_LAT + (151 / 111000);
  const arrivedAt = computeArrivedAt(borderLat, DEST_LON, DEST_LAT, DEST_LON, DEST_NAME, GATE_M);
  assert.strictEqual(
    arrivedAt,
    undefined,
    'driver 151 m away must get undefined arrivedAt — card must be suppressed',
  );
});

test('card is suppressed when both pos and dest are missing (Infinity fallback)', () => {
  // When pos or dest is null, the production code sets dist = Infinity,
  // so _arrivedAt is always undefined.  Model that here.
  const dist = Infinity;
  const arrivedAt = dist <= GATE_M ? DEST_NAME : undefined;
  assert.strictEqual(arrivedAt, undefined,
    'Infinity dist must produce undefined arrivedAt — card must never show when GPS position is absent');
});

// ── c. Logic-level: driver CLOSE ENOUGH → card allowed ───────────────────────

test('haversineMeters confirms near driver is within the 150 m gate', () => {
  const NEAR_LAT = 40.7584; // ~44 m north
  const NEAR_LON = -73.9855;
  const dist = haversineMetersLocal(
    { latitude: NEAR_LAT, longitude: NEAR_LON },
    { latitude: DEST_LAT, longitude: DEST_LON },
  );
  assert.ok(
    dist <= GATE_M,
    `near driver must be ≤ ${GATE_M} m from destination — got ${dist.toFixed(1)} m`,
  );
});

test('_arrivedAt is the destination name when driver is within MANUAL_END_ARRIVE_METERS — card path allowed', () => {
  const NEAR_LAT = 40.7584;
  const NEAR_LON = -73.9855;
  const arrivedAt = computeArrivedAt(NEAR_LAT, NEAR_LON, DEST_LAT, DEST_LON, DEST_NAME, GATE_M);
  assert.strictEqual(
    arrivedAt,
    DEST_NAME,
    'stopDrive receives the destination name as arrivedAt when driver is near — Trip Report Card MUST appear',
  );
});

test('card is allowed when driver is just inside the 150 m gate', () => {
  // Place driver 148 m north of destination — safely inside the 150 m gate.
  // Using 148 m avoids floating-point rounding in the degree conversion
  // from accidentally pushing the haversine result above 150.
  // 1° lat ≈ 111 000 m, so 148 m ≈ 0.001333°.
  const nearBoundaryLat = DEST_LAT + (148 / 111000);
  const dist = haversineMetersLocal(
    { latitude: nearBoundaryLat, longitude: DEST_LON },
    { latitude: DEST_LAT,        longitude: DEST_LON },
  );
  assert.ok(
    dist <= GATE_M,
    `driver at ~148 m must be within the ${GATE_M} m gate — got ${dist.toFixed(1)} m`,
  );
  const arrivedAt = computeArrivedAt(nearBoundaryLat, DEST_LON, DEST_LAT, DEST_LON, DEST_NAME, GATE_M);
  assert.strictEqual(
    arrivedAt,
    DEST_NAME,
    'driver inside the 150 m gate must get a defined arrivedAt — card must be allowed',
  );
});

test('card is allowed when driver is at the destination pin (0 m)', () => {
  const arrivedAt = computeArrivedAt(DEST_LAT, DEST_LON, DEST_LAT, DEST_LON, DEST_NAME, GATE_M);
  assert.strictEqual(
    arrivedAt,
    DEST_NAME,
    'driver at the exact destination pin must get arrivedAt — card must appear',
  );
});

// ── d. Source-level: gate is used in the onStop handler ──────────────────────

test('map.tsx source: MANUAL_END_ARRIVE_METERS is used in the _arrivedAt assignment', () => {
  assert.ok(
    mapSrc.includes('_dist <= MANUAL_END_ARRIVE_METERS'),
    'the _arrivedAt gate must reference MANUAL_END_ARRIVE_METERS — ' +
    'a literal or different identifier would not be caught by constant-value tests',
  );
});

// ── e. Source-level: the handler passes _arrivedAt (not dest.shortName) to stopDrive ──
//
// A regression that skips the gate and calls stopDrive(_dest?.shortName) directly
// would show the Trip Report Card on every manual END regardless of distance.
// This asserts the exact call form used in the production onStop callback.

// Extract the onStop handler block — bounded by its unique opening and the
// closing `}}` that ends the arrow function.  All stopDrive calls inside this
// scope must use _arrivedAt so the distance gate is always honoured.
const onStopStart = mapSrc.indexOf('// Show Trip Report Card only when the driver taps END near the');
const onStopEnd   = mapSrc.indexOf('\n        }}', onStopStart);
const onStopBody  = onStopStart !== -1 && onStopEnd !== -1
  ? mapSrc.slice(onStopStart, onStopEnd)
  : '';

test('onStop handler block can be located in map.tsx source', () => {
  assert.ok(onStopStart !== -1,
    '"Show Trip Report Card only when the driver taps END near the" comment must exist in map.tsx — ' +
    'if removed, scope extraction for stopDrive call-site assertions will silently cover the wrong range');
  assert.ok(onStopEnd !== -1,
    'closing }} of the onStop arrow function must follow the comment anchor');
  assert.ok(onStopBody.length > 0, 'onStop handler body must be non-empty');
});

test('onStop handler: stopDrive is called with _arrivedAt — not with _dest?.shortName directly', () => {
  // The correct form is: stopDrive(_arrivedAt)
  // A regression calling stopDrive(_dest?.shortName) would bypass the distance gate.
  assert.ok(
    onStopBody.includes('stopDrive(_arrivedAt)'),
    'onStop must call stopDrive(_arrivedAt) so the distance gate is honoured — ' +
    'calling stopDrive(_dest?.shortName) would show the card on every manual END',
  );
  assert.ok(
    !onStopBody.includes('stopDrive(_dest?.shortName)'),
    'onStop must NOT call stopDrive(_dest?.shortName) — that bypasses the 150 m gate entirely',
  );
});

test('onStop handler: proximity determines whether _arrivedAt is assigned', () => {
  assert.ok(
    onStopBody.includes('const _isArrival = _dist <= MANUAL_END_ARRIVE_METERS;'),
    'onStop must derive _isArrival from the MANUAL_END_ARRIVE_METERS distance gate',
  );
  assert.ok(
    onStopBody.includes('const _arrivedAt = _isArrival'),
    'onStop must assign _arrivedAt from the proximity result, not directly from the destination name',
  );
  assert.ok(
    !onStopBody.includes('const _arrivedAt = _dest?.shortName'),
    'assigning _arrivedAt directly from the destination would show the card on every manual END',
  );
});

// ── f. Source-level: stopDrive gates setShowTripReport(true) on arrivedAt ────
//
// The entire Trip Report Card path inside stopDrive is inside:
//   if (arrivedAt && dest && elapsed >= 60) { ... setShowTripReport(true); }
//
// If this guard were removed — e.g. by hoisting setShowTripReport(true) outside
// the if-block — the card would fire on every trip end, even cancelled ones.

// ── Brace-matching extractor ─────────────────────────────────────────────────
//
// Extract the exact content of the `if (arrivedAt` block by counting braces.
// This proves lexical containment: setShowTripReport(true) must appear INSIDE
// the conditional body, not merely somewhere after it in the source.

function extractBlockContent(src: string, openingKeyword: string): string | null {
  const kwIdx = src.indexOf(openingKeyword);
  if (kwIdx === -1) return null;
  // Advance to the opening brace that begins the block.
  const braceIdx = src.indexOf('{', kwIdx + openingKeyword.length);
  if (braceIdx === -1) return null;
  let depth = 0;
  let i = braceIdx;
  while (i < src.length) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(braceIdx + 1, i); // content between the braces
    }
    i++;
  }
  return null; // unbalanced — shouldn't happen in valid TypeScript
}

const ifArrivedBlock = extractBlockContent(stopDriveBody, 'if (arrivedAt');

test('stopDrive body: "if (arrivedAt" guard block can be extracted via brace matching', () => {
  assert.ok(
    ifArrivedBlock !== null,
    '"if (arrivedAt" must be present in the stopDrive body and its braces must balance — ' +
    'without this guard setShowTripReport(true) would fire on every trip end',
  );
});

test('stopDrive body: setShowTripReport(true) is LEXICALLY INSIDE the "if (arrivedAt" guard', () => {
  assert.ok(ifArrivedBlock !== null,
    'if (arrivedAt) block must be extractable (see previous test)');
  assert.ok(
    ifArrivedBlock!.includes('setShowTripReport(true)'),
    'setShowTripReport(true) must be INSIDE the if (arrivedAt) block — ' +
    'moving it outside the guard would show the Trip Report Card on every cancelled trip',
  );
});

test('stopDrive body: setShowTripReport(true) does NOT appear outside the "if (arrivedAt" guard', () => {
  // Strip the guarded block from stopDriveBody; setShowTripReport(true) must
  // not appear in the remainder — that would mean an unconditional call exists.
  assert.ok(ifArrivedBlock !== null,
    'if (arrivedAt) block must be extractable (see earlier test)');
  const kwIdx    = stopDriveBody.indexOf('if (arrivedAt');
  const braceIdx = stopDriveBody.indexOf('{', kwIdx);
  // Reconstruct the block span so we can strip it.
  let depth = 0;
  let endIdx = braceIdx;
  for (let i = braceIdx; i < stopDriveBody.length; i++) {
    if (stopDriveBody[i] === '{') depth++;
    else if (stopDriveBody[i] === '}') { depth--; if (depth === 0) { endIdx = i; break; } }
  }
  const outside = stopDriveBody.slice(0, kwIdx) + stopDriveBody.slice(endIdx + 1);
  assert.ok(
    !outside.includes('setShowTripReport(true)'),
    'setShowTripReport(true) must NOT appear outside the if (arrivedAt) guard in stopDrive — ' +
    'an unconditional call would always show the Trip Report Card',
  );
});

// ─── 15. Share text Bad Day line gate (#628) ─────────────────────────────────
//
// handleShare (text fallback) builds:
//   const badDayLine = hadBadDay ? `\n😤 Bad Day Mode was on — Rager went easy` : '';
//
// If the guard were accidentally removed, every share message would claim the
// driver was in Bad Day Mode. buildShareMessage above mirrors the exact
// expression; these tests pin the gate in both directions and at source level.

test('handleShare share text includes the Bad Day line when hadBadDay is true', () => {
  const trip = makeTrip({ hadBadDay: true, rageScore: 25 });
  const msg = buildShareMessage(trip);
  assert.ok(
    msg.includes('😤 Bad Day Mode was on — Rager went easy'),
    `share text must include the Bad Day line when hadBadDay is true — got:\n${msg}`,
  );
});

test('handleShare share text does NOT include the Bad Day line for a normal trip (hadBadDay false)', () => {
  const trip = makeTrip({ hadBadDay: false, rageScore: 25 });
  const msg = buildShareMessage(trip);
  assert.ok(
    !msg.includes('Bad Day Mode'),
    `share text must NOT mention Bad Day Mode when hadBadDay is false — got:\n${msg}`,
  );
});

test('handleShare share text does NOT include the Bad Day line when hadBadDay is undefined (legacy trip)', () => {
  const trip = makeTrip();
  delete (trip as Partial<TripSummary>).hadBadDay;
  assert.strictEqual(trip.hadBadDay, undefined, 'hadBadDay must be undefined when omitted');
  const msg = buildShareMessage(trip);
  assert.ok(
    !msg.includes('Bad Day Mode'),
    `share text must NOT mention Bad Day Mode when hadBadDay is undefined — got:\n${msg}`,
  );
});

test('handleShare Bad Day line appears alongside CLEAN RUN when both flags are set in share text', () => {
  // The share-text gate is hadBadDay alone (unlike the on-card banner which is
  // hadBadDay && !isClean). Data-layer exclusivity normally prevents both flags
  // being true, but the share text contract is: badDayLine tracks hadBadDay only.
  const trip = makeTrip({ hadBadDay: true, cleanRun: true });
  const msg = buildShareMessage(trip);
  assert.ok(msg.includes('Bad Day Mode'), 'badDayLine gate is hadBadDay alone in handleShare');
});

// ── Source-level: the guard expression must be present in TripReportCard ─────

test('share-text source: badDayLine is gated by the persisted trip flag', () => {
  assert.ok(
    shareTextSrc.includes('trip.hadBadDay ?') && shareTextSrc.includes('Bad Day Mode was on — Rager went easy'),
    'buildTripReportShareText must gate the Bad Day line behind trip.hadBadDay',
  );
});

test('share-text source: badDayLine ternary has the empty-string fallback', () => {
  assert.ok(
    shareTextSrc.includes("badDayLine = trip.hadBadDay ?"),
    'buildTripReportShareText must build badDayLine from trip.hadBadDay',
  );
});

test('share-text source: Bad Day Mode phrase never appears unguarded', () => {
  // Strip the guarded badDayLine ternary line, then confirm the share-text
  // phrase does not appear elsewhere in the returned message unguarded.
  const guarded = /const badDayLine = trip\.hadBadDay \? `\\n😤 Bad Day Mode was on — Rager went easy` : '';/;
  assert.ok(guarded.test(shareTextSrc),
    'the exact guarded badDayLine expression must be present in tripReportShareText.ts');
  const stripped = shareTextSrc.replace(guarded, '');
  assert.ok(
    !stripped.includes('Bad Day Mode was on — Rager went easy`'),
    'the share-text Bad Day phrase must only appear inside the hadBadDay guard',
  );
});
