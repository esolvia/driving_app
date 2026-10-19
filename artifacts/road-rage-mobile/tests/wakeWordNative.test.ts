/**
 * Tests for the on-device wake engine wrapper (lib/wakeWordNative.ts) using
 * the injected test seam — no native module needed. Covers:
 * - unavailable module / recognizer → null (caller falls back to clip loop)
 * - permission denied → onNoMic, no engine
 * - wake fires on a final result, and after the settle window on interims
 * - fatal error codes → onUnavailable / onNoMic
 * - stop() tears down without firing
 * - benign session end restarts recognition
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  startNativeWake,
  isNativeWakeAvailable,
  __setSpeechModuleForTests,
  WAKE_BARE_SETTLE_MS,
  WAKE_SETTLE_MS,
} from '../lib/wakeWordNative';
import { WAKE_PATTERN } from '../lib/wakeWord';

type Listener = (ev: unknown) => void;

/** Build a fake ExpoSpeechRecognitionModule with controllable events. */
function makeFakeModule(opts?: {
  available?: boolean;
  granted?: boolean;
  requestGranted?: boolean;
  startThrows?: boolean;
}) {
  const listeners = new Map<string, Set<Listener>>();
  const calls = { start: 0, stop: 0, abort: 0, requests: 0 };
  const emit = (event: string, ev: unknown) => {
    for (const fn of listeners.get(event) ?? []) fn(ev);
  };
  const rec = {
    start(_o: Record<string, unknown>) {
      if (opts?.startThrows) throw new Error('boom');
      calls.start++;
    },
    stop() {
      calls.stop++;
    },
    abort() {
      calls.abort++;
    },
    isRecognitionAvailable: () => opts?.available ?? true,
    supportsOnDeviceRecognition: () => true,
    getPermissionsAsync: async () => ({ granted: opts?.granted ?? true }),
    requestPermissionsAsync: async () => {
      calls.requests++;
      return { granted: opts?.requestGranted ?? false };
    },
    addListener(event: string, fn: Listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
      return { remove: () => listeners.get(event)!.delete(fn) };
    },
  };
  return { module: { ExpoSpeechRecognitionModule: rec }, emit, calls };
}

