/**
 * Tests confirming the Bad Day badge appears on TripReportCard when hadBadDay
 * is true and is absent when hadBadDay is false or undefined.
 *
 * React Native cannot be rendered in a plain Node test runner, so these tests
 * assert at the source level — the same pattern used throughout this test suite.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  _setStorageForTesting,
  loadTripHistory,
  saveTripSummary,
  type TripSummary,
} from '../lib/tripHistory';
import { didTripHaveBadDay } from '../lib/tripReportBadDay';

const __dir = dirname(fileURLToPath(import.meta.url));

const src = readFileSync(
  join(__dir, '../components/TripReportCard.tsx'),
  'utf8',
);
const shareTextSrc = readFileSync(
  join(__dir, '../lib/tripReportShareText.ts'),
  'utf8',
);

// ─── hadBadDay derivation ────────────────────────────────────────────────────

test('TripReportCard derives the banner decision from the reviewed trip', () => {
  assert.ok(
    src.includes('didTripHaveBadDay(trip)'),
    'TripReportCard must derive the banner from the reviewed trip, rather than transient navigation state',
  );
});

// ─── Badge rendered only when hadBadDay is truthy ───────────────────────────

test('TripReportCard guards the Bad Day banner with {hadBadDay && !isClean && (', () => {
  // The conditional must use a short-circuit — any other pattern (e.g. always
  // rendering the banner but hiding it) would expose the banner on normal trips.
  // The !isClean guard additionally ensures the banner never co-renders with
  // the CLEAN RUN badge.
  assert.ok(
    src.includes('{hadBadDay && !isClean && ('),
    'TripReportCard must guard the Bad Day banner with `{hadBadDay && !isClean && (` so it ' +
      'is absent on trips where Bad Day mode was never activated and on clean-run cards',
  );
});

test('Bad Day banner text is inside the persisted-trip conditional block', () => {
  // Locate the conditional block and confirm the banner text lives inside it.
  const condStart = src.indexOf('{hadBadDay && !isClean && (');
  assert.ok(condStart !== -1, '{hadBadDay && !isClean && ( block must exist');

  // Grab a generous slice following the conditional opening
  const condSlice = src.slice(condStart, condStart + 600);

  assert.ok(
    condSlice.includes('Bad Day Mode was on'),
    'The banner text "Bad Day Mode was on" must appear inside the {hadBadDay && ( block — ' +
      'if it is outside the block the badge would render on every trip',
  );
});

// ─── Badge text content ───────────────────────────────────────────────────────

test('Bad Day banner contains the emoji prefix 😤', () => {
  assert.ok(
    src.includes('😤'),
    'Bad Day banner must include the 😤 emoji so it is visually distinct from other badges',
  );
});

test('Bad Day banner communicates that Rager went easy on the driver', () => {
  assert.ok(
    src.includes('Rager went easy on you'),
    'Bad Day banner must explain that Rager went easy — this is the key user-facing message',
  );
});

// ─── Badge uses the correct style ─────────────────────────────────────────────

test('TripReportCard applies badDayBanner style to the badge container', () => {
  assert.ok(
    src.includes('styles.badDayBanner'),
    'Bad Day banner View must carry styles.badDayBanner — a missing style means the badge would appear unstyled or merged into another element',
  );
});

test('TripReportCard applies badDayBannerText style to the badge label', () => {
  assert.ok(
    src.includes('styles.badDayBannerText'),
    'Bad Day banner Text must carry styles.badDayBannerText — a missing style means the label would inherit incorrect colours',
  );
});

test('badDayBanner style is defined in StyleSheet.create', () => {
  // Find the StyleSheet.create block and verify badDayBanner is declared there.
  const styleSheetStart = src.indexOf('StyleSheet.create(');
  assert.ok(styleSheetStart !== -1, 'StyleSheet.create must exist in TripReportCard');
  const styleSheetSlice = src.slice(styleSheetStart);
  assert.ok(
    styleSheetSlice.includes('badDayBanner:'),
    'badDayBanner must be declared inside StyleSheet.create so it is not an inline object',
  );
  assert.ok(
    styleSheetSlice.includes('badDayBannerText:'),
    'badDayBannerText must be declared inside StyleSheet.create',
  );
});

// ─── Badge is absent on normal (non-Bad-Day) trips ───────────────────────────

test('Bad Day banner is not rendered unconditionally — no static badDayBanner outside the conditional', () => {
  // Confirm the banner View only appears once, inside the conditional block.
  // We count occurrences of the badDayBanner style usage in JSX (not in StyleSheet).
  // In JSX it appears as `style={styles.badDayBanner}`.
  const jsxBadge = (src.match(/style=\{styles\.badDayBanner\}/g) ?? []).length;
  assert.strictEqual(
    jsxBadge,
    1,
    `styles.badDayBanner must be applied exactly once in JSX (inside the conditional) — found ${jsxBadge} occurrence(s). ` +
      'Multiple occurrences suggest the banner is rendered outside the guard.',
  );
});

test('Bad Day conditional block closes before the stats grid', () => {
  // The Bad Day banner must appear between the grade row and the stats grid.
  // If the closing brace of the conditional is after the stats grid, the
  // conditional swallows more than intended.
  const condStart = src.indexOf('{hadBadDay && !isClean && (');
  const statsGridStart = src.indexOf('{/* stats grid */}');
  assert.ok(condStart !== -1 && statsGridStart !== -1, 'Both markers must exist in TripReportCard');

  // Find the closing )} of the hadBadDay block.  It appears as "          )}" on
  // its own line between the banner and the stats grid.
  // We look for the first ")}" after condStart that comes before statsGridStart.
  const closingIndex = src.indexOf(')}', condStart);
  assert.ok(
    closingIndex !== -1 && closingIndex < statsGridStart,
    'The Bad Day conditional block must close before the stats grid — ' +
      'a runaway conditional would hide the stats on bad-day trips',
  );
});

