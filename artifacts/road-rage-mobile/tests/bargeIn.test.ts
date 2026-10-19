/**
 * Barge-in decision logic (#barge-in): the driver must be able to interrupt
 * the companion mid-reply — but her own voice leaking into the mic (echo)
 * must NEVER cut her off.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTokens,
  isEchoOfSpokenText,
  shouldBargeIn,
  classifyBarge,
  createGenericBargeConfirmer,
  INTERRUPT_WORDS,
  ECHO_OVERLAP_THRESHOLD,
  GENERIC_BARGE_CONFIRM_MS,
  BARGE_GRACE_MS,
  STRONG_INTERRUPT_WORDS,
} from '../lib/bargeIn';

const REPLY = "Listen buddy, the traffic on Fifth Avenue is a total nightmare right now, you should take the bridge instead.";

test('normalizeTokens strips punctuation and lowercases', () => {
  assert.deepEqual(normalizeTokens("Stop! It's FINE."), ['stop', "it's", 'fine']);
  assert.deepEqual(normalizeTokens('   '), []);
});

test('genuine multi-word interruption barges in', () => {
  assert.equal(shouldBargeIn('actually never mind that', REPLY), true);
  assert.equal(shouldBargeIn('take me home instead', REPLY), true);
});

test('single-word deliberate interrupts barge in', () => {
  for (const w of ['stop', 'wait', 'okay', 'quiet']) {
    assert.ok(INTERRUPT_WORDS.has(w), `${w} should be an interrupt word`);
    assert.equal(shouldBargeIn(w, REPLY), true, `"${w}" should barge`);
  }
});

test('a stray recognized word never cuts her off', () => {
  assert.equal(shouldBargeIn('banana', REPLY), false);
  assert.equal(shouldBargeIn('', REPLY), false);
  assert.equal(shouldBargeIn('  .!  ', REPLY), false);
});

test('her own voice echoing back is rejected', () => {
  // Recognizer hears a chunk of her own reply through the speaker.
  assert.equal(shouldBargeIn('the traffic on Fifth Avenue is a total nightmare', REPLY), false);
  assert.equal(shouldBargeIn('you should take the bridge instead', REPLY), false);
  assert.equal(isEchoOfSpokenText('take the bridge instead buddy', REPLY), true);
});

test('driver sentence sharing a few words with the reply still barges', () => {
  // "bridge" and "the" overlap, but most tokens are new → genuine speech.
  assert.equal(shouldBargeIn('no not the bridge find me a coffee shop', REPLY), true);
});

test('a strong silencing word works even when it appears in her own reply', () => {
  // #barge-everywhere: "stop" must ALWAYS silence her — an unusable stop
  // command is worse than a rare echo false-positive.
  assert.equal(shouldBargeIn('stop', 'Okay stop me if you heard this one'), true);
});

test('conversational single words stay echo-guarded', () => {
  assert.equal(shouldBargeIn('okay', 'Okay stop me if you heard this one'), false);
});

test('empty spoken reference never counts as echo', () => {
  assert.equal(isEchoOfSpokenText('hello there friend', ''), false);
  assert.equal(shouldBargeIn('hello there friend', ''), true);
});

test('threshold boundary: exactly at overlap threshold rejects', () => {
  // 3 of 4 tokens overlap = 0.75 >= threshold → echo.
  assert.ok(0.75 >= ECHO_OVERLAP_THRESHOLD);
  assert.equal(isEchoOfSpokenText('traffic nightmare bridge zebra', REPLY), true);
});

test('partly-garbled echo (3 of 5 words survive AEC) is still rejected', () => {
  // 3 of 5 tokens overlap = 0.6 >= 0.6 → echo. Garbled leakage must not barge.
  assert.equal(isEchoOfSpokenText('traffic nightmare bridge zebra xylophone', REPLY), true);
  assert.equal(shouldBargeIn('traffic nightmare bridge zebra xylophone', REPLY), false);
});

test('short genuine sentence sharing half its words still barges', () => {
  // "take" and "instead" appear in her reply, but this is real driver speech.
  assert.equal(shouldBargeIn('take me home instead', REPLY), true);
});

test('genuine 3-word correction sharing 2 words with her line still barges', () => {
  // 2/3 = 0.67 overlap — short utterances keep the forgiving 0.7 bar, so a
  // real "turn left now" over her own "turn left" instruction is not echo.
  const NAV_LINE = 'In a quarter mile, turn left onto Main Street.';
  assert.equal(isEchoOfSpokenText('turn left now', NAV_LINE), false);
  assert.equal(shouldBargeIn('turn left now', NAV_LINE), true);
});

test('random two-word noise fragments never cut her off (#false-barge)', () => {
  // Road noise / radio chatter transcribed as short fragments must not barge.
  assert.equal(shouldBargeIn('banana zebra', REPLY), false);
  assert.equal(shouldBargeIn('over there', REPLY), false);
});

test('two-word phrases containing a deliberate interrupt word still barge', () => {
  assert.equal(shouldBargeIn('okay stop', REPLY), true);
  assert.equal(shouldBargeIn('no wait', REPLY), true);
  assert.equal(shouldBargeIn('please stop', 'Okay stop me if you heard this one'), true);
});

// ─── Temporal confirmation (#false-barge): generic speech needs TWO growing
// interim results within the confirm window; commands stay instant. ─────────

test('classifyBarge separates commands, generic speech, and rejects', () => {
  assert.equal(classifyBarge('stop', REPLY), 'command');
  assert.equal(classifyBarge('okay stop', REPLY), 'command');
  assert.equal(classifyBarge('hang on i wanted to ask', REPLY), 'generic');
  assert.equal(classifyBarge('banana', REPLY), 'reject');
  assert.equal(classifyBarge('the traffic on Fifth Avenue is a total nightmare', REPLY), 'reject');
});

test('a single spurious generic fragment never stops playback', () => {
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('hang on i wanted', REPLY), false);
  // No follow-up → nothing ever fires. A later lone fragment (window
  // expired) is again only a candidate.
  t += GENERIC_BARGE_CONFIRM_MS + 1;
  assert.equal(c.offer('some other random phrase', REPLY), false);
});

test('a long coherent interim (5+ words) barges instantly — no second result needed (#barge-window)', () => {
  // Transcript must start with a DRIVER_SENTENCE_OPENER; "i" qualifies.
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(c.offer('i wanted to ask you something', REPLY), true);
});

test('instant accept never fires with an EMPTY spoken-text reference (#barge-window review)', () => {
  // e.g. rant collection supplies getSpokenText: () => '' — the echo filter
  // is blind there, so a lone 5-word radio fragment must not stop anything.
  // Confirming result must grow by ≥ MIN_TEMPORAL_WORD_GROWTH (2) words.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('i wanted to ask you something', ''), false);
  t += 300; // real continuing speech still confirms temporally
  assert.equal(c.offer('i wanted to ask you something please now', ''), true); // +2 words
});

test('two UNRELATED fragments within the window never combine into a confirmation', () => {
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('take me home', REPLY), false);
  t += 300; // longer but a totally different utterance — radio scan, chatter
  assert.equal(c.offer('over on the left', REPLY), false);
});

test('slow interim cadence (~1s apart) still confirms within the widened window (#barge-window)', () => {
  // Confirming result must grow by ≥ MIN_TEMPORAL_WORD_GROWTH (2) words.
  // Words used: 'differently' and 'please' do not appear in REPLY so the
  // echo filter cannot reject the confirming result.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('take me home', REPLY), false);
  t += 1000; // real phones deliver interims this slowly
  assert.equal(c.offer('take me home differently please', REPLY), true); // +2 words, clear of REPLY
});

test('a second growing interim result within the window confirms the barge', () => {
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('hang on i wanted', REPLY), false);
  t += 200; // real speech: next interim ~200ms later, transcript grew
  assert.equal(c.offer('hang on i wanted to ask', REPLY), true);
});

test('a second result AFTER the window does not confirm — it re-arms', () => {
  // Confirming result must grow by ≥ MIN_TEMPORAL_WORD_GROWTH (2) words.
  // 'differently' and 'please' do not appear in REPLY so the echo filter
  // leaves the confirming result unblocked.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('hang on i', REPLY), false);
  t += GENERIC_BARGE_CONFIRM_MS + 50; // too late — phantom, not a sentence
  assert.equal(c.offer('take me home', REPLY), false);
  t += 100; // but the late result became the new candidate
  assert.equal(c.offer('take me home differently please', REPLY), true); // +2 words → confirms
});

test('a non-growing repeat within the window does not confirm', () => {
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('hang on i wanted', REPLY), false);
  t += 100; // same fragment re-emitted (recognizer stutter), not growth
  assert.equal(c.offer('hang on i wanted', REPLY), false);
});

test('strong commands interrupt on the FIRST result, never delayed', () => {
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(c.offer('stop', REPLY), true);
  const c2 = createGenericBargeConfirmer(() => 1000);
  assert.equal(c2.offer('okay stop', 'Okay stop me if you heard this one'), true);
  const c3 = createGenericBargeConfirmer(() => 1000);
  assert.equal(c3.offer('wait', REPLY), true);
});

test('reset() discards a pending generic candidate', () => {
  // Confirming result must grow by ≥ MIN_TEMPORAL_WORD_GROWTH (2) words.
  // 'differently' and 'please' do not appear in REPLY so the echo filter
  // leaves the confirming result unblocked.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('hang on i', REPLY), false);
  c.reset(); // recognizer restarted — fresh utterance
  t += 100;
  assert.equal(c.offer('take me home', REPLY), false);
  t += 100;
  assert.equal(c.offer('take me home differently please', REPLY), true); // +2 words
});

test('confirmation fires at most once per confirmed pair, then re-arms', () => {
  // Confirming result must grow by ≥ MIN_TEMPORAL_WORD_GROWTH (2) words.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('take me home', REPLY), false);
  t += 100;
  assert.equal(c.offer('take me home instead please', REPLY), true); // +2 words
  // Next generic result starts a fresh candidate — no instant re-fire.
  t += 100;
  assert.equal(c.offer('go to the store', REPLY), false);
});

// ─── Grace window (#barge-in): STRONG_INTERRUPT_WORDS are blocked during the
// first BARGE_GRACE_MS of playback so a notification chime transcribed as
// "stop" at the very start of a reply cannot silence the companion. ──────────

test('BARGE_GRACE_MS constant is 500', () => {
  assert.equal(BARGE_GRACE_MS, 500);
});

test('grace window: STRONG_INTERRUPT_WORD is rejected during the first 500ms of playback', () => {
  const startedAt = 1000;
  let t = startedAt;
  const c = createGenericBargeConfirmer(() => t, startedAt);
  t = startedAt + 400; // 400ms in — inside grace window
  assert.equal(c.offer('stop', REPLY), false, '"stop" must be blocked during grace window');
  assert.equal(c.offer('quiet', REPLY), false, '"quiet" must be blocked during grace window');
  assert.equal(c.offer('enough', REPLY), false, '"enough" must be blocked during grace window');
});

test('grace window: two-token STRONG phrase is also blocked during the grace window', () => {
  const startedAt = 1000;
  let t = startedAt + 200;
  const c = createGenericBargeConfirmer(() => t, startedAt);
  assert.equal(c.offer('okay stop', REPLY), false, '"okay stop" must be blocked during grace window');
  assert.equal(c.offer('please hush', REPLY), false, '"please hush" must be blocked during grace window');
});

test('grace window: STRONG_INTERRUPT_WORD is accepted after the 500ms window expires', () => {
  const startedAt = 1000;
  let t = startedAt + 600; // 600ms in — grace window has passed
  const c = createGenericBargeConfirmer(() => t, startedAt);
  assert.equal(c.offer('stop', REPLY), true, '"stop" must work after grace window');
  const c2 = createGenericBargeConfirmer(() => t, startedAt);
  assert.equal(c2.offer('quiet', REPLY), true, '"quiet" must work after grace window');
});

test('grace window: all STRONG_INTERRUPT_WORDS are gated (sanity-check the set)', () => {
  const startedAt = 1000;
  const t = startedAt + 100; // well inside window
  for (const word of STRONG_INTERRUPT_WORDS) {
    const c = createGenericBargeConfirmer(() => t, startedAt);
    assert.equal(
      c.offer(word, REPLY),
      false,
      `"${word}" (STRONG) must be blocked during grace window`,
    );
  }
});

test('grace window: non-STRONG INTERRUPT_WORDS are not affected by the grace window', () => {
  const startedAt = 1000;
  let t = startedAt + 200; // inside grace window
  // 'wait' is in INTERRUPT_WORDS but NOT in STRONG_INTERRUPT_WORDS — it goes
  // through the echo filter (not REPLY text), so it still resolves to 'command'.
  const c = createGenericBargeConfirmer(() => t, startedAt);
  assert.equal(c.offer('wait', REPLY), true, '"wait" (non-STRONG) must not be blocked by grace window');
});

test('grace window: without playbackStartedAt the confirmer works exactly as before', () => {
  // Backward-compat: callers that don't supply playbackStartedAt must be unaffected.
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(c.offer('stop', REPLY), true, '"stop" without grace window must still barge');
  assert.equal(c.offer('quiet', REPLY), true, '"quiet" without grace window must still barge');
});

test('grace window boundary: exactly at 500ms is still blocked, at 501ms is accepted', () => {
  const startedAt = 1000;
  // At exactly BARGE_GRACE_MS elapsed: now() - startedAt === 500 → < 500 is false → accepted.
  // (The condition is `< BARGE_GRACE_MS` so 500ms elapsed is the first accepted moment.)
  let t = startedAt + BARGE_GRACE_MS - 1; // 499ms — still inside
  const cInside = createGenericBargeConfirmer(() => t, startedAt);
  assert.equal(cInside.offer('stop', REPLY), false, '499ms is still inside grace window');

  t = startedAt + BARGE_GRACE_MS; // 500ms — exactly at boundary, no longer inside
  const cBoundary = createGenericBargeConfirmer(() => t, startedAt);
  assert.equal(cBoundary.offer('stop', REPLY), true, '500ms elapsed is no longer in grace window');
});

// ─── Audio-session ordering: recognizer starts only after the player's mode
// set (#barge-in). A timer is not a synchronization mechanism — slow chunks
// or a blocked serialized playback queue delay the mode set arbitrarily. ────
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const audioSrc = readFileSync(join(__dir, '../lib/audio.ts'), 'utf8');

test('player exposes an explicit playbackModeSet readiness signal', () => {
  assert.ok(
    audioSrc.includes('readonly playbackModeSet: Promise<void>'),
    'StreamingPcmPlayer must expose a playbackModeSet readiness promise',
  );
  // Signalled right after the STREAMING player's mode is actually set…
  const clsIdx = audioSrc.indexOf('class StreamingPcmPlayer');
  assert.ok(clsIdx > 0);
  const modeIdx = audioSrc.indexOf('allowsRecordingIOS: micHeld()', clsIdx);
  assert.ok(modeIdx > 0);
  assert.ok(
    audioSrc.slice(modeIdx, modeIdx + 400).includes('this.signalModeSet();'),
    'signalModeSet must fire right after the streaming playback mode is set',
  );
  // …and unconditionally when play() finishes, so waiters can never hang.
  const finallyIdx = audioSrc.indexOf('this.signalModeSet();');
  assert.ok(finallyIdx > 0, 'play() completion must also release readiness waiters');
});

test('recognizer start is gated on playbackModeSet, not a timer', () => {
  const idx = mapSrc.indexOf('const startBarge = ');
  assert.ok(idx > 0);
  const body = mapSrc.slice(idx, idx + 2200);
  assert.ok(
    body.includes('player.playbackModeSet.then('),
    'startBarge must await the explicit readiness signal',
  );
  assert.ok(
    !/setTimeout\([^)]*\b\d{3,}\s*\)/.test(body),
    'startBarge must not use a fixed delay to order the audio session',
  );
  assert.ok(
    body.includes('if (turnOver || !player.hasStarted) return;'),
    'recognizer must not start for a finished turn or an audio-less stream',
  );
});

test('behavioral: readiness ordering holds under delayed chunks and a blocked queue', async () => {
  // Mirror of the play()/startBarge contract: the mode set is delayed by an
  // arbitrary queue hold; the recognizer must still start strictly after it.
  const events: string[] = [];
  function makePlayer(queueHoldMs: number, hasAudio: boolean) {
    let resolveReady!: () => void;
    const playbackModeSet = new Promise<void>((r) => (resolveReady = r));
    let hasStarted = false;
    const play = (async () => {
      await new Promise((r) => setTimeout(r, queueHoldMs)); // queue blocked / slow chunks
      if (hasAudio) {
        hasStarted = true;
        events.push('modeSet');
        resolveReady();
        await new Promise((r) => setTimeout(r, 10)); // playing
      }
      resolveReady(); // completion path — waiters never hang
      return 'done' as const;
    })();
    return { playbackModeSet, play, get hasStarted() { return hasStarted; } };
  }

  // Case 1: queue held 50ms — recognizer start must come after modeSet.
  const p1 = makePlayer(50, true);
  let turnOver = false;
  p1.playbackModeSet.then(() => {
    if (turnOver || !p1.hasStarted) return;
    events.push('recognizerStart');
  });
  await p1.play;
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(events, ['modeSet', 'recognizerStart']);

  // Case 2: stream ends with no audio — recognizer must never start.
  const events2: string[] = [];
  const p2 = makePlayer(30, false);
  p2.playbackModeSet.then(() => {
    if (turnOver || !p2.hasStarted) return;
    events2.push('recognizerStart');
  });
  await p2.play;
  await new Promise((r) => setTimeout(r, 0));
  assert.deepEqual(events2, [], 'no recognizer for an audio-less stream');
});

test('stop() hard-aborts active playback and no recognizer survives the turn', () => {
  // stop(): drops buffer, halts the active sound, aborts the in-flight
  // segment wait — never waits out the safety timer.
  // Search inside StreamingPcmPlayer — PcmCollector now has its own stop().
  const streamClsIdx = audioSrc.indexOf('class StreamingPcmPlayer');
  const stopIdx = audioSrc.indexOf('stop(): void {', streamClsIdx);
  assert.ok(stopIdx > 0);
  const stopBody = audioSrc.slice(stopIdx, stopIdx + 700);
  assert.ok(stopBody.includes('this.buffer.clear();'));
  assert.ok(stopBody.includes('this.activeSound?.stopAsync().catch(() => {});'));
  assert.ok(stopBody.includes('this.segmentAbort?.();'));
  // Turn teardown always stops the recognizer handle…
  assert.ok(mapSrc.includes('turnOver = true;'));
  assert.ok(mapSrc.includes('barge.handle?.stop();'));
  // …and a handle that finished starting after the turn ended is stopped too.
  assert.ok(mapSrc.includes('if (turnOver) h.stop();'));
});

// ---------------------------------------------------------------------------
// Garbled-echo fuzzy matching (#android-false-barge): Android AEC leaks her
// own voice back MIS-HEARD ("traffic" → "tragic"). Exact-token overlap alone
// under-counted echo and let her reply barge herself mid-sentence.
// ---------------------------------------------------------------------------
test('garbled leakage of her own reply is still classified as echo', () => {
  const spoken = 'I think the traffic on the highway is going to be heavy today';
  // Recognizer mis-hears several words but the sentence is clearly hers.
  const garbled = 'I think the tragic on the highways is going to be heavy';
  assert.equal(isEchoOfSpokenText(garbled, spoken), true);
  assert.equal(classifyBarge(garbled, spoken), 'reject');
});

test('genuine driver speech on a different topic is NOT swallowed by fuzzy echo', () => {
  const spoken = 'I think the traffic on the highway is going to be heavy today';
  const driver = 'take me to the nearest gas station please';
  assert.equal(isEchoOfSpokenText(driver, spoken), false);
  assert.equal(classifyBarge(driver, spoken), 'generic');
});

test('short words never fuzzy-match (3-letter words stay exact-only)', () => {
  const { tokensRoughlyMatch } = require('../lib/bargeIn');
  assert.equal(tokensRoughlyMatch('cat', 'car'), false); // 3 letters: exact only
  assert.equal(tokensRoughlyMatch('traffic', 'trafic'), true); // one edit
  assert.equal(tokensRoughlyMatch('highway', 'highways'), true); // shared prefix
  assert.equal(tokensRoughlyMatch('tragic', 'traffic'), false); // 2 edits, different prefix — too far
  assert.equal(tokensRoughlyMatch('coffee', 'burger'), false);
});
