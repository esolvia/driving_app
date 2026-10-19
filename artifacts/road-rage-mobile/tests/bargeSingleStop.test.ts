/**
 * Single-stop contract tests (#single-stop, task: smooth talk-over):
 * a driver barge-in must stop playback exactly ONCE — no stutter from
 * repeated stop/duck cycles, no partial restart, no late chunks reviving
 * a stopped line.
 *
 * Guards:
 *  1. bargeInNative: onInterrupt fires exactly once per listener, even when
 *     the recognizer emits many interim results after the accepted one.
 *  2. StreamingPcmPlayer.stop() is idempotent — repeated calls (barge-in +
 *     speech-interrupt + stopDrive racing) run stop side effects only once.
 *  3. Both players discard chunks add()ed after stop() (late-arriving audio
 *     must never revive a cut-off line).
 *  4. PcmCollector: a stop() landing while the Sound is still loading (before
 *     stopFn is assigned) must not let the clip play to its natural end.
 *  5. speakAndWait's barge listener is gated on the player's explicit
 *     playbackModeSet readiness signal, not a fixed timer — a recognizer
 *     session start racing the player's mode set audibly chops the sentence.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  startBargeInListener,
  __setBargeSpeechModuleForTests,
} from '../lib/bargeInNative';
import { __resetMicHoldForTests } from '../lib/micHold';

const __dir = dirname(fileURLToPath(import.meta.url));
const audioSrc = readFileSync(join(__dir, '../lib/audio.ts'), 'utf8');
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

type Listener = (ev: unknown) => void;

function makeFakeModule() {
  const listeners = new Map<string, Set<Listener>>();
  const emit = (event: string, ev: unknown) => {
    for (const fn of listeners.get(event) ?? []) fn(ev);
  };
  const rec = {
    start(_o: Record<string, unknown>) {},
    stop() {},
    abort() {},
    isRecognitionAvailable: () => true,
    getPermissionsAsync: async () => ({ granted: true }),
    requestPermissionsAsync: async () => ({ granted: true }),
    addListener(event: string, fn: Listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
      return { remove: () => listeners.get(event)!.delete(fn) };
    },
  };
  return { module: { ExpoSpeechRecognitionModule: rec }, emit };
}

afterEach(() => {
  __setBargeSpeechModuleForTests(null);
  __resetMicHoldForTests();
});

// ── 1. onInterrupt fires exactly once ────────────────────────────────────────

test('barge-in: repeated accepted interim results fire onInterrupt exactly once', async () => {
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);
  let interrupts = 0;
  const commands: string[] = [];
  const handle = await startBargeInListener({
    getSpokenText: () => 'you should really be in the other lane by now',
    onInterrupt: () => interrupts++,
    onCommand: (t) => commands.push(t),
  });
  assert.ok(handle);
  // A growing utterance produces MANY interim results after the first
  // accepted one — each used to be a chance to re-fire a stop/duck cycle.
  fake.emit('result', { isFinal: false, results: [{ transcript: 'hey stop talking' }] });
  fake.emit('result', { isFinal: false, results: [{ transcript: 'hey stop talking for a' }] });
  fake.emit('result', { isFinal: false, results: [{ transcript: 'hey stop talking for a second' }] });
  assert.equal(interrupts, 1, 'onInterrupt must fire exactly once per utterance');
  fake.emit('result', { isFinal: true, results: [{ transcript: 'hey stop talking for a second' }] });
  assert.equal(interrupts, 1, 'final result must not re-fire onInterrupt');
  assert.equal(commands.length, 1, 'onCommand fires once with the settled text');
  assert.equal(commands[0], 'hey stop talking for a second');
  // Late events after teardown are dead.
  fake.emit('result', { isFinal: true, results: [{ transcript: 'more words' }] });
  assert.equal(interrupts, 1);
  assert.equal(commands.length, 1);
});

// ── 2-4. player single-stop wiring (source-level: audio.ts imports expo-av,
//         so its classes can't be instantiated under node:test) ─────────────

test('StreamingPcmPlayer.stop() is idempotent (irreversible single stop)', () => {
  const clsIdx = audioSrc.indexOf('class StreamingPcmPlayer');
  assert.ok(clsIdx > 0);
  const stopIdx = audioSrc.indexOf('stop(): void {', clsIdx);
  assert.ok(stopIdx > 0, 'StreamingPcmPlayer must define stop()');
  const body = audioSrc.slice(stopIdx, stopIdx + 400);
  assert.ok(
    body.includes('if (this.stopRequested) return;'),
    'stop() must early-return when already stopped — repeated stop side effects sound like a stutter',
  );
});

test('PcmCollector.stop() is idempotent and add() discards late chunks', () => {
  const clsIdx = audioSrc.indexOf('class PcmCollector');
  const streamClsIdx = audioSrc.indexOf('class StreamingPcmPlayer');
  assert.ok(clsIdx > 0 && streamClsIdx > clsIdx);
  const cls = audioSrc.slice(clsIdx, streamClsIdx);
  const stopIdx = cls.indexOf('stop(): void {');
  assert.ok(stopIdx > 0);
  assert.ok(
    cls.slice(stopIdx, stopIdx + 200).includes('if (this.stopRequested) return;'),
    'PcmCollector.stop() must be idempotent',
  );
  const addIdx = cls.indexOf('add(b64: string): void {');
  assert.ok(addIdx > 0);
  assert.ok(
    cls.slice(addIdx, addIdx + 200).includes('if (this.stopRequested) return;'),
    'PcmCollector.add() must discard chunks after stop()',
  );
});

test('StreamingPcmPlayer.add() discards chunks after stop()', () => {
  const clsIdx = audioSrc.indexOf('class StreamingPcmPlayer');
  const addIdx = audioSrc.indexOf('add(b64: string): void {', clsIdx);
  assert.ok(addIdx > 0);
  assert.ok(
    audioSrc.slice(addIdx, addIdx + 200).includes('if (this.stopRequested) return;'),
    'StreamingPcmPlayer.add() must discard late chunks after a barge-in stop',
  );
});

test('PcmCollector: stop() during Sound load cannot let the clip play out', () => {
  const clsIdx = audioSrc.indexOf('class PcmCollector');
  const createIdx = audioSrc.indexOf(
    "Audio.Sound.createAsync({ uri }, { shouldPlay: true })",
    clsIdx,
  );
  assert.ok(createIdx > 0, 'PcmCollector must create its Sound with shouldPlay');
  const after = audioSrc.slice(createIdx, createIdx + 700);
  assert.ok(
    after.includes('if (this.stopRequested) {'),
    'stopRequested must be re-checked right after createAsync — before stopFn exists, stop() has no other way to halt the clip',
  );
  assert.ok(
    after.includes("return 'interrupted';"),
    'the post-createAsync stop check must resolve the play as interrupted',
  );
});

// ── 5. speakAndWait barge arming is readiness-gated, not timer-gated ────────

test('speakAndWait arms its barge listener on playbackModeSet, not a fixed timer', () => {
  const idx = mapSrc.indexOf('const armBarge = ');
  assert.ok(idx > 0, 'speakAndWait must define armBarge');
  const body = mapSrc.slice(idx, idx + 2000);
  assert.ok(
    body.includes('player.playbackModeSet.then('),
    'armBarge must await the explicit readiness signal',
  );
  assert.ok(
    !/setTimeout\([^)]*\b\d{3,}\s*\)/.test(body),
    'armBarge must not use a fixed delay to order the audio session — the recognizer session start racing the mode set chops the sentence audibly',
  );
});
