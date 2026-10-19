/**
 * End-of-speech tracker — conversation turns must end SILENCE_AFTER_SPEECH_MS
 * after the driver stops talking, never cut them off mid-pause (resumed
 * speech inside the window resets the clock), and fall back to the old fixed
 * window when the platform gives no metering (#convo-latency, #reply-latency).
 * All assertions are relative to the exported constants so tuning the silence
 * window doesn't break them.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createEndOfSpeechTracker,
  SILENCE_AFTER_SPEECH_MS,
  NO_SPEECH_TIMEOUT_MS,
  FALLBACK_FIXED_MS,
  MAX_UTTERANCE_MS,
} from '../lib/endOfSpeech';

const QUIET = -60;
const LOUD = -20;

test('ends SILENCE_AFTER_SPEECH_MS after speech stops', () => {
  const t = createEndOfSpeechTracker();
  assert.equal(t.update(LOUD, 300), 'continue'); // talking
  assert.equal(t.update(LOUD, 1200), 'continue'); // still talking
  assert.equal(t.update(QUIET, 1400), 'continue'); // just went quiet
  assert.equal(t.update(QUIET, 1400 + SILENCE_AFTER_SPEECH_MS - 50), 'continue');
  assert.equal(t.update(QUIET, 1400 + SILENCE_AFTER_SPEECH_MS + 50), 'done');
});

test('a brief mid-sentence pause does NOT end the turn', () => {
  const t = createEndOfSpeechTracker();
  t.update(LOUD, 300);
  assert.equal(t.update(QUIET, 800), 'continue'); // short breath
  // A pause just UNDER the tuned silence limit stays open…
  assert.equal(t.update(QUIET, 800 + SILENCE_AFTER_SPEECH_MS - 100), 'continue');
  const resumeAt = 800 + SILENCE_AFTER_SPEECH_MS;
  assert.equal(t.update(LOUD, resumeAt), 'continue'); // resumes talking → reset
  assert.equal(t.update(QUIET, resumeAt + 200), 'continue');
  // silence clock restarted at resumeAt+200, so just under the limit later
  // the mic is still open…
  assert.equal(t.update(QUIET, resumeAt + 200 + SILENCE_AFTER_SPEECH_MS - 50), 'continue');
  // …and just past it the turn ends.
  assert.equal(t.update(QUIET, resumeAt + 200 + SILENCE_AFTER_SPEECH_MS + 100), 'done');
});

test('gives up when the driver never speaks', () => {
  const t = createEndOfSpeechTracker();
  assert.equal(t.update(QUIET, 1000), 'continue');
  assert.equal(t.update(QUIET, NO_SPEECH_TIMEOUT_MS - 100), 'continue');
  assert.equal(t.update(QUIET, NO_SPEECH_TIMEOUT_MS + 100), 'no_speech');
});

test('falls back to fixed window without metering', () => {
  const t = createEndOfSpeechTracker();
  assert.equal(t.update(NaN, 1000), 'continue');
  assert.equal(t.update(NaN, FALLBACK_FIXED_MS - 100), 'continue');
  assert.equal(t.update(NaN, FALLBACK_FIXED_MS + 100), 'done');
});

test('hard cap ends even continuous noise', () => {
  const t = createEndOfSpeechTracker();
  t.update(LOUD, 500);
  assert.equal(t.update(LOUD, MAX_UTTERANCE_MS - 100), 'continue');
  assert.equal(t.update(LOUD, MAX_UTTERANCE_MS + 100), 'done');
});

test('late metering recovers from fallback mode', () => {
  const t = createEndOfSpeechTracker();
  t.update(NaN, 200); // no metering yet
  t.update(LOUD, 500); // metering arrives — real detection from here
  assert.equal(t.update(QUIET, 700), 'continue');
  assert.equal(t.update(QUIET, 700 + SILENCE_AFTER_SPEECH_MS + 100), 'done');
});