function collector() {
  const got = { wake: [] as string[], unavailable: 0, noMic: 0 };
  return {
    got,
    opts: {
      pattern: WAKE_PATTERN,
      onWake: (t: string) => got.wake.push(t),
      onUnavailable: () => got.unavailable++,
      onNoMic: () => got.noMic++,
    },
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

afterEach(() => {
  __setSpeechModuleForTests(null);
});

test('module absent → not available, startNativeWake resolves null', async () => {
  __setSpeechModuleForTests(null);
  assert.equal(isNativeWakeAvailable(), false);
  const { opts, got } = collector();
  assert.equal(await startNativeWake(opts), null);
  assert.equal(got.noMic, 0);
  assert.equal(got.unavailable, 0);
});

test('OS recognizer unavailable → null (clip-loop fallback)', async () => {
  const fake = makeFakeModule({ available: false });
  __setSpeechModuleForTests(fake.module as never);
  assert.equal(isNativeWakeAvailable(), false);
  const { opts } = collector();
  assert.equal(await startNativeWake(opts), null);
  assert.equal(fake.calls.start, 0);
});

test('permission denied (and request denied) → onNoMic once, null', async () => {
  const fake = makeFakeModule({ granted: false, requestGranted: false });
  __setSpeechModuleForTests(fake.module as never);
  const { opts, got } = collector();
  assert.equal(await startNativeWake(opts), null);
  assert.equal(got.noMic, 1);
  assert.equal(fake.calls.requests, 1);
  assert.equal(fake.calls.start, 0);
});

test('start() throwing → onUnavailable so caller falls back', async () => {
  const fake = makeFakeModule({ startThrows: true });
  __setSpeechModuleForTests(fake.module as never);
  const { opts, got } = collector();
  const handle = await startNativeWake(opts);
  assert.equal(handle, null);
  assert.equal(got.unavailable, 1);
});

test('final result containing the wake phrase fires immediately', async () => {
  const fake = makeFakeModule();
  __setSpeechModuleForTests(fake.module as never);
  const { opts, got } = collector();
  const handle = await startNativeWake(opts);
  assert.ok(handle);
  assert.equal(fake.calls.start, 1);
  fake.emit('result', {
    isFinal: true,
    results: [{ transcript: 'hey buddy find tacos' }],
  });
  assert.deepEqual(got.wake, ['hey buddy find tacos']);
  // Engine tore itself down — no double-fire on later events.
  fake.emit('result', { isFinal: true, results: [{ transcript: 'hey buddy again' }] });
  assert.equal(got.wake.length, 1);
  assert.equal(fake.calls.abort, 1);
});

test('interim match fires after the settle window with the grown transcript', async () => {
  const fake = makeFakeModule();
  __setSpeechModuleForTests(fake.module as never);
  const { opts, got } = collector();
  const handle = await startNativeWake(opts);
  assert.ok(handle);
  fake.emit('result', { isFinal: false, results: [{ transcript: 'hey buddy' }] });
  assert.equal(got.wake.length, 0, 'must not fire on the bare interim match');
  fake.emit('result', {
    isFinal: false,
    results: [{ transcript: 'hey buddy find me tacos' }],
  });
  await sleep(WAKE_SETTLE_MS + 200);
  assert.deepEqual(got.wake, ['hey buddy find me tacos']);
});

test('bare wake: interim + interim + final fires onWake exactly once', async () => {
  const fake = makeFakeModule();
  __setSpeechModuleForTests(fake.module as never);
  const { opts, got } = collector();
  const handle = await startNativeWake(opts);
  assert.ok(handle);
  // Interim arms the fast bare-wake settle timer...
  fake.emit('result', { isFinal: false, results: [{ transcript: 'hey buddy' }] });
  fake.emit('result', { isFinal: false, results: [{ transcript: 'hey buddy' }] });
  // ...then the OS emits the final result, which fires immediately.
  fake.emit('result', { isFinal: true, results: [{ transcript: 'hey buddy' }] });
  assert.deepEqual(got.wake, ['hey buddy']);
  // Wait past the fast bare-wake settle (and the full window for good measure) —
  // the armed timer must not double-fire after the final already fired.
  await sleep(WAKE_SETTLE_MS + WAKE_BARE_SETTLE_MS);
  assert.equal(got.wake.length, 1, 'settle timer must not double-fire after final');
  assert.equal(fake.calls.abort, 1, 'engine tears down exactly once');
});

test('interim with a trailing command does NOT fast-fire — waits the full settle', async () => {
  const fake = makeFakeModule();
  __setSpeechModuleForTests(fake.module as never);
  const { opts, got } = collector();
  const handle = await startNativeWake(opts);
  assert.ok(handle);
  fake.emit('result', {
    isFinal: false,
    results: [{ transcript: 'hey buddy find tacos' }],
  });
  // Well past the bare-wake fast settle but before the full settle window —
  // a command-bearing transcript must still be waiting.
  await sleep(Math.ceil((WAKE_BARE_SETTLE_MS + WAKE_SETTLE_MS) / 2));
  assert.equal(got.wake.length, 0, 'command present must not fast-fire at the bare-wake delay');
  await sleep(WAKE_SETTLE_MS + WAKE_BARE_SETTLE_MS);
  assert.deepEqual(got.wake, ['hey buddy find tacos']);
});

test('non-wake speech never fires', async () => {
  const fake = makeFakeModule();
  __setSpeechModuleForTests(fake.module as never);
  const { opts, got } = collector();
  const handle = await startNativeWake(opts);
  assert.ok(handle);
  fake.emit('result', { isFinal: true, results: [{ transcript: 'turn left ahead' }] });
  await sleep(WAKE_SETTLE_MS + 100);
  assert.equal(got.wake.length, 0);
  handle!.stop();
});

test('fatal error → onUnavailable; not-allowed → onNoMic', async () => {
  for (const [code, key] of [
    ['service-not-allowed', 'unavailable'],
    ['not-allowed', 'noMic'],
  ] as const) {
    const fake = makeFakeModule();
    __setSpeechModuleForTests(fake.module as never);
    const { opts, got } = collector();
    const handle = await startNativeWake(opts);
    assert.ok(handle);
    fake.emit('error', { error: code });
    assert.equal(got[key], 1, `code ${code} should fire ${key}`);
    assert.equal(got.wake.length, 0);
  }
});

test('benign end restarts recognition; stop() prevents restart and firing', async () => {
  const fake = makeFakeModule();
  __setSpeechModuleForTests(fake.module as never);
  const { opts, got } = collector();
  const handle = await startNativeWake(opts);
  assert.ok(handle);
  fake.emit('error', { error: 'no-speech' }); // benign — ignored
  fake.emit('end', null);
  await sleep(400); // > RESTART_DELAY_MS
  assert.equal(fake.calls.start, 2, 'silence end must restart recognition');
  handle!.stop();
  fake.emit('result', { isFinal: true, results: [{ transcript: 'hey buddy' }] });
  await sleep(50);
  assert.equal(got.wake.length, 0, 'stopped engine must not fire');
});

test('end after an interim match fires with the transcript heard so far', async () => {
  const fake = makeFakeModule();
  __setSpeechModuleForTests(fake.module as never);
  const { opts, got } = collector();
  const handle = await startNativeWake(opts);
  assert.ok(handle);
  fake.emit('result', { isFinal: false, results: [{ transcript: 'hey buddy take me home' }] });
  fake.emit('end', null); // OS ended the session before a final result
  assert.deepEqual(got.wake, ['hey buddy take me home']);
});
