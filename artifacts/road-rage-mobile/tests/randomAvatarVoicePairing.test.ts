/**
 * Random avatar selection remains session-stable after removing client voice
 * pairing. The stored `random` sentinel may roll only once during hydration;
 * consumers use the resulting concrete resolvedAvatarId.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AVATAR_CHARACTERS, RANDOM_AVATAR, resolveAvatarId } from '../lib/avatars';
import { resolveQuoteCardProps } from '../lib/quoteCardProps';

const _dir = dirname(fileURLToPath(import.meta.url));

describe('random avatar resolution', () => {
  test('resolveAvatarId always returns a concrete catalog id', () => {
    for (let i = 0; i < 30; i++) {
      const id = resolveAvatarId(RANDOM_AVATAR);
      assert.ok(AVATAR_CHARACTERS.some((character) => character.id === id));
    }
  });

  test('RageContext resolves the stored selection once during hydration', () => {
    const src = readFileSync(join(_dir, '../contexts/RageContext.tsx'), 'utf8');
    const hydrationStart = src.indexOf('AsyncStorage.getItem(STORAGE_KEY)');
    const hydrationEnd = src.indexOf('// Load persisted grudge level', hydrationStart);
    const hydration = src.slice(hydrationStart, hydrationEnd);
    const calls = hydration.match(/resolveAvatarId\(/g) ?? [];
    assert.equal(calls.length, 1, `hydration must resolve once, found ${calls.length}`);
    assert.match(hydration, /setResolvedAvatarId\(resolveAvatarId\(merged\.avatarCharacter\)\)/);
    assert.ok(!hydration.includes('defaultVoice'));
  });

  test("map.tsx opens the session with RageContext's resolvedAvatarId", () => {
    const src = readFileSync(join(_dir, '../app/map.tsx'), 'utf8');
    assert.ok(
      /resolveOpenAvatarId\(\s*charId\s*,\s*resolvedAvatarId\s*\)/.test(src),
      'map must not re-roll a stored random selection',
    );
  });

  test('quote cards use the pre-resolved avatar deterministically', () => {
    for (const character of AVATAR_CHARACTERS) {
      const first = resolveQuoteCardProps(character.id);
      const second = resolveQuoteCardProps(character.id);
      assert.deepEqual(first, second);
      assert.equal(first.avatarThumb, character.thumb);
      assert.equal(first.avatarLabel, character.label);
    }
  });
});