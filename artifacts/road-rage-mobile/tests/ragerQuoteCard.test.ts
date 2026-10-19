/**
 * Tests for the Rager quote-card avatar identity logic.
 *
 * Two layers tested:
 *
 *   1. Prop mapping — resolveQuoteCardProps() from lib/quoteCardProps.ts
 *      (the same function TripReportCard uses to build the identity props it
 *      passes to RagerQuoteCard). For every AVATAR_CHARACTERS entry we verify
 *      that characterName, avatarLabel, and avatarThumb are correctly
 *      forwarded — a stale CDN URL or wrong label would fail here.
 *      (The legacy voice picker labels are retired; characterName now comes
 *      from the avatar catalog entry itself.)
 *
 *   2. Capture-ref wiring — a source-level assertion that handleShareBestMoment
 *      in TripReportCard calls captureRef(quoteCardRef …) and NOT captureRef(cardRef …).
 *      If someone accidentally swaps the refs the wrong (blank) card gets shared.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AVATAR_CHARACTERS, resolveAvatarId } from '../lib/avatars';
import { resolveQuoteCardProps } from '../lib/quoteCardProps';
const __dir = dirname(fileURLToPath(import.meta.url));

// ─── helpers ─────────────────────────────────────────────────────────────────

/** Read TripReportCard source once for structural assertions. */
function readTripReportCard(): string {
  return readFileSync(
    join(__dir, '../components/TripReportCard.tsx'),
    'utf8',
  );
}

// ─── resolveQuoteCardProps — characterName (avatar label) ────────────────────

test('every AVATAR_CHARACTERS entry maps characterName to its own label', () => {
  for (const avatar of AVATAR_CHARACTERS) {
    const { characterName } = resolveQuoteCardProps(avatar.id);
    assert.strictEqual(
      characterName,
      avatar.label,
      `avatar ${avatar.id}: expected characterName "${avatar.label}", got "${characterName}"`,
    );
  }
});

test('unknown avatar id falls back to the first catalog entry for characterName', () => {
  const { characterName } = resolveQuoteCardProps('non-existent-avatar-id');
  assert.strictEqual(
    characterName,
    AVATAR_CHARACTERS[0]!.label,
    `unknown avatar should fall back to "${AVATAR_CHARACTERS[0]!.label}", got "${characterName}"`,
  );
});

test('unknown avatar id falls back to some catalog label', () => {
  const catalogLabels = AVATAR_CHARACTERS.map((a) => a.label);
  const { avatarLabel } = resolveQuoteCardProps('non-existent-avatar-id');
  assert.ok(
    catalogLabels.includes(avatarLabel),
    `unknown avatar id resolved to "${avatarLabel}" which is not in the catalog`,
  );
});

// ─── resolveQuoteCardProps — avatarThumb URL ──────────────────────────────────

test('every AVATAR_CHARACTERS entry maps to a non-empty avatarThumb URL', () => {
  for (const avatar of AVATAR_CHARACTERS) {
    const { avatarThumb } = resolveQuoteCardProps(avatar.id);
    assert.ok(
      avatarThumb?.startsWith('https://'),
      `avatar ${avatar.label} thumb "${avatarThumb}" is not an https URL`,
    );
  }
});

test('avatarThumb matches the catalog entry directly — no accidental cross-wiring', () => {
  for (const avatar of AVATAR_CHARACTERS) {
    const { avatarThumb } = resolveQuoteCardProps(avatar.id);
    assert.strictEqual(
      avatarThumb,
      avatar.thumb,
      `avatar ${avatar.label}: thumb resolved to "${avatarThumb}" but catalog has "${avatar.thumb}"`,
    );
  }
});

test('avatarThumb and avatarLabel come from the same catalog entry — no cross-wiring', () => {
  for (const avatar of AVATAR_CHARACTERS) {
    const { avatarThumb, avatarLabel } = resolveQuoteCardProps(avatar.id);
    assert.strictEqual(
      avatarLabel,
      avatar.label,
      `cross-wiring: label came from wrong entry (expected "${avatar.label}")`,
    );
    assert.strictEqual(
      avatarThumb,
      avatar.thumb,
      `cross-wiring: thumb came from wrong entry`,
    );
  }
});

test('unknown avatar id falls back to some catalog thumb', () => {
  const catalogThumbs = AVATAR_CHARACTERS.map((a) => a.thumb);
  const { avatarThumb } = resolveQuoteCardProps('non-existent-avatar-id');
  assert.ok(
    avatarThumb && catalogThumbs.includes(avatarThumb),
    `unknown avatar id resolved to thumb "${avatarThumb}" which is not in the catalog`,
  );
});

