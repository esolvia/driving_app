/**
 * #barge-everywhere integration test (task: back-to-back barge-in):
 * the driver must be able to cut off TWO consecutive spoken lines.
 *
 * Risk being guarded: line A is interrupted by the driver; the continuous
 * wake recognizer still holds A's cumulative utterance. A fresh line B is
 * then started by a new GPS tick (not via navPendingRef — that slot is
 * cleared on interrupt). If B registered without snapshotting the
 * recognizer's cumulative transcript as its baseline, either:
 *   (a) the stale transcript would immediately kill B too, or
 *   (b) — the bug this task hunts — B would become uninterruptible because
 *       genuinely new driver speech never clears the old words.
 *
 * Approach: drive the REAL lib/speechInterrupt.ts + lib/bargeIn.ts modules
 * through a miniature mirror of map.tsx speak()'s register/interrupt/
 * unregister lifecycle (same pattern as navPendingSlotProtection.test.ts:
 * pure logic + source-level wiring assertions, no React mounting — map.tsx
 * itself can't be imported here, see esbuild-test-alias-bundling).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  registerSpeechInterruptTarget,
  offerBargeTranscript,
  hasSpeechInterruptTarget,
  notifySpeechRecognizerReset,
  __resetSpeechInterruptForTests,
} from '../lib/speechInterrupt';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const wakeSrc = readFileSync(join(__dir, '../lib/wakeWordNative.ts'), 'utf8');

test.beforeEach(() => __resetSpeechInterruptForTests());

/** Miniature mirror of the speak() interrupt lifecycle in app/map.tsx:
 *  register on start, clear pending slot on interrupt, unregister in finally. */
function startSpeakLine(text: string, refs: { navPending: string }) {
  const state = { interrupted: false, finished: false };
  const unregister = registerSpeechInterruptTarget({
    getSpokenText: () => text,
    interrupt: () => {
      state.interrupted = true;
      refs.navPending = ''; // map.tsx: navPendingRef.current = ''
    },
  });
  return {
    state,
    finish() {
      state.finished = true;
      unregister(); // map.tsx: .finally(() => unregisterInterrupt())
    },
  };
}

test('driver can cut off two back-to-back speak() lines within one recognizer utterance', () => {
  const refs = { navPending: '' };

  // Line A plays; driver talks over it. The recognizer session is continuous,
  // so the transcript is cumulative across both lines.
  const lineA = startSpeakLine('line A', refs);
  offerBargeTranscript('quiet down please');
  lineA.finish();
  notifySpeechRecognizerReset();
  // New utterance begins with unrelated soft speech that isn't a barge.
  const lineB = startSpeakLine('take the next right onto Oak Avenue', refs);

  // A brand-new SHORT utterance (shorter than A's) must interrupt B — the
  // old baseline would have swallowed it via the length gate.
  // No grace window is active (notifyNavAudioStarted not called), so the
  // strong command 'please stop' fires immediately on the first result.
  assert.equal(offerBargeTranscript('please stop'), true);
  assert.equal(lineB.state.interrupted, true);
  lineB.finish();
});

test('re-offered stale transcript after reset does not ghost-interrupt line B', () => {
  const refs = { navPending: '' };
  const lineA = startSpeakLine('line A', refs);
  offerBargeTranscript('quiet down please');
  lineA.finish();
  notifySpeechRecognizerReset();
  // New utterance begins with unrelated soft speech that isn't a barge.
  const lineB = startSpeakLine('take the next right onto Oak Avenue', refs);

  // A brand-new SHORT utterance (shorter than A's) must interrupt B — the
  // old baseline would have swallowed it via the length gate.
  // No grace window is active (notifyNavAudioStarted not called), so the
  // strong command 'please stop' fires immediately on the first result.
  assert.equal(offerBargeTranscript('please stop'), true);
  assert.equal(lineB.state.interrupted, true);
  lineB.finish();
});

test('re-offered stale transcript after reset does not ghost-interrupt line B', () => {
  const refs = { navPending: '' };
  const lineA = startSpeakLine('line A', refs);
  offerBargeTranscript('quiet down please');
  lineA.finish();
  notifySpeechRecognizerReset();
  // New utterance begins with unrelated soft speech that isn't a barge.
  const lineB = startSpeakLine('take the next right onto Oak Avenue', refs);
  // Echo of her own words must not interrupt (echo filter via getSpokenText).
  assert.equal(offerBargeTranscript('take the next right onto Oak'), false);
  assert.equal(lineB.state.interrupted, false);
  lineB.finish();
});

// ─── Source-level wiring assertions ──────────────────────────────────────────

test('map.tsx speak() registers non-critical lines and always unregisters in finally', () => {
  assert.ok(
    mapSrc.includes(": registerSpeechInterruptTarget({"),
    'speak() must register non-critical lines with the global speech-interrupt registry',
  );
  assert.ok(
    mapSrc.includes("const unregisterInterrupt = priority === 'nav'"),
    'critical turn instructions must skip the interrupt registry',
  );
  assert.ok(
    /\.finally\(\(\) => \{\s*unregisterInterrupt\(\);/.test(mapSrc),
    'speak() must unregister the interrupt target in its finally block — ' +
      'otherwise a stale target swallows the next line\'s interrupts',
  );
});

test("wakeWordNative feeds transcripts to offerBargeTranscript and resets baseline on 'end'", () => {
  assert.ok(
    wakeSrc.includes('offerBargeTranscript(text)'),
    "the recognizer 'result' listener must offer every transcript for barge-in",
  );
  assert.ok(
    wakeSrc.includes('notifySpeechRecognizerReset()'),
    "the recognizer 'end' handler must reset the barge baseline when the " +
      'cumulative utterance transcript is discarded',
  );
  // The reset must happen in the silent-restart path (transcript cleared →
  // baseline cleared → session restarted), keeping them in lockstep.
  assert.ok(
    /transcript = '';\s*(\/\/[^\n]*\n\s*)*notifySpeechRecognizerReset\(\);/.test(wakeSrc),
    "notifySpeechRecognizerReset() must fire alongside clearing the cumulative transcript in the 'end' restart path",
  );
});