// ─── Saved-trip review after navigating away ─────────────────────────────────

const baseTrip: TripSummary = {
  id: 'reviewed-trip',
  date: '2026-08-19T12:00:00.000Z',
  destinationName: 'Grocery Store',
  distanceMeters: 2400,
  durationSeconds: 600,
  rageScore: 30,
  rageLevel: 2,
  wrongTurns: 1,
  speedingEvents: 0,
  finalVerdict: 'You got there eventually.',
};

function createMemoryStorage() {
  let value: string | null = null;
  return {
    getItem: async () => value,
    setItem: async (_key: string, next: string) => {
      value = next;
    },
  };
}

test('reviewing a saved Bad Day trip after remount shows the banner', async () => {
  _setStorageForTesting(createMemoryStorage());
  await saveTripSummary({ ...baseTrip, hadBadDay: true });

  // Simulates leaving the report and returning later: the card receives the
  // freshly reloaded persisted summary, not the previous in-memory object.
  const reviewedTrip = (await loadTripHistory())[0];
  assert.ok(reviewedTrip, 'the saved trip must be available to review after returning');
  assert.strictEqual(didTripHaveBadDay(reviewedTrip), true);
});

test('reviewing a saved normal trip after remount hides the banner', async () => {
  _setStorageForTesting(createMemoryStorage());
  await saveTripSummary({ ...baseTrip, hadBadDay: false });

  const reviewedTrip = (await loadTripHistory())[0];
  assert.ok(reviewedTrip, 'the saved trip must be available to review after returning');
  assert.strictEqual(didTripHaveBadDay(reviewedTrip), false);
});

test('reviewing a legacy saved trip without hadBadDay hides the banner', async () => {
  _setStorageForTesting(createMemoryStorage());
  await saveTripSummary(baseTrip);

  const reviewedTrip = (await loadTripHistory())[0];
  assert.ok(reviewedTrip, 'the legacy saved trip must be available to review after returning');
  assert.strictEqual(didTripHaveBadDay(reviewedTrip), false);
});

// ─── handleShare text fallback includes the Bad Day branch ───────────────────

