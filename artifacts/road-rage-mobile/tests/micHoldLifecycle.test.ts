/**
 * Mic-hold lifecycle tests (#barge-everywhere): while ANY recognizer (wake
 * listener, barge-in listener) is live, `micHeld()` must be true so playback
 * mode-sets keep `allowsRecordingIOS: true`; the moment the recognizer dies —
 * clean stop, fatal error, or a synchronous `start()` throw — the hold must
 * be released, or playback would keep the record session open forever (and
 * the inverse leak: a start() throw releasing a hold that was never taken
 * would let a later legit hold be cancelled out).
 *
 * Every teardown must balance exactly one acquire. These tests drive the
 * REAL lib/wakeWordNative.ts / lib/bargeInNative.ts through their injected
 * fake speech modules and assert the global hold count returns to zero.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { micHeld, __resetMicHoldForTests } from '../lib/micHold';
import { startNativeWake, __setSpeechModuleForTests } from '../lib/wakeWordNative';
import { startBargeInListener, __setBargeSpeechModuleForTests } from '../lib/bargeInNative';
import { WAKE_PATTERN } from '../lib/wakeWord';

type Listener = (ev: unknown) => void;

/** Fake ExpoSpeechRecognitionModule with controllable events (superset of
 *  what both wake and barge-in listeners need). */
function makeFakeModule(opts?: { startThrows?: boolean; startThrowsOnCall?: number }) {
  const listeners = new Map<string, Set<Listener>>();
  const calls = { start: 0, abort: 0 };
  const emit = (event: string, ev: unknown) => {
    for (const fn of listeners.get(event) ?? []) fn(ev);
  };
  const rec = {
    start(_o: Record<string, unknown>) {
      calls.start++;
      if (opts?.startThrows) throw new Error('boom');
      if (opts?.startThrowsOnCall === calls.start) throw new Error('boom');
    },
    stop() {},
    abort() {
      calls.abort++;
    },
    isRecognitionAvailable: () => true,
    supportsOnDeviceRecognition: () => true,
    getPermissionsAsync: async () => ({ granted: true }),
    requestPermissionsAsync: async () => ({ granted: true }),
    addListener(event: string, fn: Listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
      return { remove: () => listeners.get(event)!.delete(fn) };
    },
  };
  return { module: { ExpoSpeechRecognitionModule: rec }, emit, calls };
}

const wakeOpts = () => ({
  pattern: WAKE_PATTERN,
  onWake: () => {},
  onUnavailable: () => {},
  onNoMic: () => {},
});

const bargeOpts = () => ({
  getSpokenText: () => 'you should really be in the other lane by now',
  onInterrupt: () => {},
  onCommand: () => {},
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  __resetMicHoldForTests();
});
afterEach(() => {
  __setSpeechModuleForTests(null);
  __setBargeSpeechModuleForTests(null);
});

// ── wake listener ─────────────────────────────────────────────────────────────

test('wake: hold is taken while live and released on stop()', async () => {
  const fake = makeFakeModule();
  __setSpeechModuleForTests(fake.module as never);
  const handle = await startNativeWake(wakeOpts());
  assert.ok(handle, 'wake listener must start');
  assert.equal(micHeld(), true, 'mic must be held while the wake listener is live');
  handle!.stop();
  assert.equal(micHeld(), false, 'stop() must release the hold');
  handle!.stop(); // double-stop must not go negative / double-release
  assert.equal(micHeld(), false);
});

test('wake: synchronous start() throw leaves NO residual hold', async () => {
  const fake = makeFakeModule({ startThrows: true });
  __setSpeechModuleForTests(fake.module as never);
  const handle = await startNativeWake(wakeOpts());
  assert.equal(handle, null, 'sync start failure must resolve null');
  assert.equal(
    micHeld(),
    false,
    'a start() throw must leave the hold count at zero — a leaked hold keeps allowsRecordingIOS true with no recognizer live',
  );
});

test('wake: fatal recognizer error releases the hold', async () => {
  const fake = makeFakeModule();
  __setSpeechModuleForTests(fake.module as never);
  const handle = await startNativeWake(wakeOpts());
  assert.ok(handle);
  assert.equal(micHeld(), true);
  fake.emit('error', { error: 'audio-capture' });
  assert.equal(micHeld(), false, 'fatal error teardown must release the hold');
});

