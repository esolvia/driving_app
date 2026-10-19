/**
 * Regression tests for wake-word mic warnings. The counter is used directly by
 * useWakeWord, keeping these sequences independent of native audio modules.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWakeWarningCounter } from '../lib/wakeWarningCounter';

test('onDeafened fires again after a successful transcription resets recovery', () => {
  let deafened = 0;
  let heard = 0;
  let warningVisible = false;
  const counter = createWakeWarningCounter({
    onDeafened: () => {
      deafened++;
      warningVisible = true;
    },
    onHeard: () => {
      heard++;
      warningVisible = false;
    },
  });

  counter.recordAudibleClip();
  counter.recordTranscription('');
  counter.recordAudibleClip();
  counter.recordTranscription('');
  counter.recordAudibleClip();
  counter.recordTranscription('');
  assert.equal(deafened, 1, 'three empty clips should show one deaf warning');
  assert.equal(warningVisible, true);

  counter.recordAudibleClip();
  counter.recordTranscription('Hey Karen, take me home');
  assert.equal(heard, 1, 'a good transcription should clear the visible warning');
  assert.equal(warningVisible, false);

  for (let i = 0; i < 3; i++) {
    counter.recordAudibleClip();
    counter.recordTranscription('');
  }
  assert.equal(deafened, 2, 'a recovered mic must warn again after three new failures');
  assert.equal(warningVisible, true);
});

test('onSilent fires again after an audible clip resets recovery', () => {
  let silent = 0;
  const counter = createWakeWarningCounter({ onSilent: () => silent++ });

  counter.recordSilentClip();
  counter.recordSilentClip();
  counter.recordSilentClip();
  assert.equal(silent, 1, 'three silent clips should show one warning');

  counter.recordAudibleClip();
  counter.recordTranscription('Karen heard this clip');

  counter.recordSilentClip();
  counter.recordSilentClip();
  counter.recordSilentClip();
  assert.equal(silent, 2, 'an audible recovery must allow a later silent warning');
});