// ─── resolveQuoteCardProps — full catalog coverage ───────────────────────────

test('every AVATAR_CHARACTERS entry resolves without throwing', () => {
  let count = 0;
  for (const avatar of AVATAR_CHARACTERS) {
    const props = resolveQuoteCardProps(avatar.id);
    assert.ok(props.characterName.length > 0, 'characterName must not be blank');
    assert.ok(props.avatarLabel.length > 0, 'avatarLabel must not be blank');
    assert.ok(props.avatarThumb && props.avatarThumb.length > 0, 'avatarThumb must not be blank');
    count++;
  }
  assert.strictEqual(
    count,
    AVATAR_CHARACTERS.length,
    'every catalog entry must be covered',
  );
});

// ─── TripReportCard source — quoteCardRef wiring ─────────────────────────────

test('TripReportCard uses resolveQuoteCardProps to build RagerQuoteCard props', () => {
  const src = readTripReportCard();
  assert.ok(
    src.includes('resolveQuoteCardProps'),
    'TripReportCard must call resolveQuoteCardProps — direct inline logic was removed in favour of the testable helper',
  );
});

test('handleShareBestMoment captures quoteCardRef, not cardRef', () => {
  const src = readTripReportCard();

  // Find the handleShareBestMoment function body
  const fnStart = src.indexOf('handleShareBestMoment');
  assert.ok(fnStart !== -1, 'handleShareBestMoment must exist in TripReportCard');

  // Grab a generous slice of the function body (up to the next top-level const/function)
  const fnBody = src.slice(fnStart, fnStart + 1500);

  // The ref passed to captureRef must be quoteCardRef
  assert.ok(
    fnBody.includes('captureRef(quoteCardRef'),
    'handleShareBestMoment must call captureRef(quoteCardRef …) — using cardRef would capture the full report card, not the quote card',
  );

  // Confirm the plain cardRef is NOT used inside handleShareBestMoment
  // (strip the quoteCardRef occurrences first so we don't accidentally match them)
  const withoutQuoteCardRef = fnBody.replace(/quoteCardRef/g, '__QUOTE__');
  assert.ok(
    !withoutQuoteCardRef.includes('captureRef(cardRef'),
    'handleShareBestMoment must NOT call captureRef(cardRef …) — that would share the full trip card instead of the quote card',
  );
});

test('TripReportCard declares both quoteCardRef and cardRef as separate refs', () => {
  const src = readTripReportCard();
  assert.ok(
    src.includes('quoteCardRef') && src.includes('cardRef'),
    'TripReportCard must declare both quoteCardRef and cardRef',
  );
  // They must be separate useRef calls
  const quoteRefCount = (src.match(/quoteCardRef\s*=\s*useRef/g) ?? []).length;
  const cardRefCount = (src.match(/\bcardRef\s*=\s*useRef/g) ?? []).length;
  assert.strictEqual(quoteRefCount, 1, 'quoteCardRef must be declared exactly once with useRef');
  assert.strictEqual(cardRefCount, 1, 'cardRef must be declared exactly once with useRef');
});

test('off-screen RagerQuoteCard element is bound to quoteCardRef', () => {
  const src = readTripReportCard();
  // The offscreen View must have ref={quoteCardRef}
  assert.ok(
    src.includes('ref={quoteCardRef}'),
    'The off-screen RagerQuoteCard wrapper must carry ref={quoteCardRef} so captureRef targets the right element',
  );
});

// ─── RagerQuoteCard source — avatarThumb rendering branch ────────────────────
// These tests verify the component source expresses the correct conditional
// branching for avatarThumb.  React Native cannot be fully rendered in a plain
// Node test runner, so we assert at the source level — the same pattern used
// throughout this test suite.

const quoteCardSrc = readFileSync(
  join(__dir, '../components/RagerQuoteCard.tsx'),
  'utf8',
);

test('RagerQuoteCard renders <Image> when avatarThumb is truthy', () => {
  // The truthiness guard must exist
  assert.ok(
    quoteCardSrc.includes('avatarThumb ?'),
    'RagerQuoteCard must branch on avatarThumb with a ternary / conditional: `avatarThumb ?`',
  );
  // The Image element with the uri source must be present
  assert.ok(
    quoteCardSrc.includes('source={{ uri: avatarThumb }}'),
    'RagerQuoteCard must render <Image source={{ uri: avatarThumb }} /> in the truthy branch',
  );
});

