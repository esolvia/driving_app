/**
 * #barge-everywhere: the global speech-interrupt registry lets the always-on
 * wake recognizer cut off ANY companion speech (quips, nav callouts, canned
 * lines) when the driver talks over her — not just streamed chat replies.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  registerSpeechInterruptTarget,
  notifyNavAudioStarted,
  offerBargeTranscript,
  hasSpeechInterruptTarget,
  notifySpeechRecognizerReset,
  __resetSpeechInterruptForTests,
  __setClockForSpeechInterruptTests,
} from '../lib/speechInterrupt';
import { shouldBargeIn, BARGE_GRACE_MS } from '../lib/bargeIn';

test.beforeEach(() => __resetSpeechInterruptForTests());

test('driver talking over a quip interrupts it once (after confirmation)', () => {
  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'You call that merging? My grandmother drives better.',
    interrupt: () => { stops++; },
  });
  // #false-barge: the first generic interim result only arms the confirmer…
  assert.equal(offerBargeTranscript('be quiet I am'), false);
  assert.equal(stops, 0);
  // …a second, growing result confirms the driver is really speaking.
  assert.equal(offerBargeTranscript('be quiet I am on the phone'), true);
  assert.equal(stops, 1);
  // fired at most once — a second transcript can't re-interrupt
  assert.equal(offerBargeTranscript('seriously stop talking'), false);
  assert.equal(stops, 1);
});

test('her own words leaking into the mic do NOT interrupt', () => {
  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'take the next left onto Main Street',
    interrupt: () => { stops++; },
  });
  assert.equal(offerBargeTranscript('take the next left onto Main'), false);
  assert.equal(stops, 0);
  assert.equal(hasSpeechInterruptTarget(), true);
});

test('no registered speech → transcripts are ignored', () => {
  assert.equal(offerBargeTranscript('stop right now please'), false);
});

test('unregister prevents a stale line from being interrupted', () => {
  let stops = 0;
  const unregister = registerSpeechInterruptTarget({
    getSpokenText: () => 'some line',
    interrupt: () => { stops++; },
  });
  unregister();
  assert.equal(hasSpeechInterruptTarget(), false);
  assert.equal(offerBargeTranscript('okay that is enough from you'), false);
  assert.equal(stops, 0);
});

test('utterance continuity: line A\'s interrupting sentence cannot also kill line B', () => {
  // Driver interrupts line A; the continuous recognizer keeps growing the
  // SAME cumulative transcript. When line B registers, only words spoken
  // after registration may interrupt it.
  let aStops = 0;
  let bStops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'line A text about the highway',
    interrupt: () => { aStops++; },
  });
  assert.equal(offerBargeTranscript('hang on I need'), false);
  assert.equal(offerBargeTranscript('hang on I need to think'), true);
  assert.equal(aStops, 1);

  // Line B starts while the recognizer still holds A's utterance.
  registerSpeechInterruptTarget({
    getSpokenText: () => 'line B text about the exit',
    interrupt: () => { bStops++; },
  });
  // Same cumulative transcript re-offered → nothing new → no interrupt.
  assert.equal(offerBargeTranscript('hang on I need to think'), false);
  assert.equal(bStops, 0);
  // Transcript grows with genuinely new driver speech. The baseline-stripping
  // layer exposes only the effective new words to the confirmer, so the
  // effective payload must also satisfy MIN_TEMPORAL_WORD_GROWTH (≥2 new words
  // per confirmation step).
  // Step 1: effective = 'please listen here' (3 tokens) → arms confirmer.
  assert.equal(offerBargeTranscript('hang on I need to think please listen here'), false);
  assert.equal(bStops, 0);
  // Step 2: effective = 'please listen here stop it' (5 tokens) → +2 → confirms.
  assert.equal(offerBargeTranscript('hang on I need to think please listen here stop it'), true);
  assert.equal(bStops, 1);
});

test('recognizer reset clears the baseline for the next utterance', () => {
  registerSpeechInterruptTarget({ getSpokenText: () => 'x', interrupt: () => {} });
  offerBargeTranscript('some earlier words here'); // not a barge vs 'x'? it is — consume it
  // Re-register fresh target with stale baseline, then simulate session end.
  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'line text',
    interrupt: () => { stops++; },
  });
  notifySpeechRecognizerReset();
  // Brand-new short utterance would have been blocked by the old baseline
  // (shorter than it) — after reset it must work. A bare strong command
  // ("quiet") is instant — no second result needed.
  // No grace window active (notifyNavAudioStarted never called) so "quiet" fires immediately.
  assert.equal(offerBargeTranscript('quiet'), true);
  assert.equal(stops, 1);
});

test('a strong command interrupts on the FIRST result — never delayed', () => {
  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'and then the toll booth guy said',
    interrupt: () => { stops++; },
  });
  // No grace window active (notifyNavAudioStarted not called) → instant.
  assert.equal(offerBargeTranscript('okay stop'), true);
  assert.equal(stops, 1);
});

test('a single spurious fragment never interrupts (#false-barge)', () => {
  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'you should take the bridge instead',
    interrupt: () => { stops++; },
  });
  // One-off road-noise fragment with no growing follow-up → she keeps talking.
  assert.equal(offerBargeTranscript('window down music loud'), false);
  assert.equal(stops, 0);
  assert.equal(hasSpeechInterruptTarget(), true);
});

test('a bare "stop" works even when she used the word herself', () => {
  // STRONG_INTERRUPT_WORDS bypass the echo filter — "...never STOP believing"
  // must not make the driver's own "stop" unusable.
  assert.equal(shouldBargeIn('stop', 'never stop believing in yourself'), true);
  // Conversational single words stay echo-guarded.
  assert.equal(shouldBargeIn('no', 'no way I am taking the toll road'), false);
});

// ── Grace window on nav callouts ─────────────────────────────────────────────
// speak() (nav callouts) goes through registerSpeechInterruptTarget + the
// first-chunk callback notifyNavAudioStarted(). The grace window is NOT active
// at registration time — a slow TTS fetch (500ms+) must not exhaust the 500ms
// window before the first syllable is audible. notifyNavAudioStarted() arms it
// at actual audio onset; BARGE_GRACE_MS then blocks notification chimes
// transcribed as "pause"/"stop" during the opening of "In 200 feet, turn left".

test('grace window: before audio starts, a strong command is accepted immediately (no chime risk yet)', () => {
  // Without notifyNavAudioStarted(), no grace window is active — the driver
  // can still cancel a line that hasn't started playing yet.
  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'In two hundred feet, turn left onto Main Street.',
    interrupt: () => { stops++; },
  });
  assert.equal(offerBargeTranscript('stop'), true, '"stop" before audio onset should be accepted immediately');
  assert.equal(stops, 1);
});

test('grace window: "pause" within BARGE_GRACE_MS of audio onset is blocked', () => {
  let ms = 1000;
  __setClockForSpeechInterruptTests(() => ms);

  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'In two hundred feet, turn left onto Main Street.',
    interrupt: () => { stops++; },
  });
  // Audio starts — arms the grace window (playbackStartedAt = 1000).
  notifyNavAudioStarted();

  // Chime arrives immediately at audio onset → within BARGE_GRACE_MS → blocked.
  assert.equal(offerBargeTranscript('pause'), false, '"pause" should be blocked inside grace window');
  assert.equal(stops, 0);
});

test('grace window: "pause" after BARGE_GRACE_MS expires IS accepted for a nav callout', () => {
  let ms = 1000;
  __setClockForSpeechInterruptTests(() => ms);

  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'In two hundred feet, turn left onto Main Street.',
    interrupt: () => { stops++; },
  });
  // Audio onset at ms=1000.
  notifyNavAudioStarted();

  // Advance past the grace window — command should now go through.
  ms = 1000 + BARGE_GRACE_MS + 1;
  assert.equal(offerBargeTranscript('pause'), true, '"pause" should be accepted after grace window');
  assert.equal(stops, 1);
});

test('grace window: late audio onset after TTS fetch delay is still fully protected', () => {
  // Scenario: TTS fetch takes 600ms (longer than BARGE_GRACE_MS). With the old
  // design (grace clock at registration), the window would already be expired
  // by the time audio started. With the new design (grace clock at audio onset),
  // a chime arriving right as audio begins is still blocked.
  let ms = 1000;
  __setClockForSpeechInterruptTests(() => ms);

  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'In two hundred feet, turn left.',
    interrupt: () => { stops++; },
  });

  // Simulate 600ms TTS fetch delay — would have exhausted old registration-based window.
  ms = 1000 + BARGE_GRACE_MS + 100; // 1600ms — past old window, but audio hasn't started

  // Audio onset at 1600ms — grace clock resets HERE.
  notifyNavAudioStarted(); // playbackStartedAt = 1600

  // Chime arrives immediately at audio onset → inside new grace window → blocked.
  assert.equal(offerBargeTranscript('pause'), false, '"pause" at audio onset should be blocked even after a slow fetch');
  assert.equal(stops, 0);

  // After the fresh window expires, the driver can use "pause" normally.
  ms = 1600 + BARGE_GRACE_MS + 1;
  assert.equal(offerBargeTranscript('pause'), true, '"pause" after the audio-onset grace window should be accepted');
  assert.equal(stops, 1);
});

test('grace window on nav callout: regular generic speech still requires temporal confirmation', () => {
  // The grace window only gates STRONG_INTERRUPT_WORDS — generic 3+ word
  // speech still needs two growing interim results regardless of timing.
  let ms = 1000;
  __setClockForSpeechInterruptTests(() => ms);

  let stops = 0;
  registerSpeechInterruptTarget({
    getSpokenText: () => 'In two hundred feet, turn left onto Main Street.',
    interrupt: () => { stops++; },
  });
  notifyNavAudioStarted(); // arm grace window (doesn't affect generic speech path)

  // First generic result arms the confirmer but does NOT interrupt.
  assert.equal(offerBargeTranscript('hang on can we'), false);
  assert.equal(stops, 0);
  // Second growing result confirms genuine driver speech.
  assert.equal(offerBargeTranscript('hang on can we go a different way'), true);
  assert.equal(stops, 1);
});