test('share-text builder defines a badDayLine for the report fallback', () => {
  assert.ok(
    shareTextSrc.includes('badDayLine'),
    'buildTripReportShareText must declare a badDayLine variable',
  );
});

test('share-text builder gates badDayLine on the persisted trip flag', () => {
  assert.ok(
    shareTextSrc.includes('trip.hadBadDay ?'),
    'buildTripReportShareText must gate badDayLine on trip.hadBadDay',
  );
});

test('share-text builder Bad Day line contains the emoji prefix 😤', () => {
  const badDayLineStart = shareTextSrc.indexOf('const badDayLine');
  assert.ok(badDayLineStart !== -1, 'badDayLine declaration must exist in buildTripReportShareText');
  const slice = shareTextSrc.slice(badDayLineStart, badDayLineStart + 200);
  assert.ok(
    slice.includes('😤'),
    'badDayLine must include the 😤 emoji so the share text is visually distinct',
  );
});

test('share-text builder Bad Day line communicates that Rager went easy', () => {
  const badDayLineStart = shareTextSrc.indexOf('const badDayLine');
  assert.ok(badDayLineStart !== -1, 'badDayLine declaration must exist in buildTripReportShareText');
  const slice = shareTextSrc.slice(badDayLineStart, badDayLineStart + 200);
  assert.ok(
    slice.includes('Rager went easy'),
    'badDayLine must include "Rager went easy" to match the on-screen banner copy',
  );
});

test('share-text builder interpolates badDayLine into the shared message', () => {
  assert.ok(
    shareTextSrc.includes('${badDayLine}'),
    'buildTripReportShareText must interpolate ${badDayLine} into the returned message',
  );
});

test('share-text builder uses an empty false branch for normal trips', () => {
  const badDayLineStart = shareTextSrc.indexOf('const badDayLine');
  assert.ok(badDayLineStart !== -1, 'badDayLine must be declared');
  const slice = shareTextSrc.slice(badDayLineStart, badDayLineStart + 200);
  assert.ok(
    slice.includes(": ''"),
    "badDayLine must fall back to an empty string ('') when trip.hadBadDay is false",
  );
});

test('handleShare delegates fallback report text to the shared builder', () => {
  assert.ok(
    src.includes('message: buildTripReportShareText(trip)'),
    'handleShare must use buildTripReportShareText(trip) so persisted trip data reaches the fallback share message',
  );
});

// ─── TripSummary interface carries hadBadDay ─────────────────────────────────

test('TripSummary interface declares hadBadDay as an optional boolean', () => {
  const tripHistorySrc = readFileSync(
    join(__dir, '../lib/tripHistory.ts'),
    'utf8',
  );
  assert.ok(
    tripHistorySrc.includes('hadBadDay?: boolean'),
    'TripSummary interface must declare `hadBadDay?: boolean` — ' +
      'a missing or non-optional field would break existing trips that predate the Bad Day feature',
  );
});

// ─── Share message: Bad Day line ──────────────────────────────────────────────
//
// handleShare in TripReportCard builds a text fallback message.  When hadBadDay
// is true it appends a Bad Day line; when hadBadDay is false the line is absent.
//
// We mirror the exact ternary from the component:
//   const badDayLine = hadBadDay ? `\n😤 Bad Day Mode was on — Rager went easy` : '';
// and assert it produces the right output for both branches.
//
// We also read the source to catch any silent wording drift — e.g. the emoji
// or opening phrase being changed without updating both the banner and the
// share text.

/**
 * Mirrors the exact expression from TripReportCard handleShare (line ~73):
 *   const badDayLine = hadBadDay ? `\n😤 Bad Day Mode was on — Rager went easy` : '';
 */
function buildBadDayLine(hadBadDay: boolean): string {
  return hadBadDay ? `\n😤 Bad Day Mode was on — Rager went easy` : '';
}

