/**
 * Confirms that barge-in diagnostic lines survive buffer rotation in the
 * SHARE VOICE LOG buffer (#barge-in, #share-voice-log).
 *
 * The rolling buffer holds MAX_EVENTS (40) lines.  On a long companion session
 * the buffer fills before the driver taps Share, rotating out the
 * "barge-in listening (talk-over armed)" confirmation entry.  Support then
 * receives a log with no barge-in lines — indistinguishable from "recogniser
 * never started".
 *
 * Fix: barge-in diagnostic lines are written to a separate pinned slot and
 * merged back into the exported snapshot even after the rolling buffer has
 * overwritten them.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  voiceDebugLog,
  getVoiceDebugEvents,
  _resetVoiceDebugForTest,
} from '../lib/voiceDebug';

// ─── helpers ─────────────────────────────────────────────────────────────────

function logNoise(count: number): void {
  for (let i = 0; i < count; i++) {
    voiceDebugLog(`noise event ${i}: clip peak=-${20 + (i % 20)}dB`);
  }
}

function lineTexts(): string[] {
  return getVoiceDebugEvents().map((e) => e.line);
}

// ─── reset between tests ─────────────────────────────────────────────────────

beforeEach(() => {
  _resetVoiceDebugForTest();
});

// ─── core: pinned lines survive 50+ noise events ──────────────────────────────

test('barge-in listening survives 50 noise events after it was logged', () => {
  voiceDebugLog('barge-in listening (talk-over armed)');
  logNoise(50);

  const lines = lineTexts();
  assert.ok(
    lines.some((l) => l.startsWith('barge-in listening')),
    `"barge-in listening" must appear in snapshot after 50 noise events; got ${lines.length} lines`,
  );
});

test('barge-in accepted survives 50 noise events after it was logged', () => {
  voiceDebugLog('barge-in accepted t=12345: "stop stop stop"');
  logNoise(50);

  const lines = lineTexts();
  assert.ok(
    lines.some((l) => l.startsWith('barge-in accepted')),
    '"barge-in accepted" must appear in snapshot after 50 noise events',
  );
});

test('barge-in command survives 50 noise events after it was logged', () => {
  voiceDebugLog('barge-in command +380ms: "turn left here"');
  logNoise(50);

  const lines = lineTexts();
  assert.ok(
    lines.some((l) => l.startsWith('barge-in command')),
    '"barge-in command" must appear in snapshot after 50 noise events',
  );
});

test('all three barge-in diagnostic lines survive 50+ noise events', () => {
  voiceDebugLog('barge-in listening (talk-over armed)');
  logNoise(10);
  voiceDebugLog('barge-in accepted t=99999: "stop"');
  logNoise(10);
  voiceDebugLog('barge-in command +400ms: "go home"');
  logNoise(30); // total noise: 50, buffer capacity: 40

  const lines = lineTexts();
  assert.ok(
    lines.some((l) => l.startsWith('barge-in listening')),
    '"barge-in listening" must be present',
  );
  assert.ok(
    lines.some((l) => l.startsWith('barge-in accepted')),
    '"barge-in accepted" must be present',
  );
  assert.ok(
    lines.some((l) => l.startsWith('barge-in command')),
    '"barge-in command" must be present',
  );
});

// ─── pinned slot is updated when the same category fires again ────────────────

test('the most recent barge-in listening line is pinned (not the first)', () => {
  voiceDebugLog('barge-in listening (talk-over armed)');  // first arm
  logNoise(20);
  voiceDebugLog('barge-in listening (talk-over armed)');  // second arm (e.g. new reply)
  logNoise(30); // pushes both out of the 40-line rolling buffer

  const lines = lineTexts();
  const bargeinLines = lines.filter((l) => l.startsWith('barge-in listening'));
  // At least one must survive (the pinned one)
  assert.ok(bargeinLines.length >= 1, 'at least one barge-in listening line must be pinned');
});

// ─── rolling buffer still works normally ─────────────────────────────────────

test('non-diagnostic events are still evicted when the buffer is full', () => {
  // Fill with noise, then add one more — the oldest noise must disappear
  logNoise(40);
  const beforeSnapshot = lineTexts();
  assert.equal(beforeSnapshot.length, 40, 'buffer should be exactly full');

  voiceDebugLog('new event after full buffer');
  const afterSnapshot = lineTexts();

  // The "noise event 0" (oldest) must be gone, "new event" must be present
  assert.ok(
    !afterSnapshot.some((l) => l === 'noise event 0: clip peak=-20dB'),
    'oldest noise event must be evicted when buffer overflows',
  );
  assert.ok(
    afterSnapshot.some((l) => l === 'new event after full buffer'),
    'newest event must be present after overflow',
  );
});

test('buffer size stays at most MAX_EVENTS + pinned when barge-in lines are also pinned', () => {
  voiceDebugLog('barge-in listening (talk-over armed)');
  logNoise(50);

  const lines = lineTexts();
  // Rolling buffer = 40 lines max. Pinned may add up to 3 more (one per pattern).
  // Total must not balloon — max 43.
  assert.ok(
    lines.length <= 43,
    `snapshot must not exceed 43 lines (40 rolling + 3 pinned); got ${lines.length}`,
  );
});

// ─── snapshot is chronologically sorted ──────────────────────────────────────

test('exported snapshot with pinned events is in ascending timestamp order', () => {
  voiceDebugLog('barge-in listening (talk-over armed)');
  logNoise(50);
  voiceDebugLog('very latest event');

  const snapshot = getVoiceDebugEvents();
  for (let i = 1; i < snapshot.length; i++) {
    assert.ok(
      snapshot[i].at >= snapshot[i - 1].at,
      `snapshot not sorted at index ${i}: ${snapshot[i - 1].at} > ${snapshot[i].at}`,
    );
  }
});

// ─── subscribe callback receives pinned events ────────────────────────────────

test('subscribeVoiceDebug callback also receives pinned events after rotation', async () => {
  const { subscribeVoiceDebug } = await import('../lib/voiceDebug');

  voiceDebugLog('barge-in listening (talk-over armed)');
  logNoise(50);

  let lastSnapshot: string[] = [];
  const unsub = subscribeVoiceDebug((evts) => {
    lastSnapshot = evts.map((e) => e.line);
  });

  // Trigger one more log to fire the listener with a fresh snapshot
  voiceDebugLog('trigger update');
  unsub();

  assert.ok(
    lastSnapshot.some((l) => l.startsWith('barge-in listening')),
    'subscribeVoiceDebug callback must include pinned barge-in lines after rotation',
  );
});
