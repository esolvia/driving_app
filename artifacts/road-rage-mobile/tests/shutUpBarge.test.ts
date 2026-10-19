/**
 * "Shut up" barge-in phrase (#barge-in field report: driver couldn't talk
 * over her). The phrase must silence her instantly, while an echoed bare
 * 'shut' from her OWN speech must never self-trigger.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyBarge,
  createGenericBargeConfirmer,
  hasShutUpPhrase,
  normalizeTokens,
  STRONG_INTERRUPT_WORDS,
  BARGE_GRACE_MS,
} from '../lib/bargeIn';

test('bare "shut" is NOT a strong interrupt word (echo safety)', () => {
  assert.equal(STRONG_INTERRUPT_WORDS.has('shut'), false);
});

test('hasShutUpPhrase matches adjacent pair and fused form only', () => {
  assert.equal(hasShutUpPhrase(normalizeTokens('shut up')), true);
  assert.equal(hasShutUpPhrase(normalizeTokens('oh shut up')), true);
  assert.equal(hasShutUpPhrase(normalizeTokens('shutup')), true);
  assert.equal(hasShutUpPhrase(normalizeTokens('shut the door up front')), false);
  assert.equal(hasShutUpPhrase(normalizeTokens('shut')), false);
});

test('"shut up" classifies as command even when she said those words', () => {
  assert.equal(classifyBarge('shut up', 'oh just shut up yourself'), 'command');
  assert.equal(classifyBarge('shutup', ''), 'command');
  assert.equal(classifyBarge('oh shut up', 'some spoken line'), 'command');
});

test('echoed bare "shut" fragments never classify as command', () => {
  // Her own line "shut down the highway" leaking back as short fragments.
  assert.equal(classifyBarge('shut', 'shut down the highway exit ahead'), 'reject');
  assert.equal(classifyBarge('shut down', 'shut down the highway exit ahead'), 'reject');
});

test('"shut up" buried in a long sentence does not bypass the echo filter', () => {
  const spoken = 'and then he said shut up and drive which is a great song honestly';
  // 6-token echo of her own words — must go through normal echo rejection.
  assert.equal(
    classifyBarge('he said shut up and drive', spoken),
    'reject',
  );
});

test('grace window blocks "shut up" right at playback start, allows it after', () => {
  let t = 1000;
  const confirmer = createGenericBargeConfirmer(() => t, 1000);
  assert.equal(confirmer.offer('shut up', 'her line'), false); // inside grace
  t = 1000 + BARGE_GRACE_MS + 1;
  assert.equal(confirmer.offer('shut up', 'her line'), true); // after grace
});

test('"silence" works as a strong one-word command after grace', () => {
  let t = 5000;
  const confirmer = createGenericBargeConfirmer(() => t, 0);
  assert.equal(confirmer.offer('silence', 'whatever she is saying'), true);
});
