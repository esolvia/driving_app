/**
 * Source-level regression coverage for the spoken confirmation after a favorite
 * rename. The native flows live in map.tsx because iOS uses Alert.prompt while
 * Android uses the custom rename modal; importing that screen in Node tests
 * would pull in React Native, so these assertions deliberately inspect the
 * bounded production branches instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

function extractBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.indexOf(startMarker);
  assert.ok(start >= 0, `Expected map.tsx to contain "${startMarker}"`);

  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(end >= 0, `Expected "${endMarker}" after "${startMarker}"`);

  return source.slice(start, end);
}

function assertSuccessfulRenameSpeaksQuip(branch: string, renameCall: string, label: string): void {
  const renameIdx = branch.indexOf(renameCall);
  const reloadIdx = branch.indexOf('const updated = await loadSavedPlaces()', renameIdx);
  const saveIdx = branch.indexOf('setSaved(updated)', reloadIdx);
  const speakIdx = branch.indexOf('speakAiLine(', saveIdx);
  const eventIdx = branch.indexOf("'favorite_renamed'", speakIdx);
  const quipIdx = branch.indexOf('quip,', eventIdx);

  assert.ok(renameIdx >= 0, `${label} must save the favorite rename`);
  assert.ok(reloadIdx > renameIdx, `${label} must reload saved places after the rename`);
  assert.ok(saveIdx > reloadIdx, `${label} must update the saved-place state after the rename`);
  assert.ok(speakIdx > saveIdx, `${label} must speak after the successful rename is saved`);
  assert.ok(eventIdx > speakIdx, `${label} must use the favorite_renamed speech event`);
  assert.ok(quipIdx > eventIdx, `${label} must pass the selected quip to speakAiLine`);
}

test('RENAME_QUIPS always has a line available for a renamed favorite', () => {
  const declaration = extractBetween(mapSrc, 'const RENAME_QUIPS = [', '];');
  const entries = declaration.match(/["'][^"']+["']/g) ?? [];

  assert.ok(entries.length > 0, 'RENAME_QUIPS must be non-empty so a successful rename has speech output');
});

test('iOS successful favorite rename saves and speaks the selected quip', () => {
  const favoriteHandler = extractBetween(
    mapSrc,
    'onLongPressFavorite: (place) => {',
    'onLongPressRemembered: (place) => {',
  );
  const iosBranch = extractBetween(
    favoriteHandler,
    "if (Platform.OS === 'ios') {",
    '} else {',
  );

  assertSuccessfulRenameSpeaksQuip(
    iosBranch,
    'await renameFavorite(place.shortName, trimmed);',
    'iOS Alert.prompt rename callback',
  );
});

test('Android rename field submission saves and speaks the selected quip', () => {
  const submitBranch = extractBetween(
    mapSrc,
    'onSubmitEditing={async () => {',
    '              />',
  );

  assertSuccessfulRenameSpeaksQuip(
    submitBranch,
    'await renameFavorite(renameTarget.shortName, trimmed);',
    'Android rename field submission',
  );
});

test('Android rename button confirmation saves and speaks the selected quip', () => {
  const confirmBranch = extractBetween(
    mapSrc,
    'style={[styles.renameBtn, styles.renameBtnConfirm]}',
    '                </Pressable>',
  );

  assertSuccessfulRenameSpeaksQuip(
    confirmBranch,
    'await renameFavorite(renameTarget.shortName, trimmed);',
    'Android rename button confirmation',
  );
});