/**
 * Task #1178 — instant-reaction buttons (#instant-rage) vs. tap-to-hush.
 *
 * openTopicConvo() speaks a canned opener then opens the mic (convoLoop).
 * These guards pin the wiring so:
 *  - a bubble tap (endConvoNow) during the opener closes the session, resets
 *    the busy flag, and never opens the mic;
 *  - double-tapping a reaction button, or tapping one while a wake-word /
 *    manual turn is active, never starts a second session;
 *  - the convoCancelRef reset at session start cannot clobber an in-flight
 *    hush (the busy guard must come BEFORE the reset).
 *
 * The state machine now lives in lib/voiceSession.ts and is tested
 * behaviourally in tests/voiceSession.test.ts. This file guards that
 * map.tsx wires the entry points to the session correctly.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'map.tsx'), 'utf8');

function fnBody(marker: string, span = 2200): string {
  const idx = src.indexOf(marker);
  assert.ok(idx > 0, `${marker} must exist in map.tsx`);
  return src.slice(idx, idx + span);
}

// ─── Session start: contention guards ────────────────────────────────────────

test('openTopicConvo refuses to start while another voice turn or nav speech owns the channel', () => {
  const body = fnBody('const openTopicConvo = useCallback');
  assert.ok(
    body.includes('if (voiceSessionRef.current.busy || navSpeakBusyRef.current) return;'),
    'openTopicConvo must early-return when a voice turn or nav speech is active — a second tap or an active wake-word turn must never start a second session',
  );
});

test('openTopicConvo claims the channel via claim() before any await — double taps cannot race in', () => {
  const body = fnBody('const openTopicConvo = useCallback');
  const claim = body.indexOf('voiceSessionRef.current.claim()');
  const firstAwait = body.indexOf('await ');
  assert.ok(claim > 0, 'openTopicConvo must call voiceSessionRef.current.claim()');
  assert.ok(
    firstAwait === -1 || claim < firstAwait,
    'claim() must be called synchronously, before the first await',
  );
});

test('resetCancel happens only AFTER the busy guard — cannot clobber an in-flight hush', () => {
  const body = fnBody('const openTopicConvo = useCallback');
  const guard = body.indexOf('if (voiceSessionRef.current.busy || navSpeakBusyRef.current) return;');
  const reset = body.indexOf('voiceSessionRef.current.resetCancel()');
  assert.ok(guard !== -1 && reset !== -1, 'both the contention guard and resetCancel must exist');
  assert.ok(
    reset > guard,
    'resetCancel() must come after the early-return guard: a hushed session still holds the busy flag, so a new session (which would clear the cancel flag) cannot start until it fully unwinds',
  );
});

// ─── Mid-opener cancellation: no mic after a hush ────────────────────────────

test('a bubble tap during the canned opener prevents the mic from opening', () => {
  const body = fnBody('const openTopicConvo = useCallback');
  const speak = body.indexOf('await speakAndWait(line');
  const cancelCheck = body.indexOf('if (convoCancelRef.current) return;');
  const loop = body.indexOf('await convoLoop(');
  assert.ok(speak > 0, 'opener must be spoken via speakAndWait');
  assert.ok(loop > 0, 'session must enter convoLoop after the opener');
  assert.ok(
    cancelCheck > speak && cancelCheck < loop,
    'convoCancelRef must be checked between the opener and convoLoop — a tap-to-hush mid-quip must close the session without opening the mic',
  );
});

test('openTopicConvo always releases the channel and returns the bubble to idle', () => {
  const body = fnBody('const openTopicConvo = useCallback');
  const fin = body.indexOf('} finally {');
  assert.ok(fin > 0, 'openTopicConvo must have a finally block');
  const finBody = body.slice(fin, fin + 400);
  assert.ok(
    finBody.includes('voiceSessionRef.current.release()'),
    'finally must call voiceSessionRef.current.release() — a stuck busy flag silences all voice features until restart',
  );
  assert.ok(
    finBody.includes("setVoiceTurn('idle')"),
    'finally must return the voice-turn UI state to idle',
  );
});

test('a failed opener (speech error) still closes the session cleanly', () => {
  const body = fnBody('const openTopicConvo = useCallback');
  const katch = body.indexOf('} catch {');
  const fin = body.indexOf('} finally {');
  assert.ok(
    katch > 0 && fin > katch,
    'openTopicConvo must swallow speech failures in a catch so the finally cleanup always runs',
  );
});

// ─── endConvoNow: the hush actually stops everything ─────────────────────────

test('endConvoNow cancels the session, stops playback, and kills any open mic', () => {
  const body = fnBody('const endConvoNow = useCallback', 1000);
  assert.ok(
    body.includes('voiceSessionRef.current.cancel()'),
    'must cancel via voiceSessionRef.current.cancel()',
  );
  assert.ok(
    body.includes('activeTurnPlayerRef.current?.stop()'),
    'must hard-stop the reply player mid-sentence',
  );
  assert.ok(body.includes('Speech.stop()'), 'must stop device TTS');
  assert.ok(
    body.includes('listenRecRef.current') && body.includes('stopAndUnloadAsync'),
    'must stop and unload any in-flight recording so the mic is never left open',
  );
});

test('bubble tap during ANY active session (reaction, wake-word, or manual) routes to endConvoNow — never a second session', () => {
  const body = fnBody('const onTalkPress = useCallback', 700);
  const busyIdx = body.indexOf('if (voiceTurnBusyRef.current) {');
  assert.ok(busyIdx >= 0, 'onTalkPress must guard on the busy flag first');
  assert.ok(
    body.slice(busyIdx, busyIdx + 200).includes('endConvoNow();'),
    'onTalkPress must end the active session when busy',
  );
  // The big circle is a universal hush (#stop-everything): even outside a
  // voice turn, a tap while ANY speech channel is live silences it and must
  // NOT start a new session.
  assert.ok(
    body.includes('if (stopAllSpeechNow()) return;'),
    'onTalkPress must hush non-turn speech (nav lines/quips) instead of starting a turn over it',
  );
  const startIdx = body.indexOf('startManualTurnRef.current?.()');
  assert.ok(
    startIdx > body.indexOf('if (stopAllSpeechNow()) return;'),
    'onTalkPress may only start a manual turn after the hush checks pass (quiet tap)',
  );
});

// ─── convoLoop honors the cancel flag before every mic open ──────────────────

test('convoLoop checks the cancel flag at each turn boundary so a hush unwinds it', () => {
  const body = fnBody('const convoLoop = useCallback', 2600);
  const loopStart = body.indexOf('for (let turn = 0;');
  assert.ok(loopStart > 0, 'convoLoop must iterate turns');
  assert.ok(
    body.slice(loopStart, loopStart + 200).includes('if (convoCancelRef.current) return;'),
    'convoLoop must check convoCancelRef at the top of every turn — before re-opening the mic',
  );
});

// ─── Entry-point claim/release wiring ────────────────────────────────────────

test('handleVoiceTurn uses claim() + resetCancel() and releases in finally', () => {
  const body = fnBody('const handleVoiceTurn = useCallback', 3200);
  assert.ok(
    body.includes('voiceSessionRef.current.claim()'),
    'handleVoiceTurn must acquire the channel via claim()',
  );
  assert.ok(
    body.includes('voiceSessionRef.current.resetCancel()'),
    'handleVoiceTurn must call resetCancel() after a successful claim',
  );
  const fin = body.indexOf('} finally {');
  assert.ok(fin > 0, 'handleVoiceTurn must have a finally block');
  assert.ok(
    body.slice(fin, fin + 300).includes('voiceSessionRef.current.release()'),
    'handleVoiceTurn finally must call release()',
  );
});

test('startManualTurn uses claim() + resetCancel() and releases in finally', () => {
  const body = fnBody('const startManualTurn = useCallback', 3200);
  assert.ok(
    body.includes('voiceSessionRef.current.claim()'),
    'startManualTurn must acquire the channel via claim()',
  );
  assert.ok(
    body.includes('voiceSessionRef.current.resetCancel()'),
    'startManualTurn must call resetCancel() after a successful claim',
  );
  const fin = body.indexOf('} finally {');
  assert.ok(fin > 0, 'startManualTurn must have a finally block');
  assert.ok(
    body.slice(fin, fin + 300).includes('voiceSessionRef.current.release()'),
    'startManualTurn finally must call release()',
  );
});