test('RagerQuoteCard renders the initial-letter placeholder when avatarThumb is null or empty', () => {
  // The falsy branch must render a View with the avatarInitial style
  assert.ok(
    quoteCardSrc.includes('avatarInitial'),
    'RagerQuoteCard must render a View with avatarInitial style in the falsy branch',
  );
  // The placeholder shows an emoji or initial character — either form is acceptable
  const hasCharInitial = quoteCardSrc.includes('characterName.charAt(0)');
  const hasEmojiPlaceholder = quoteCardSrc.includes('🤬') || quoteCardSrc.includes('avatarInitialText');
  assert.ok(
    hasCharInitial || hasEmojiPlaceholder,
    'RagerQuoteCard must display a placeholder (character initial or emoji) inside the avatarInitial View',
  );
});

test('RagerQuoteCard truthy branch uses the avatarThumb style, not the initial style', () => {
  // The Image must carry the avatarThumb style
  assert.ok(
    quoteCardSrc.includes('style={styles.avatarThumb}'),
    'RagerQuoteCard <Image> must use styles.avatarThumb so it matches the design spec',
  );
});

test('RagerQuoteCard falsy branch uses the avatarInitial style, not the image style', () => {
  // The placeholder View must carry the avatarInitial style
  assert.ok(
    quoteCardSrc.includes('style={styles.avatarInitial}'),
    'RagerQuoteCard placeholder View must use styles.avatarInitial',
  );
});

test('RagerQuoteCard avatarThumb branch is mutually exclusive with the initial branch', () => {
  // The ternary structure must mean exactly one of the two branches renders.
  // We verify by checking the ternary operator separating them.
  // Pattern: avatarThumb ? ( <Image ... ) : ( <View style={styles.avatarInitial} ... )
  const ternaryMatch = /avatarThumb\s*\?[\s\S]*?avatarInitial/.test(quoteCardSrc);
  assert.ok(
    ternaryMatch,
    'RagerQuoteCard must use a single ternary that alternates between <Image> and the initial <View> — both rendering simultaneously would show two elements',
  );
});

test('RagerQuoteCard avatarThumb prop type allows null so callers can pass null safely', () => {
  // The Props interface must declare avatarThumb as string | null
  assert.ok(
    quoteCardSrc.includes('avatarThumb: string | null'),
    'Props interface must declare avatarThumb as `string | null` to make the null path type-safe',
  );
});

// ─── TripReportCard source — destinationName fallback ────────────────────────
// RagerQuoteCard renders destinationName in the footer.  If navigation ends
// before a destination is set (early cancel, GPS failure) trip.destinationName
// could be an empty string.  TripReportCard must always resolve a non-empty
// fallback before forwarding the prop so the shared card never shows a blank
// footer.

const tripReportSrc = readTripReportCard();
const tripReportShareTextSrc = readFileSync(
  join(__dir, '../lib/tripReportShareText.ts'),
  'utf8',
);

test('TripReportCard passes a fallback when destinationName is empty — RagerQuoteCard prop', () => {
  // The JSX attribute that feeds RagerQuoteCard must use a non-empty fallback.
  // Acceptable patterns: `trip.destinationName || 'Unknown destination'`
  // We match the exact fallback introduced to guard the quote card footer.
  assert.ok(
    tripReportSrc.includes("trip.destinationName || 'Unknown destination'"),
    "TripReportCard must forward `trip.destinationName || 'Unknown destination'` to RagerQuoteCard — " +
      'a bare trip.destinationName would leave the footer blank when navigation ends early',
  );
});

test('destinationName fallback string passed to RagerQuoteCard is non-empty', () => {
  // Extract just the RagerQuoteCard usage block to verify the fallback value itself.
  const ragerQuoteCardBlock = (() => {
    const start = tripReportSrc.indexOf('<RagerQuoteCard');
    const end = tripReportSrc.indexOf('/>', start);
    return start !== -1 && end !== -1 ? tripReportSrc.slice(start, end + 2) : '';
  })();

  assert.ok(
    ragerQuoteCardBlock.length > 0,
    'Could not locate <RagerQuoteCard … /> block in TripReportCard source',
  );

  // Confirm that the destinationName attribute inside the block is not just
  // a bare prop reference without a fallback.
  assert.ok(
    !ragerQuoteCardBlock.match(/destinationName=\{trip\.destinationName\}/),
    'destinationName passed to RagerQuoteCard must use a fallback — bare `{trip.destinationName}` with no `||` guard found',
  );
});

