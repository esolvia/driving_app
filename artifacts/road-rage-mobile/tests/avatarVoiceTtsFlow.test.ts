/**
 * Source-level guards for the retired app-to-server voice field.
 *
 * These intentionally inspect the brittle map.tsx and step7.tsx call sites so
 * a future refactor cannot silently reintroduce the dead RageVoice wire value.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const _dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(_dir, '../app/map.tsx'), 'utf8');
const step7Src = readFileSync(join(_dir, '../app/(wizard)/step7.tsx'), 'utf8');
const rageApiSrc = readFileSync(join(_dir, '../lib/rageApi.ts'), 'utf8');
const ragingModalSrc = readFileSync(join(_dir, '../components/RagingModal.tsx'), 'utf8');

test('map.tsx does not read a legacy voice setting from RageContext', () => {
  const useRageEnd = mapSrc.indexOf('} = useRage()');
  assert.ok(useRageEnd !== -1);
  const useRageStart = mapSrc.lastIndexOf('const {', useRageEnd);
  const block = mapSrc.slice(useRageStart, useRageEnd);
  assert.ok(!/(^|\n)\s*voice\s*,/.test(block));
  assert.ok(block.includes('voiceOn'), 'the real audio on/off preference must remain');
});

test('every map.tsx streamSpeak payload sends text without voice', () => {
  const calls = [...mapSrc.matchAll(/streamSpeak\(\s*\{([^}]*)\}/g)];
  assert.ok(calls.length >= 2, `expected at least two streamSpeak calls, found ${calls.length}`);
  for (const match of calls) {
    assert.match(match[1]!, /\btext\b/);
    assert.ok(!/\bvoice\s*[:,}]/.test(match[1]!), `unexpected voice field in {${match[1]}}`);
  }
});

test('map.tsx no longer passes voice to the rant modal or TTS callback dependencies', () => {
  const modalStart = mapSrc.indexOf('<RagingModal');
  const modalEnd = mapSrc.indexOf('/>', modalStart);
  assert.ok(modalStart !== -1 && modalEnd !== -1);
  assert.ok(!/\bvoice=/.test(mapSrc.slice(modalStart, modalEnd)));
  assert.ok(!mapSrc.includes('[voiceOn, voice]'));
});

test('step7 previews names and stores the intro marker without a voice label', () => {
  assert.ok(!step7Src.includes('RageVoice'));
  assert.ok(!/\{\s*voice\s*,\s*setConsented\s*\}/.test(step7Src));
  assert.match(step7Src, /\.preview\(name\)/);
  assert.match(step7Src, /'rr_buddy_intro_pending',\s*'1'/);
  assert.ok(!step7Src.includes('JSON.stringify({ voice'));
});

test('mobile API and rant request bodies cannot accept or send a voice field', () => {
  assert.ok(!rageApiSrc.includes('RageVoice'));
  assert.ok(!/params:\s*\{\s*text:\s*string;\s*voice\?/.test(rageApiSrc));
  assert.ok(!/rageLevel:\s*RageLevel;\s*voice\?/.test(rageApiSrc));
  const bodyLine = ragingModalSrc.match(/body:\s*JSON\.stringify\((\{[^\n]+\})\)/)?.[1] ?? '';
  assert.ok(bodyLine, 'RagingModal request body must remain source-visible');
  assert.ok(!/\bvoice\b/.test(bodyLine), `rant request must not send voice: ${bodyLine}`);
});