/**
 * Wake-word transcription health checks.
 *
 * An empty transcript can mean the transcription service is failing silently.
 * Warn the driver only after a sustained run, and restart the run as soon as
 * the service produces real text again.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceDeafenedThreshold,
  DEAF_THRESHOLD,
} from '../lib/deafenedThreshold';

test('the wake-word deafened alert fires on exactly the third empty transcript', () => {
  let consecutiveFailures = 0;
  const alerts: number[] = [];

  for (let clip = 1; clip <= DEAF_THRESHOLD; clip++) {
    const result = advanceDeafenedThreshold(consecutiveFailures, '');
    consecutiveFailures = result.consecutiveFailures;
    if (result.shouldAlert) alerts.push(clip);
  }

  assert.deepEqual(alerts, [3]);
  assert.equal(consecutiveFailures, 0, 'alerting starts a fresh failure streak');
});

test('the wake-word deafened alert does not fire after two empty transcripts', () => {
  let consecutiveFailures = 0;

  for (let clip = 0; clip < DEAF_THRESHOLD - 1; clip++) {
    const result = advanceDeafenedThreshold(consecutiveFailures, '');
    consecutiveFailures = result.consecutiveFailures;
    assert.equal(result.shouldAlert, false);
  }

  assert.equal(consecutiveFailures, 2);
});

test('a non-empty transcript resets the wake-word deafened failure counter', () => {
  let consecutiveFailures = 0;

  for (let clip = 0; clip < DEAF_THRESHOLD - 1; clip++) {
    consecutiveFailures = advanceDeafenedThreshold(consecutiveFailures, '').consecutiveFailures;
  }
  assert.equal(consecutiveFailures, 2);

  const heardSpeech = advanceDeafenedThreshold(consecutiveFailures, 'Hey Buddy');
  assert.deepEqual(heardSpeech, { consecutiveFailures: 0, shouldAlert: false });

  let alerts = 0;
  consecutiveFailures = heardSpeech.consecutiveFailures;
  for (let clip = 0; clip < DEAF_THRESHOLD - 1; clip++) {
    const result = advanceDeafenedThreshold(consecutiveFailures, '');
    consecutiveFailures = result.consecutiveFailures;
    if (result.shouldAlert) alerts++;
  }

  assert.equal(alerts, 0, 'the reset must require a full new three-clip streak');
  assert.equal(consecutiveFailures, 2);
});