test('TripReportCard header sub-text uses the Unknown destination fallback', () => {
  // The <Text style={styles.headerSub}> element must guard against an empty
  // destinationName so the header never shows a blank line when navigation
  // ends early.
  assert.ok(
    tripReportSrc.includes("trip.destinationName || 'Unknown destination'"),
    "TripReportCard headerSub Text must use `trip.destinationName || 'Unknown destination'` — bare `trip.destinationName` would show blank text when navigation ends before a destination is set",
  );
});

test('TripReportCard Share SHAME message uses the Unknown destination fallback', () => {
  // buildTripReportShareText builds the fallback message containing "Destination: …".
  // It must apply the same fallback so the shared text is never blank.
  assert.ok(
    tripReportShareTextSrc.includes("trip.destinationName || 'Unknown destination'"),
    "buildTripReportShareText must use `trip.destinationName || 'Unknown destination'`",
  );
  assert.ok(
    tripReportSrc.includes('message: buildTripReportShareText(trip)'),
    'handleShare must delegate the Share SHAME fallback message to buildTripReportShareText(trip)',
  );
});

test('TripReportCard Share Best Moment message uses the Unknown destination fallback', () => {
  // handleShareBestMoment builds a text message containing "trip to …".
  // It must apply the same fallback.
  const bestMomentBlock = (() => {
    const start = tripReportSrc.indexOf('handleShareBestMoment');
    const end = tripReportSrc.indexOf('handleDriveAgain', start);
    return start !== -1 && end !== -1 ? tripReportSrc.slice(start, end) : '';
  })();
  assert.ok(
    bestMomentBlock.length > 0,
    'Could not locate handleShareBestMoment block in TripReportCard source',
  );
  assert.ok(
    bestMomentBlock.includes("|| 'Unknown destination'"),
    "handleShareBestMoment text block must apply the `|| 'Unknown destination'` fallback",
  );
});

test('all three report-card destinationName usages apply the Unknown destination fallback', () => {
  // Count guarded patterns across the component and its extracted Share SHAME builder.
  const source = `${tripReportSrc}\n${tripReportShareTextSrc}`;
  const matches = source.match(/trip\.destinationName\s*\|\|\s*'Unknown destination'/g) ?? [];
  assert.ok(
    matches.length >= 3,
    `Expected at least 3 guarded destination usages across TripReportCard and tripReportShareText — found ${matches.length}`,
  );
});

// ─── RagerQuoteCard source — clean-run strip rendering ───────────────────────

test('RagerQuoteCard renders the cleanStrip only when isClean is truthy', () => {
  // The conditional must use the short-circuit pattern `{isClean && (`
  assert.ok(
    quoteCardSrc.includes('{isClean && ('),
    'RagerQuoteCard must guard the cleanStrip with `{isClean && (` so it is absent on dirty trips',
  );
});

test('RagerQuoteCard clean strip text contains "CLEAN RUN"', () => {
  assert.ok(
    quoteCardSrc.includes('CLEAN RUN'),
    'RagerQuoteCard cleanStrip must contain the text "CLEAN RUN"',
  );
});

// ─── TripReportCard source — isClean forwarding ──────────────────────────────

test('TripReportCard passes isClean={isClean} to RagerQuoteCard', () => {
  assert.ok(
    tripReportSrc.includes('isClean={isClean}'),
    'TripReportCard must forward `isClean={isClean}` to RagerQuoteCard — a missing or hardcoded value would silently show/hide the strip',
  );
});

// ─── RagerQuoteCard source — font-size switching & overflow prevention ────────
// React Native cannot be fully rendered in a plain Node test runner, so we
// assert at the source level — the same pattern used throughout this test suite.

test('RagerQuoteCard applies quoteTextLong style when quote is longer than 120 characters', () => {
  // The conditional spread must reference `quote.length > 120`
  assert.ok(
    quoteCardSrc.includes('quote.length > 120'),
    'RagerQuoteCard must conditionally apply quoteTextLong when quote.length > 120 — missing this check means long quotes always render at the default (large) font size and may clip',
  );
  // The style array must spread quoteTextLong as the override
  assert.ok(
    quoteCardSrc.includes('styles.quoteTextLong'),
    'RagerQuoteCard must reference styles.quoteTextLong in the quoteText style array — the override style must exist in StyleSheet.create',
  );
});

