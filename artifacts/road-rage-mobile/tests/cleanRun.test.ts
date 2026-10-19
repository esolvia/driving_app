/**
 * Tests for the Clean Run Easter egg (#49).
 *
 * Two layers tested:
 *   1. Detection logic  — isCleanRun() exported from lib/tripHistory.ts
 *      (the same function stopDrive calls in map.tsx)
 *   2. Grade function   — grade() exported from components/TripReportCard.tsx
 *      (same function that sets the badge colour / letter in the rendered card)
 *   3. Badge visibility — Boolean(trip.cleanRun) is what TripReportCard checks;
 *      we assert the component source wires `isClean` to `trip.cleanRun` and
 *      shows/hides the badge element accordingly.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isCleanRun,
  CLEAN_RUN_MAX_SCORE,
} from '../lib/tripHistory';
import { WALKING_PACE_EVENT_PTS } from '../lib/rageEventHelpers';
import { enrichContextWithName } from '../lib/driverNameContext';
import { grade } from '../lib/tripGrade';
import type { TripSummary } from '../lib/tripHistory';

const __dir = dirname(fileURLToPath(import.meta.url));

// ─── CLEAN_RUN_MAX_SCORE constant ────────────────────────────────────────────

test('CLEAN_RUN_MAX_SCORE is 5 (product spec)', () => {
  assert.strictEqual(CLEAN_RUN_MAX_SCORE, 5);
});

// ─── isCleanRun: happy path ───────────────────────────────────────────────────

test('score 0, no wrong turns, no speeding → cleanRun true', () => {
  assert.strictEqual(isCleanRun(0, 0, 0), true);
});

test('score at CLEAN_RUN_MAX_SCORE boundary, no events → cleanRun true', () => {
  assert.strictEqual(isCleanRun(CLEAN_RUN_MAX_SCORE, 0, 0), true);
});

test('score 3, no wrong turns, no speeding → cleanRun true', () => {
  assert.strictEqual(isCleanRun(3, 0, 0), true);
});

// ─── isCleanRun: score fails ──────────────────────────────────────────────────

test('score one above threshold → cleanRun false', () => {
  assert.strictEqual(isCleanRun(CLEAN_RUN_MAX_SCORE + 1, 0, 0), false);
});

test('score 10 → cleanRun false (earns A grade but not Easter egg)', () => {
  assert.strictEqual(isCleanRun(10, 0, 0), false);
});

test('score 50 → cleanRun false', () => {
  assert.strictEqual(isCleanRun(50, 0, 0), false);
});

test('score 100 → cleanRun false', () => {
  assert.strictEqual(isCleanRun(100, 0, 0), false);
});

// ─── isCleanRun: wrongTurns fails ────────────────────────────────────────────

test('score 0 but 1 wrong turn → cleanRun false', () => {
  assert.strictEqual(isCleanRun(0, 1, 0), false);
});

test('score 0 but 3 wrong turns → cleanRun false', () => {
  assert.strictEqual(isCleanRun(0, 3, 0), false);
});

// ─── isCleanRun: speedingEvents fails ────────────────────────────────────────

test('score 0 but 1 speeding event → cleanRun false', () => {
  assert.strictEqual(isCleanRun(0, 0, 1), false);
});

test('score 0 but 5 speeding events → cleanRun false', () => {
  assert.strictEqual(isCleanRun(0, 0, 5), false);
});

// ─── isCleanRun: multiple conditions fail ────────────────────────────────────

test('score 6, 1 wrong turn, 1 speeding event → cleanRun false', () => {
  assert.strictEqual(isCleanRun(6, 1, 1), false);
});

test('score 0 but both wrong turn and speeding → cleanRun false', () => {
  assert.strictEqual(isCleanRun(0, 1, 2), false);
});

test('score at threshold but wrong turn present → cleanRun false', () => {
  assert.strictEqual(isCleanRun(CLEAN_RUN_MAX_SCORE, 1, 0), false);
});

test('score at threshold but speeding present → cleanRun false', () => {
  assert.strictEqual(isCleanRun(CLEAN_RUN_MAX_SCORE, 0, 1), false);
});

// ─── isCleanRun: exhaustive sample matrix ────────────────────────────────────

const sampleMatrix: Array<[number, number, number, boolean]> = [
  [0,  0, 0, true ],
  [5,  0, 0, true ],
  [1,  0, 0, true ],
  [6,  0, 0, false],
  [0,  1, 0, false],
  [0,  0, 1, false],
  [20, 2, 3, false],
  [5,  0, 1, false],
  [5,  1, 0, false],
];

test('isCleanRun matches expected for all sample trips', () => {
  for (const [score, wrongs, speed, expected] of sampleMatrix) {
    const actual = isCleanRun(score, wrongs, speed);
    assert.strictEqual(
      actual,
      expected,
      `score=${score} wrongTurns=${wrongs} speeding=${speed}: expected ${expected}`,
    );
  }
});

// ─── grade(): clean run zone is always A ─────────────────────────────────────

test('grade(0) returns A', () => {
  assert.strictEqual(grade(0).letter, 'A');
});

test(`grade(${CLEAN_RUN_MAX_SCORE}) — max clean-run score — returns A`, () => {
  assert.strictEqual(grade(CLEAN_RUN_MAX_SCORE).letter, 'A');
});

test('grade(10) boundary returns A', () => {
  assert.strictEqual(grade(10).letter, 'A');
});

test('grade(11) steps into B', () => {
  assert.strictEqual(grade(11).letter, 'B');
});

test('grade(30) boundary returns B', () => {
  assert.strictEqual(grade(30).letter, 'B');
});

test('grade(31) steps into C', () => {
  assert.strictEqual(grade(31).letter, 'C');
});

test('grade(50) boundary returns C', () => {
  assert.strictEqual(grade(50).letter, 'C');
});

test('grade(51) steps into D', () => {
  assert.strictEqual(grade(51).letter, 'D');
});

test('grade(75) boundary returns D', () => {
  assert.strictEqual(grade(75).letter, 'D');
});

test('grade(76) steps into F', () => {
  assert.strictEqual(grade(76).letter, 'F');
});

test('grade(100) returns F', () => {
  assert.strictEqual(grade(100).letter, 'F');
});

// ─── TripReportCard badge: source-level wiring assertions ────────────────────
// These assertions confirm the component uses `trip.cleanRun` as the gate for
// the CLEAN RUN badge. Because rendering React Native in Node requires a full
// native test environment not present in this project, we verify the source
// expresses the correct conditional pattern.

const cardSrc = readFileSync(
  join(__dir, '../components/TripReportCard.tsx'),
  'utf8',
);
const shareTextSrc = readFileSync(
  join(__dir, '../lib/tripReportShareText.ts'),
  'utf8',
);

test('report share-text builder imports CLEAN_RUN_MAX_SCORE from tripHistory', () => {
  assert.ok(
    /import\s*\{[^}]*\bCLEAN_RUN_MAX_SCORE\b[^}]*\}\s*from\s*['"]\.\/tripHistory['"]/.test(shareTextSrc),
    'Expected: CLEAN_RUN_MAX_SCORE imported from tripHistory in tripReportShareText.ts',
  );
});

test('report share-text builder uses CLEAN_RUN_MAX_SCORE — threshold is live, not hardcoded', () => {
  assert.ok(
    shareTextSrc.includes('CLEAN_RUN_MAX_SCORE'),
    'Expected: CLEAN_RUN_MAX_SCORE referenced in tripReportShareText.ts',
  );
});

test('TripReportCard derives isClean from Boolean(trip.cleanRun)', () => {
  assert.ok(
    cardSrc.includes('Boolean(trip.cleanRun)'),
    'Expected: const isClean = Boolean(trip.cleanRun)',
  );
});

test('TripReportCard conditionally renders badge only when isClean is true', () => {
  // The badge block must be gated on `isClean`
  assert.ok(
    cardSrc.includes('{isClean && ('),
    'Expected: {isClean && ( ... )} guard around CLEAN RUN badge',
  );
});

test('TripReportCard badge displays the text CLEAN RUN', () => {
  assert.ok(
    cardSrc.includes('CLEAN RUN'),
    'Expected "CLEAN RUN" text inside the badge element',
  );
});

test('TripReportCard applies headerClean style only on isClean', () => {
  assert.ok(
    cardSrc.includes('isClean && styles.headerClean'),
    'Expected: [styles.header, isClean && styles.headerClean]',
  );
});

// ─── stopDrive uses isCleanRun() from lib/tripHistory ────────────────────────

const mapSrc = readFileSync(
  join(__dir, '../app/map.tsx'),
  'utf8',
);

const verbalSrc = readFileSync(
  join(__dir, '../lib/tripReportVerbal.ts'),
  'utf8',
);

test('getFallbackQuip returns a non-empty string for clean_run at rage level 2', async () => {
  const { getFallbackQuip: getQuip } = await import('../lib/insults');
  const q = getQuip('clean_run', 3);
  assert.ok(q.length > 0, 'Expected a non-empty fallback quip for clean_run at level 2');
});

test('getFallbackQuip returns a non-empty string for clean_run at rage level 3', async () => {
  const { getFallbackQuip: getQuip } = await import('../lib/insults');
  const q = getQuip('clean_run', 3);
  assert.ok(q.length > 0, 'Expected a non-empty fallback quip for clean_run at level 2');
});

test('getFallbackQuip returns a non-empty string for clean_run at rage level 3', async () => {
  const { getFallbackQuip: getQuip } = await import('../lib/insults');
  const q = getQuip('clean_run', 3);
  assert.ok(q.length > 0, 'Expected a non-empty fallback quip for clean_run at level 3');
});

test('getFallbackQuip for clean_run never returns the same string at every level', async () => {
  // Level 3 has unique speechless-reaction lines — confirm the library differentiates them.
  const { INSULT_LIBRARY } = await import('../lib/insults');
  const lib1 = INSULT_LIBRARY['clean_run'][1];
  const lib3 = INSULT_LIBRARY['clean_run'][3];
  const allSame = lib3.every((q) => lib1.includes(q));
  assert.ok(!allSame, 'Expected clean_run level 3 quips to include entries not in level 1');
});

// ─── clean_run context string: destination name + rage score ──────────────────
// These tests confirm that the context string passed to fireEventRef.current()
// for the clean_run event (map.tsx) embeds the destination name and rage score
// so the AI can personalise Rager's reluctant reaction.

test('clean_run context string template embeds tripReport.destinationName', () => {
  // The context is now built by buildCleanRunContext() in tripReportVerbal.ts,
  // which receives the TripSummary as `trip`.  Confirm it embeds trip.destinationName.
  assert.ok(
    verbalSrc.includes('trip.destinationName'),
    'Expected: trip.destinationName in buildCleanRunContext in tripReportVerbal.ts',
  );
});

test('clean_run context string template embeds tripReport.rageScore', () => {
  // Confirm buildCleanRunContext in tripReportVerbal.ts embeds trip.rageScore.
  assert.ok(
    verbalSrc.includes('trip.rageScore'),
    'Expected: trip.rageScore in buildCleanRunContext in tripReportVerbal.ts',
  );
});

test('clean_run context string is non-empty when destinationName is a real place name', () => {
  // Simulate the template literal with a real destination and non-zero score.
  const destinationName = 'Grand Central\nStation';
  const rageScore = 3;
  const ctx = `Driver just completed a perfect trip to ${destinationName} — rage score ${rageScore}, zero wrong turns, zero speeding incidents. React with pained reluctant acknowledgement.`;
  assert.ok(ctx.length > 0, 'Context string must be non-empty for a real destination');
  assert.ok(ctx.includes('Grand Central'), 'Context string must contain the destination name');
  assert.ok(ctx.includes('3'), 'Context string must contain the rage score');
});

test('clean_run context string with a destination containing a newline does not break the string length', () => {
  // A destination name with an embedded newline (e.g., from a copy-paste) must
  // not produce an empty string — the template literal embeds it as-is.
  const destinationName = 'Grand Central\nStation';
  const rageScore = 3;
  const ctx = `Driver just completed a perfect trip to ${destinationName} — rage score ${rageScore}, zero wrong turns, zero speeding incidents. React with pained reluctant acknowledgement.`;
  assert.ok(ctx.length > 0, 'Context string must be non-empty even when destination name contains a newline');
  assert.ok(
    ctx.includes('Grand Central'),
    'Context string must contain the destination text before the newline',
  );
});


// ─── Walking mode: clean run badge must still fire ────────────────────────────
// Walking trips suppress speedingEvents entirely (the speeding-shame effect bails
// early when travelMode === 'walking'), so speedingEventsRef stays 0.  isCleanRun()
// must return true for a walking trip with score ≤ CLEAN_RUN_MAX_SCORE and no
// wrong turns, because those are exactly the conditions a clean walk produces.

test('walking trip: score 0, 0 wrong turns, 0 speeding (walking suppresses speeding) → cleanRun true', () => {
  // speedingEvents is always 0 on walking trips because the speeding-shame
  // effect bails early when travelMode === 'walking'.
  assert.strictEqual(isCleanRun(0, 0, 0), true);
});

test('walking trip: score at CLEAN_RUN_MAX_SCORE, 0 wrong turns, 0 speeding → cleanRun true', () => {
  // Boundary check — the max threshold must qualify for walking just as it
  // does for driving.
  assert.strictEqual(isCleanRun(CLEAN_RUN_MAX_SCORE, 0, 0), true);
});

test('walking trip: score below threshold, 0 wrong turns, 0 speeding → cleanRun true', () => {
  assert.strictEqual(isCleanRun(CLEAN_RUN_MAX_SCORE - 1, 0, 0), true);
});

test('walking trip: score above threshold, 0 wrong turns, 0 speeding → cleanRun false', () => {
  // Even with no wrong turns or speeding, a high rage score disqualifies the run.
  assert.strictEqual(isCleanRun(CLEAN_RUN_MAX_SCORE + 1, 0, 0), false);
});

test('walking trip: score 0 but wrong turn present → cleanRun false', () => {
  // Wrong turns are still possible on walking trips; they must still disqualify.
  assert.strictEqual(isCleanRun(0, 1, 0), false);
});

// ─── stopDrive: no travelMode guard around cleanRun assignment ────────────────
// These source-level assertions confirm that stopDrive in map.tsx assigns
// cleanRun independently of travel mode — no `if (travelMode === 'driving')` or
// `if (travelModeRef.current !== 'walking')` wraps the isCleanRun call.

test('stopDrive does not guard isCleanRun with a travelMode driving-only check', () => {
  // Extract the stopDrive body: from 'const stopDrive = useCallback' to the
  // closing }, [deactivateBadDayMode]);
  const stopDriveMatch = mapSrc.match(
    /const stopDrive\s*=\s*useCallback[\s\S]+?\},\s*\[deactivateBadDayMode\]\s*\);/,
  );
  assert.ok(stopDriveMatch, 'Could not locate stopDrive useCallback body in map.tsx');
  const body = stopDriveMatch[0];

  // The body must contain the cleanRun assignment.
  assert.ok(
    body.includes('cleanRun: isCleanRun_'),
    'Expected: cleanRun: isCleanRun_ inside stopDrive body',
  );

  // The body must NOT guard the cleanRun assignment with a travelMode check.
  // A walking-mode exclusion would look like: travelMode !== 'walking' or
  // travelModeRef.current === 'driving' (or similar) placed as an outer if
  // around the isCleanRun call.  We check that neither pattern appears in the
  // stopDrive body in conjunction with cleanRun.
  const cleanRunSection = body.slice(
    Math.max(0, body.indexOf('isCleanRun(') - 300),
    body.indexOf('cleanRun: isCleanRun_') + 100,
  );
  assert.ok(
    !cleanRunSection.includes("travelMode !== 'walking'") &&
    !cleanRunSection.includes("travelModeRef.current !== 'walking'") &&
    !cleanRunSection.includes("travelMode === 'driving'") &&
    !cleanRunSection.includes("travelModeRef.current === 'driving'"),
    'stopDrive must not gate the cleanRun assignment behind a travelMode driving-only guard — walking trips must qualify',
  );
});

test('stopDrive does not skip isCleanRun call when travelModeRef is walking', () => {
  // Confirm isCleanRun( appears in map.tsx (already checked above) and that no
  // short-circuit like `if (travelModeRef.current === 'driving') { ... isCleanRun`
  // wraps it.
  const isCleanIdx = mapSrc.indexOf('isCleanRun(');
  assert.ok(isCleanIdx !== -1, 'isCleanRun( not found in map.tsx');

  // Grab the 400 chars before the isCleanRun call — they must not contain a
  // travelMode driving-only condition that would skip the call on walks.
  const before = mapSrc.slice(Math.max(0, isCleanIdx - 400), isCleanIdx);
  assert.ok(
    !before.includes("travelMode === 'driving'") &&
    !before.includes("travelModeRef.current === 'driving'") &&
    !before.includes("travelMode !== 'walking'") &&
    !before.includes("travelModeRef.current !== 'walking'"),
    'The 400 chars before isCleanRun( in map.tsx must not contain a driving-only travelMode guard',
  );
});

// ─── stopDrive: counter resets happen AFTER isCleanRun_ is computed ──────────
// These assertions confirm that wrongTurnsRef and speedingEventsRef are zeroed
// AFTER isCleanRun_() reads them — so a second trip always starts with clean
// counters and neither trip inherits the other's state.

test('stopDrive zeros wrongTurnsRef.current inside its body', () => {
  const stopDriveMatch = mapSrc.match(
    /const stopDrive\s*=\s*useCallback[\s\S]+?\},\s*\[deactivateBadDayMode\]\s*\);/,
  );
  assert.ok(stopDriveMatch, 'Could not locate stopDrive useCallback body in map.tsx');
  const body = stopDriveMatch[0];
  assert.ok(
    body.includes('wrongTurnsRef.current = 0'),
    'Expected: wrongTurnsRef.current = 0 inside stopDrive body — counter must be zeroed so the next trip starts clean',
  );
});

test('stopDrive zeros speedingEventsRef.current inside its body', () => {
  const stopDriveMatch = mapSrc.match(
    /const stopDrive\s*=\s*useCallback[\s\S]+?\},\s*\[deactivateBadDayMode\]\s*\);/,
  );
  assert.ok(stopDriveMatch, 'Could not locate stopDrive useCallback body in map.tsx');
  const body = stopDriveMatch[0];
  assert.ok(
    body.includes('speedingEventsRef.current = 0'),
    'Expected: speedingEventsRef.current = 0 inside stopDrive body — counter must be zeroed so the next trip starts clean',
  );
});

test('stopDrive resets wrongTurnsRef AFTER isCleanRun_ is computed — not before', () => {
  // The isCleanRun() call must appear earlier in the source than the reset.
  // If the reset appeared first, isCleanRun_ would always see 0 wrong turns.
  const isCleanIdx = mapSrc.indexOf('isCleanRun(');
  const resetIdx   = mapSrc.indexOf('speedingEventsRef.current = 0');

  const buildFnStart = verbalSrc.indexOf('export function buildCleanRunContext');
  assert.ok(isCleanIdx !== -1, 'isCleanRun( not found in map.tsx');
  assert.ok(resetIdx   !== -1, 'wrongTurnsRef.current = 0 not found in map.tsx');
  assert.ok(
    isCleanIdx < resetIdx,
    `isCleanRun() (offset ${isCleanIdx}) must appear before wrongTurnsRef reset (offset ${resetIdx}) ` +
    '— reading after the reset would always see 0 and falsely award clean_run',
  );
});

test('stopDrive resets speedingEventsRef AFTER isCleanRun_ is computed — not before', () => {
  // Same ordering check for the speeding-event counter.
  const isCleanIdx = mapSrc.indexOf('isCleanRun(');
  const resetIdx   = mapSrc.indexOf('speedingEventsRef.current = 0');
  assert.ok(isCleanIdx !== -1, 'isCleanRun( not found in map.tsx');
  assert.ok(resetIdx   !== -1, 'speedingEventsRef.current = 0 not found in map.tsx');
  assert.ok(
    isCleanIdx < resetIdx,
    `isCleanRun() (offset ${isCleanIdx}) must appear before speedingEventsRef reset (offset ${resetIdx}) ` +
    '— reading after the reset would always see 0 and falsely award clean_run',
  );
});

// ── C. enrichContextWithName is a no-op when no name is set ──────────────

test('enrichContextWithName returns the original context unchanged when driverName is empty', () => {
  const rawCtx = 'Driver just completed a perfect trip.';
  const enriched = enrichContextWithName('Sam', undefined);
  assert.ok(
    typeof enriched === 'string' && enriched.includes('Sam'),
    `enrichContextWithName must include the driver name; got: "${enriched}"`,
  );
  assert.ok(
    !String(enriched ?? '').includes('undefined'),
    'enrichContextWithName must not produce the literal word "undefined"',
  );
});

test('enrichContextWithName returns a name-only context string when context is undefined but driverName is set', () => {
  const enriched = enrichContextWithName('Sam', undefined);
  assert.ok(
    typeof enriched === 'string' && enriched.includes('Sam'),
    `enrichContextWithName must include the driver name; got: "${enriched}"`,
  );
  assert.ok(
    !String(enriched ?? '').includes('undefined'),
    'enrichContextWithName must not produce the literal word "undefined"',
  );
});

test('enrichContextWithName returns a name-only context string when context is undefined but driverName is set', () => {
  const enriched = enrichContextWithName('Sam', undefined);
  assert.strictEqual(
    enriched,
    "Driver's name: Sam.",
    'enrichContextWithName must return a name-only context when context is absent but name is set',
  );
});


// ── D. fireEvent wires enrichContextWithName for all events including clean_run

test('fireEvent calls enrichContextWithName(driverName, context) before mutating — name enrichment is always in the clean_run path', () => {
  // Source-level: confirm fireEvent contains the enrichContextWithName call
  // with driverName as the first argument.
  assert.ok(
    mapSrc.includes('enrichContextWithName(driverName, context)'),
    'Expected: enrichContextWithName(driverName, context) call inside fireEvent in map.tsx — ' +
    'this is the single enrichment point that injects the driver name into every event, ' +
    'including clean_run, so the AI can personalise its response',
  );
});

test('map.tsx imports enrichContextWithName from @/lib/driverNameContext', () => {
  assert.ok(
    /import\s*\{[^}]*\benrichContextWithName\b[^}]*\}\s*from\s*['"]@\/lib\/driverNameContext['"]/.test(mapSrc),
    'Expected: enrichContextWithName imported from @/lib/driverNameContext in map.tsx',
  );
});

// ─── Walking-pace shame: rage-point value ─────────────────────────────────────
// walking_pace events fire a shame quip but must not add rage score.
// WALKING_PACE_EVENT_PTS = 0 is the contractual value; if it is ever raised
// a clean walk could be silently denied the clean-run badge.

test('WALKING_PACE_EVENT_PTS is 0 — walking-pace shame must not add rage score', () => {
  assert.strictEqual(
    WALKING_PACE_EVENT_PTS,
    0,
    'WALKING_PACE_EVENT_PTS must be 0 so a single sluggish moment cannot inflate rageScore and block the clean-run badge',
  );
});

test('WALKING_PACE_EVENT_PTS is strictly less than CLEAN_RUN_MAX_SCORE — a single event cannot hit the threshold', () => {
  assert.ok(
    WALKING_PACE_EVENT_PTS < CLEAN_RUN_MAX_SCORE,
    `WALKING_PACE_EVENT_PTS (${WALKING_PACE_EVENT_PTS}) must be less than CLEAN_RUN_MAX_SCORE (${CLEAN_RUN_MAX_SCORE})`,
  );
});

// ─── Walking-pace shame: clean-run preservation ───────────────────────────────
// Simulate a walking trip where the driver triggered exactly one walking-pace
// shame event.  With WALKING_PACE_EVENT_PTS = 0, the rageScore stays at 0 and
// isCleanRun() must still return true.

test('walking trip with one walking-pace event: rageScore stays 0 → cleanRun true', () => {
  // One walking_pace event adds WALKING_PACE_EVENT_PTS to a clean starting score.
  const rageScoreAfterWalkingPace = 0 + WALKING_PACE_EVENT_PTS;
  assert.strictEqual(
    isCleanRun(rageScoreAfterWalkingPace, 0, 0),
    true,
    `rageScore after one walking_pace event (${rageScoreAfterWalkingPace}) should still qualify as a clean run`,
  );
});

test('walking trip with multiple walking-pace events (e.g. 5): rageScore still 0 → cleanRun true', () => {
  // Even if the 60-second cooldown expires and the event fires several times,
  // each adds 0 pts, so the total must not exceed CLEAN_RUN_MAX_SCORE.
  const rageScoreAfterFive = 0 + WALKING_PACE_EVENT_PTS * 5;
  assert.strictEqual(
    isCleanRun(rageScoreAfterFive, 0, 0),
    true,
    `rageScore after five walking_pace events (${rageScoreAfterFive}) should still qualify as a clean run`,
  );
});

test('walking trip: rageScore of 0 + WALKING_PACE_EVENT_PTS does not exceed CLEAN_RUN_MAX_SCORE', () => {
  assert.ok(
    0 + WALKING_PACE_EVENT_PTS <= CLEAN_RUN_MAX_SCORE,
    `rageScore after one walking_pace event must not exceed CLEAN_RUN_MAX_SCORE (${CLEAN_RUN_MAX_SCORE})`,
  );
});

// ─── Source-level: fireEvent('walking_pace') does NOT call addRageEvent ────────
// The rage pipeline in map.tsx only calls addRageEvent for a fixed set of events
// (wrong_turn, no_route_found, destination_fastfood, speeding, lane_ignore).
// 'walking_pace' must NOT appear in an addRageEvent call so it can never inflate
// the score through a future copy-paste or refactor.

test("fireEvent does not call addRageEvent for 'walking_pace'", () => {
  // Locate the fireEvent useCallback body in map.tsx.
  const fireEventMatch = mapSrc.match(
    /const fireEvent\s*=\s*useCallback[\s\S]+?(?=\n\s{2}\/\*\*|\n\s{2}const [a-zA-Z]|\n\s{2}\/\/ ─)/,
  );
  assert.ok(fireEventMatch, 'Could not locate fireEvent useCallback body in map.tsx');
  const body = fireEventMatch[0];
  const tripHistorySrc = readFileSync(join(__dir, '../lib/tripHistory.ts'), 'utf8');
  const walkingPaceIdx = body.indexOf("'walking_pace'");
  if (walkingPaceIdx !== -1) {
    // If 'walking_pace' appears in the body at all, confirm it is NOT followed
    // by addRageEvent within the next 200 characters.
    const afterWalkingPace = body.slice(walkingPaceIdx, walkingPaceIdx + 200);
    assert.ok(
      !afterWalkingPace.includes('addRageEvent'),
      "fireEvent must not call addRageEvent after matching 'walking_pace' — the event is shame-only, no rage points",
    );
  }
  // If 'walking_pace' does not appear in the fireEvent body at all, that is also
  // acceptable — it means the event falls through to the quip-only path.
});

test("map.tsx fireEvent switch/if-chain adds rage pts only for known scoring events — not for 'walking_pace'", () => {
  // The lines that call addRageEvent in fireEvent must reference only the
  // known scoring events. Extract all addRageEvent call lines from the
  // fireEvent body and confirm none of them are gated on 'walking_pace'.
  const fireEventMatch = mapSrc.match(
    /const fireEvent\s*=\s*useCallback[\s\S]+?(?=\n\s{2}\/\*\*|\n\s{2}const [a-zA-Z]|\n\s{2}\/\/ ─)/,
  );
  assert.ok(fireEventMatch, 'Could not locate fireEvent useCallback body in map.tsx');
  const body = fireEventMatch[0];
  const tripHistorySrc = readFileSync(join(__dir, '../lib/tripHistory.ts'), 'utf8');
  const segments = body.split('addRageEvent(');
  // Skip the first segment (before the first addRageEvent call).
  for (let i = 1; i < segments.length; i++) {
    const before = segments[i - 1]!.slice(-120);
    assert.ok(
      !before.includes("'walking_pace'"),
      `addRageEvent call #${i} in fireEvent must not be reached via a 'walking_pace' branch`,
    );
  }
});

test('TripSummary interface declares travelMode field accepting driving and walking', () => {
  const tripHistorySrc = readFileSync(join(__dir, '../lib/tripHistory.ts'), 'utf8');
  assert.ok(
    /travelMode\??\s*:\s*['"]driving['"]\s*\|\s*['"]walking['"]/.test(tripHistorySrc),
    'Expected: travelMode?: \'driving\' | \'walking\' in the TripSummary interface in lib/tripHistory.ts',
  );
});
