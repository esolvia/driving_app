/**
 * Regression coverage for removing legacy avatar-to-voice pairing.
 *
 * Avatar selection now controls the face only. Companion TTS voices are
 * resolved by the server from the saved profile (or its fixed default), so the
 * mobile avatar catalog and RageContext must not recreate a client voice label.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { AVATAR_CHARACTERS } from '../lib/avatars';

const _dir = dirname(fileURLToPath(import.meta.url));
const rageContextSrc = readFileSync(join(_dir, '../contexts/RageContext.tsx'), 'utf8');
const avatarsSrc = readFileSync(join(_dir, '../lib/avatars.ts'), 'utf8');

interface Settings {
  avatarCharacter: string;
  voiceOn: boolean;
}

function applySetAvatarCharacter(prev: Settings, id: string): Settings {
  return { ...prev, avatarCharacter: id };
}

test('every avatar catalog entry contains identity and artwork only', () => {
  for (const character of AVATAR_CHARACTERS) {
    assert.equal(typeof character.id, 'string');
    assert.equal(typeof character.label, 'string');
    assert.equal(typeof character.thumb, 'string');
    assert.equal(
      'defaultVoice' in character,
      false,
      `${character.label} must not carry a retired client voice label`,
    );
  }
});

test('selecting each avatar changes only avatarCharacter', () => {
  for (const character of AVATAR_CHARACTERS) {
    const before: Settings = {
      avatarCharacter: AVATAR_CHARACTERS[0]!.id,
      voiceOn: false,
    };
    const after = applySetAvatarCharacter(before, character.id);
    assert.equal(after.avatarCharacter, character.id);
    assert.equal(after.voiceOn, false);
    assert.deepEqual(Object.keys(after).sort(), ['avatarCharacter', 'voiceOn']);
  }
});

test('avatar catalog source has no defaultVoice or retired RageVoice dependency', () => {
  assert.ok(!avatarsSrc.includes('defaultVoice'));
  assert.ok(!avatarsSrc.includes('RageVoice'));
});

test('RageContext exposes avatar selection without setVoice', () => {
  assert.ok(rageContextSrc.includes('setAvatarCharacter'));
  assert.ok(!/\bsetVoice\s*:/.test(rageContextSrc));
  assert.ok(!rageContextSrc.includes('RageVoice'));
  assert.ok(!rageContextSrc.includes('RAGE_VOICES'));
});

test('RageContext persists avatarCharacter without adding a voice field', () => {
  const start = rageContextSrc.indexOf('setAvatarCharacter = useCallback');
  assert.ok(start !== -1, 'setAvatarCharacter callback must exist');
  const body = rageContextSrc.slice(start, start + 800);
  assert.ok(body.includes('avatarCharacter: id'));
  assert.ok(body.includes('AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next))'));
  assert.ok(!/\bvoice\s*:/.test(body), 'avatar selection must not persist a voice label');
});