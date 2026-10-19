/**
 * Open-channel conversation mode (#convo) — guard tests.
 *
 * One "Hey Buddy" (or a tap) must open a conversation that keeps the mic
 * cycling after each reply; an ending phrase closes it. These greps pin the
 * wiring so a refactor can't silently drop the loop and quietly regress back
 * to wake-phrase-per-sentence.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'map.tsx'), 'utf8');

function extractRegex(name: string): RegExp {
  const m = src.match(new RegExp(`const ${name} =\\s*\\n?\\s*(\\/.*\\/i);`));
  assert.ok(m, `${name} must exist in map.tsx`);
  // eslint-disable-next-line no-eval
  return eval(m![1]!) as RegExp;
}

test('ending phrases cover the advertised hang-up words', () => {
  const explicit = extractRegex('CONVO_END_RE');
  const terminal = extractRegex('CONVO_END_TERMINAL_RE');
  const ends = (t: string) => explicit.test(t) || terminal.test(t);
  for (const phrase of [
    'talk to you later',
    'ok talk later',
    'goodbye',
    'bye bye',
    "that's all",
    "okay that's it, thanks",
    "I'm done for now",
    'see ya',
    'end conversation',
    "we're done",
  ]) {
    assert.ok(ends(phrase), `should end on: ${phrase}`);
  }
  for (const phrase of [
    'take me to the bye and large store',
    'is the store open later',
    'what do you see',
    // ambiguous closers mid-sentence must NOT hang up (#convo review)
    "that's it, I need directions to the airport",
    "I'm done with work, what's fun around here",
  ]) {
    assert.ok(!ends(phrase), `should NOT end on: ${phrase}`);
  }
});

test('both voice entry points keep the channel open after a reply', () => {
  // wake-word path — runVoiceCommand's result (a barge-in transcript, if the
  // driver talked over the reply) must flow into convoLoop (#barge-in).
  // (#voice-nav: an AI-set destination check sits between the reply and the
  // loop entry — the window below spans it.)
  const wakeIdx = src.indexOf('await runVoiceCommand(command);');
  assert.ok(wakeIdx > 0, 'wake path runVoiceCommand call must exist');
  assert.ok(
    src.slice(wakeIdx, wakeIdx + 900).includes('await convoLoop(pending ?? null);'),
    'wake path must enter convoLoop after the first reply',
  );
  // manual tap path
  const tapIdx = src.indexOf('await runVoiceCommand(transcript, { forceAudio: true });');
  assert.ok(tapIdx > 0, 'manual path runVoiceCommand call must exist');
  assert.ok(
    src.slice(tapIdx, tapIdx + 900).includes('await convoLoop(pending ?? null);'),
    'manual path must enter convoLoop after the first reply',
  );
});

test('conversation loop has hard stops: silence streak, turn cap, unmount cancel', () => {
  const loopIdx = src.indexOf('const convoLoop = useCallback');
  assert.ok(loopIdx > 0, 'convoLoop must exist');
  const body = src.slice(loopIdx, loopIdx + 2500);
  assert.ok(body.includes('idleStreak < 2'), 'must close after two silent listens');
  assert.ok(body.includes('MAX_TURNS'), 'must have a hard turn cap');
  assert.ok(body.includes('convoCancelRef.current'), 'must honor the unmount cancel flag');
  assert.ok(
    body.includes('isConvoEndPhrase(transcript)'),
    'must check ending phrases each turn',
  );
  // Transcription is a network await — a transcript resolving after unmount
  // must never trigger speech/nav/chat (#convo review).
  const transcribeIdx = body.indexOf('await transcribeClip(b64)');
  assert.ok(transcribeIdx > 0, 'loop must transcribe follow-up clips');
  assert.ok(
    body.slice(transcribeIdx, transcribeIdx + 300).includes('if (convoCancelRef.current) return;'),
    'must re-check cancellation right after transcription',
  );
});