test('wake: silence-timeout restart keeps exactly ONE hold; a throw on restart releases it', async () => {
  const fake = makeFakeModule({ startThrowsOnCall: 2 });
  __setSpeechModuleForTests(fake.module as never);
  const handle = await startNativeWake(wakeOpts());
  assert.ok(handle);
  assert.equal(micHeld(), true);
  // OS silence timeout → 'end' → delayed restart; the restarted start() throws.
  fake.emit('end', {});
  await sleep(400); // > RESTART_DELAY_MS (250)
  assert.equal(fake.calls.start, 2, 'recognition must have been restarted');
  assert.equal(micHeld(), false, 'restart failure must release the single hold');
  handle!.stop(); // idempotent — must not push the count negative
  assert.equal(micHeld(), false);
});

// ── barge-in listener ─────────────────────────────────────────────────────────

test('barge-in: hold is taken while live and released on stop()', async () => {
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);
  const handle = await startBargeInListener(bargeOpts());
  assert.ok(handle, 'barge-in listener must start');
  assert.equal(micHeld(), true, 'mic must be held while the barge-in listener is live');
  handle!.stop();
  assert.equal(micHeld(), false, 'stop() must release the hold');
  handle!.stop();
  assert.equal(micHeld(), false);
});

test('barge-in: persistent start() throw retries once, then leaves NO residual hold', async () => {
  const fake = makeFakeModule({ startThrows: true });
  __setBargeSpeechModuleForTests(fake.module as never);
  const handle = await startBargeInListener(bargeOpts());
  // One quiet retry is now scheduled before giving up (#barge-in hardening),
  // so a handle is returned while the retry is pending.
  assert.ok(handle, 'a handle is returned while the retry is pending');
  await new Promise((r) => setTimeout(r, 500)); // wait out RESTART_DELAY_MS retry
  assert.equal(micHeld(), false, 'after the failed retry the hold count must be zero');
  handle!.stop(); // idempotent — must not throw or re-acquire
  assert.equal(micHeld(), false);
});

test('barge-in: fatal recognizer error (before any interruption) releases the hold', async () => {
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);
  const handle = await startBargeInListener(bargeOpts());
  assert.ok(handle);
  assert.equal(micHeld(), true);
  fake.emit('error', { error: 'service-not-allowed' });
  assert.equal(micHeld(), false, 'fatal error teardown must release the hold');
});

test('barge-in: command fired after an interruption releases the hold', async () => {
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);
  const commands: string[] = [];
  const handle = await startBargeInListener({
    ...bargeOpts(),
    onCommand: (t) => commands.push(t),
  });
  assert.ok(handle);
  // Generic speech needs a second growing interim result (#false-barge)…
  fake.emit('result', { isFinal: false, results: [{ transcript: 'talking take me' }] });
  fake.emit('result', { isFinal: true, results: [{ transcript: 'talking take me home now' }] });
  assert.equal(commands.length, 1, 'interruption must fire the command');
  assert.equal(micHeld(), false, 'command teardown must release the hold');
});

test('overlapping listeners: hold survives until the LAST one dies', async () => {
  const wakeFake = makeFakeModule();
  const bargeFake = makeFakeModule();
  __setSpeechModuleForTests(wakeFake.module as never);
  __setBargeSpeechModuleForTests(bargeFake.module as never);
  const wake = await startNativeWake(wakeOpts());
  const barge = await startBargeInListener(bargeOpts());
  assert.ok(wake && barge);
  assert.equal(micHeld(), true);
  barge!.stop();
  assert.equal(micHeld(), true, 'wake listener still live — hold must remain');
  wake!.stop();
  assert.equal(micHeld(), false, 'last listener gone — hold must clear');
});

// ── source-order guard ────────────────────────────────────────────────────────
// The hold must be acquired BEFORE startRecognition() in both modules: if a
// sync start() throw runs teardown first, the release would fire before any
// hold exists, then the late acquire would leak a permanent positive count.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

for (const file of ['wakeWordNative.ts', 'bargeInNative.ts']) {
  test(`${file}: acquireMicHold() precedes the initial startRecognition() call`, () => {
    const src = readFileSync(join(__dir, '../lib', file), 'utf8');
    const acquireIdx = src.indexOf('acquireMicHold();');
    // First INVOCATION of startRecognition() (not its `const ... =` definition).
    const startCallIdx = src.search(/^\s*startRecognition\(\);/m);
    assert.ok(acquireIdx !== -1, 'acquireMicHold() must exist');
    assert.ok(startCallIdx !== -1, 'startRecognition() must be invoked');
    assert.ok(
      acquireIdx < startCallIdx,
      'acquireMicHold() must run before the initial startRecognition() so a sync start() throw always tears down an existing hold',
    );
  });
}
