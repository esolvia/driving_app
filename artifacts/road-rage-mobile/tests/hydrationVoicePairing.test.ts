/**
 * Settings migration coverage for deleting the legacy RageVoice field.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const _dir = dirname(fileURLToPath(import.meta.url));
const rageContextSrc = readFileSync(join(_dir, '../contexts/RageContext.tsx'), 'utf8');

interface Settings {
  consented: boolean;
  rageLevel: number;
  voiceOn: boolean;
  wakeOn: boolean;
  avatarCharacter: string;
}

const DEFAULTS: Settings = {
  consented: false,
  rageLevel: 2,
  voiceOn: true,
  wakeOn: true,
  avatarCharacter: 'default-avatar',
};

function hydrate(raw: string): Settings {
  const parsed = JSON.parse(raw) as Partial<Settings> & { voice?: unknown };
  delete parsed.voice;
  return { ...DEFAULTS, ...parsed };
}

for (const legacyVoice of ['coral', 'shimmer', 'sage', 'alloy', 'onyx']) {
  test(`hydration drops legacy voice "${legacyVoice}" while preserving current settings`, () => {
    const hydrated = hydrate(JSON.stringify({
      consented: true,
      rageLevel: 3,
      voice: legacyVoice,
      voiceOn: false,
      avatarCharacter: 'chosen-avatar',
    }));
    assert.deepEqual(hydrated, {
      consented: true,
      rageLevel: 3,
      voiceOn: false,
      wakeOn: true,
      avatarCharacter: 'chosen-avatar',
    });
    assert.equal('voice' in hydrated, false);
  });
}

test('RageContext removes and rewrites a stored legacy voice field during hydration', () => {
  assert.match(rageContextSrc, /hasOwnProperty\.call\(parsed,\s*'voice'\)/);
  assert.match(rageContextSrc, /delete parsed\.voice/);
  assert.match(
    rageContextSrc,
    /if \(hadLegacyVoice\)[\s\S]{0,180}AsyncStorage\.setItem\(STORAGE_KEY,\s*JSON\.stringify\(merged\)\)/,
  );
});

test('RageContext defaults and public settings type have no voice field', () => {
  const defaultsStart = rageContextSrc.indexOf('const DEFAULTS: RageSettings');
  const defaultsEnd = rageContextSrc.indexOf('};', defaultsStart);
  assert.ok(defaultsStart !== -1 && defaultsEnd !== -1);
  assert.ok(!/\bvoice\s*:/.test(rageContextSrc.slice(defaultsStart, defaultsEnd)));

  const settingsStart = rageContextSrc.indexOf('interface RageSettings');
  const settingsEnd = rageContextSrc.indexOf('}', settingsStart);
  assert.ok(!/\bvoice\s*:/.test(rageContextSrc.slice(settingsStart, settingsEnd)));
});