test('RagerQuoteCard quoteText style has fontSize 18 for short quotes', () => {
  // Extract the quoteText block from the StyleSheet.create call.
  // We look for `quoteText:` followed by its opening brace.
  const quoteTextMatch = quoteCardSrc.match(/quoteText:\s*\{[^}]+\}/);
  assert.ok(
    quoteTextMatch,
    'RagerQuoteCard styles must contain a quoteText block',
  );
  assert.ok(
    quoteTextMatch[0].includes('fontSize: 18'),
    `quoteText style must declare fontSize: 18 (the default for short quotes ≤120 chars) — got: ${quoteTextMatch[0]}`,
  );
});

test('RagerQuoteCard quoteTextLong style has fontSize 14 for long quotes', () => {
  // Extract the quoteTextLong block from the StyleSheet.create call.
  const quoteTextLongMatch = quoteCardSrc.match(/quoteTextLong:\s*\{[^}]+\}/);
  assert.ok(
    quoteTextLongMatch,
    'RagerQuoteCard styles must contain a quoteTextLong block that overrides the font size for long quotes (>120 chars)',
  );
  assert.ok(
    quoteTextLongMatch[0].includes('fontSize: 14'),
    `quoteTextLong style must declare fontSize: 14 (the smaller size for long quotes) — got: ${quoteTextLongMatch[0]}`,
  );
});

test('RagerQuoteCard quoteBlock style has no fixed minHeight — it must grow to fit the quote', () => {
  // Extract the quoteBlock block from the StyleSheet.create call.
  const quoteBlockMatch = quoteCardSrc.match(/quoteBlock:\s*\{[^}]+\}/);
  assert.ok(
    quoteBlockMatch,
    'RagerQuoteCard styles must contain a quoteBlock block',
  );
  assert.ok(
    !quoteBlockMatch[0].includes('minHeight'),
    'quoteBlock must NOT set a minHeight — a fixed minHeight would prevent the block from growing to fit a long verdict and cause text clipping in the shared PNG',
  );
});

// ─── RagerQuoteCard source — QUOTE_CARD_WIDTH constant ───────────────────────

test('QUOTE_CARD_WIDTH is exported from RagerQuoteCard', () => {
  // The constant must be exported so TripReportCard and tests can import it.
  // If someone converts it to a file-local `const` the export disappears and
  // react-native-view-shot cannot rely on a stable external contract.
  assert.ok(
    quoteCardSrc.includes('export const QUOTE_CARD_WIDTH'),
    'RagerQuoteCard must export QUOTE_CARD_WIDTH — a non-exported constant cannot be verified by callers or tests',
  );
});

test('card StyleSheet entry uses QUOTE_CARD_WIDTH constant — not a hardcoded number', () => {
  // Extract the card: { … } block from the StyleSheet.create call.
  const cardStyleMatch = quoteCardSrc.match(/\bcard:\s*\{[^}]+\}/);
  assert.ok(
    cardStyleMatch,
    'RagerQuoteCard styles must contain a card: { … } block',
  );
  const cardBlock = cardStyleMatch[0];

  // The width value must reference the constant, not a numeric literal.
  assert.ok(
    cardBlock.includes('width: QUOTE_CARD_WIDTH'),
    'card style must set `width: QUOTE_CARD_WIDTH` — a hardcoded literal (e.g. 360) would go undetected if the constant is later changed',
  );

  // Guard: the literal 360 must NOT appear as the width value.
  assert.ok(
    !cardBlock.match(/width:\s*360\b/),
    'card style must not hardcode 360 as the width — always reference QUOTE_CARD_WIDTH so a future resize keeps the PNG and the constant in sync',
  );
});

// ─── TripReportCard source — off-screen wrapper width ────────────────────────

test('TripReportCard offScreen wrapper style does not set a conflicting width', () => {
  // The off-screen View wraps RagerQuoteCard so react-native-view-shot can
  // capture it. If the wrapper forces its own `width` it overrides the card's
  // own width: QUOTE_CARD_WIDTH, producing a shrunken or wrong-sized PNG.
  const offScreenMatch = tripReportSrc.match(/offScreen:\s*\{[^}]+\}/);
  assert.ok(
    offScreenMatch,
    'TripReportCard styles must contain an offScreen: { … } block',
  );
  const offScreenBlock = offScreenMatch[0];

  assert.ok(
    !offScreenBlock.match(/\bwidth\s*:/),
    'TripReportCard offScreen style must NOT set a width — that would conflict with RagerQuoteCard\'s own width: QUOTE_CARD_WIDTH and collapse the PNG',
  );
});