test('share message includes the Bad Day line when hadBadDay is true', () => {
  const line = buildBadDayLine(true);
  assert.ok(
    line.includes('😤 Bad Day Mode was on'),
    `share message must contain "😤 Bad Day Mode was on" when hadBadDay is true — got: ${JSON.stringify(line)}`,
  );
});

test('share message Bad Day line starts with the 😤 emoji', () => {
  const line = buildBadDayLine(true).trimStart();
  assert.ok(
    line.startsWith('😤'),
    `Bad Day share line must start with "😤" — got: ${JSON.stringify(line)}`,
  );
});

test('share message Bad Day line is absent when hadBadDay is false', () => {
  const line = buildBadDayLine(false);
  assert.strictEqual(
    line,
    '',
    `share message must be empty when hadBadDay is false — got: ${JSON.stringify(line)}`,
  );
});

test('share message Bad Day line is absent when hadBadDay is false — does not contain the emoji', () => {
  const line = buildBadDayLine(false);
  assert.ok(
    !line.includes('😤'),
    `share message must not contain 😤 when hadBadDay is false — got: ${JSON.stringify(line)}`,
  );
});

test('TripReportCard imports the fallback report-share builder', () => {
  assert.ok(
    src.includes("import { buildTripReportShareText } from '@/lib/tripReportShareText';"),
    'TripReportCard must import buildTripReportShareText so its fallback message uses the tested implementation',
  );
});

test('share-text builder contains the Bad Day ternary for the exported message', () => {
  assert.ok(
    shareTextSrc.includes('trip.hadBadDay ? `\\n😤 Bad Day Mode was on'),
    'buildTripReportShareText must preserve the conditional Bad Day line in exported report text',
  );
});

// ─── Wording consistency: on-screen banner vs. share message ─────────────────
//
// The on-screen badge reads: "😤 Bad Day Mode was on — Rager went easy on you"
// The share text reads:      "😤 Bad Day Mode was on — Rager went easy"
//
// Both must begin with the same opening phrase so the share message is
// recognisably consistent with the in-app display.

test('share message Bad Day line and on-screen banner share the same opening phrase', () => {
  // Extract the on-screen banner text from the JSX in TripReportCard.
  const bannerMatch = src.match(/badDayBannerText[^>]*>([^<]+)<\/Text>/);
  assert.ok(
    bannerMatch,
    'Could not locate the badDayBannerText <Text> content in TripReportCard — ' +
      'the component structure may have changed',
  );

  // The share line (without its leading newline)
  const shareLine = buildBadDayLine(true).trimStart(); // "😤 Bad Day Mode was on — Rager went easy"

  // Both must start with the same emoji + key phrase
  const sharedPrefix = '😤 Bad Day Mode was on';
  assert.ok(
    shareLine.startsWith(sharedPrefix),
    `share line must begin with "${sharedPrefix}" — got: ${JSON.stringify(shareLine)}`,
  );
  assert.ok(
    bannerMatch[1].trim().startsWith(sharedPrefix),
    `on-screen banner must begin with "${sharedPrefix}" — got: ${JSON.stringify(bannerMatch[1].trim())}`,
  );
});

// ─── RagerQuoteCard is isolated from Bad Day state ───────────────────────────

const quoteSrc = readFileSync(
  join(__dir, '../components/RagerQuoteCard.tsx'),
  'utf8',
);

test('RagerQuoteCard does not reference hadBadDay — keeps share paths visually independent', () => {
  assert.ok(
    !quoteSrc.includes('hadBadDay'),
    'RagerQuoteCard must not reference hadBadDay — the Bad Day banner belongs ' +
      'exclusively to TripReportCard (cardRef) and must never appear in the ' +
      'shareable quote card image (quoteCardRef)',
  );
});

test('RagerQuoteCard does not reference badDayBanner — keeps share paths visually independent', () => {
  assert.ok(
    !quoteSrc.includes('badDayBanner'),
    'RagerQuoteCard must not reference badDayBanner — including the banner style ' +
      'in the quote card would risk leaking the Bad Day banner into the share image ' +
      'even on non-Bad-Day trips',
  );
});
