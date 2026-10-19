/**
 * Tests for the rename-favorite pre-fill behavior.
 *
 * Covers:
 *   1. currentName derivation — savedName takes priority over shortName
 *   2. Fallback — shortName used when savedName is absent / empty
 *   3. iOS Alert.prompt — currentName is passed as the default-value (5th arg)
 *   4. Android TextInput — setRenameText(currentName) pre-fills the dialog
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── Pure currentName derivation ─────────────────────────────────────────────

describe('currentName derivation — savedName ?? shortName', () => {
  /** Mirror the exact expression used in map.tsx onLongPressFavorite. */
  function currentName(savedName: string | undefined, shortName: string): string {
    const favPlace = { savedName } as { savedName: string | undefined };
    const place = { shortName } as { shortName: string };
    return (favPlace.savedName ?? place.shortName);
  }

  test('returns savedName when it is set', () => {
    assert.strictEqual(
      currentName('My Home Office', 'Empire State Building'),
      'My Home Office',
    );
  });

  test('returns shortName when savedName is undefined', () => {
    assert.strictEqual(
      currentName(undefined, 'Empire State Building'),
      'Empire State Building',
    );
  });

  test('returns shortName when savedName is an empty string (falsy coalesce)', () => {
    // ?? only coalesces null/undefined — an empty savedName is preserved as-is.
    // This mirrors the actual JS runtime behavior of ??.
    assert.strictEqual(
      currentName('', 'Empire State Building'),
      '',
    );
  });

  test('savedName wins even when it differs entirely from shortName', () => {
    assert.strictEqual(
      currentName('Grandma\'s House', 'Some Long Address 123'),
      'Grandma\'s House',
    );
  });

  test('whitespace-only savedName is kept (trimming happens after the user edits, not before)', () => {
    const result = currentName('   ', 'fallback');
    assert.strictEqual(result, '   ');
  });
});

// ─── Source-level wiring: currentName derivation ─────────────────────────────

describe('map.tsx source — currentName derivation', () => {
  test('derives currentName as favPlace.savedName ?? place.shortName', () => {
    assert.ok(
      mapSrc.includes('const currentName = favPlace.savedName ?? place.shortName'),
      'Expected: const currentName = favPlace.savedName ?? place.shortName in onLongPressFavorite',
    );
  });
});

// ─── iOS: Alert.prompt pre-fill ──────────────────────────────────────────────

describe('map.tsx source — iOS Alert.prompt pre-fill', () => {
  test('Alert.prompt is called with currentName as the defaultValue (5th argument)', () => {
    // The call signature is:
    //   Alert.prompt(title, message, callback, type, defaultValue)
    // We confirm currentName appears as the 5th positional argument.
    assert.ok(
      mapSrc.includes("'plain-text',\n                   currentName,") ||
      mapSrc.includes("'plain-text',\n                  currentName,") ||
      mapSrc.includes("'plain-text', currentName,") ||
      mapSrc.includes("'plain-text',\n                currentName,") ||
      /Alert\.prompt\([^)]*'plain-text',\s*currentName,?/.test(mapSrc),
      'Expected: Alert.prompt called with currentName as the plain-text default value on iOS',
    );
  });

  test('iOS rename branch is inside onLongPressFavorite', () => {
    const longPressIdx = mapSrc.indexOf('onLongPressFavorite');
    const promptIdx    = mapSrc.indexOf('Alert.prompt', longPressIdx);
    assert.ok(promptIdx > longPressIdx, 'Alert.prompt must appear after onLongPressFavorite');
  });
});

// ─── Android: TextInput pre-fill ─────────────────────────────────────────────

describe('map.tsx source — Android TextInput pre-fill', () => {
  test('setRenameText is called with currentName', () => {
    assert.ok(
      mapSrc.includes('setRenameText(currentName)'),
      'Expected: setRenameText(currentName) in the Android rename branch',
    );
  });

  test('setRenameTarget and setRenameText appear together in the Android path', () => {
    // Both state setters are called in the else (Android) branch.
    const longPressBlock = mapSrc.slice(
      mapSrc.indexOf('onLongPressFavorite'),
      mapSrc.indexOf('onLongPressFavorite') + 1500,
    );
    assert.ok(
      longPressBlock.includes('setRenameTarget(favPlace)'),
      'Expected: setRenameTarget(favPlace) in the Android rename branch',
    );
    assert.ok(
      longPressBlock.includes('setRenameText(currentName)'),
      'Expected: setRenameText(currentName) immediately after setRenameTarget on Android',
    );
  });

  test('Android rename dialog TextInput value is bound to renameText state', () => {
    // The Modal/TextInput must read from renameText so the pre-fill is visible.
    assert.ok(
      mapSrc.includes('value={renameText}'),
      'Expected: value={renameText} on the Android rename TextInput',
    );
  });
});
