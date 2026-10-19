/**
 * Regression guard: random-avatar selection must not revive the removed
 * setVoice override path.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const _dir = dirname(fileURLToPath(import.meta.url));
const contextSrc = readFileSync(join(_dir, '../contexts/RageContext.tsx'), 'utf8');

test('random avatar selection resolves only a concrete avatar id', () => {
  const start = contextSrc.indexOf('setAvatarCharacter = useCallback');
  assert.ok(start !== -1);
  const callback = contextSrc.slice(start, start + 800);
  assert.match(callback, /resolveAvatarId\(RANDOM_AVATAR\)/);
  assert.match(callback, /setResolvedAvatarId\(concreteId\)/);
  assert.ok(!/\bvoice\s*:/.test(callback));
});

test('RageContext has no manual setVoice API or persisted voice default', () => {
  assert.ok(!/\bsetVoice\s*:/.test(contextSrc));
  assert.ok(!contextSrc.includes('RAGE_VOICES'));

  const defaultsStart = contextSrc.indexOf('const DEFAULTS: RageSettings');
  const defaultsEnd = contextSrc.indexOf('};', defaultsStart);
  assert.ok(defaultsStart !== -1 && defaultsEnd !== -1);
  assert.ok(!/\bvoice\s*:/.test(contextSrc.slice(defaultsStart, defaultsEnd)));
});