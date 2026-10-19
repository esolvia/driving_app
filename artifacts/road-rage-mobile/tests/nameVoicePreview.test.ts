import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NameVoicePreviewController,
  type NamePreviewState,
} from '../lib/nameVoicePreview';

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('choosing another name aborts and stops the old preview without stale playback', async () => {
  const streams = [deferred<void>(), deferred<void>()];
  const plays = [deferred<unknown>(), deferred<unknown>()];
  const signals: AbortSignal[] = [];
  const requests: Array<{ text: string }> = [];
  const states: NamePreviewState[] = [];
  const players = [0, 1].map((index) => ({
    chunks: [] as string[],
    playCalls: 0,
    stopCalls: 0,
    add(chunk: string) {
      this.chunks.push(chunk);
    },
    play() {
      this.playCalls += 1;
      return plays[index]!.promise;
    },
    stop() {
      this.stopCalls += 1;
    },
  }));
  let streamIndex = 0;
  let playerIndex = 0;

  const controller = new NameVoicePreviewController(
    async (params, onChunk, _onUnavailable, signal) => {
      const index = streamIndex++;
      requests.push(params);
      signals.push(signal!);
      onChunk(`audio-${index}`);
      await streams[index]!.promise;
    },
    () => players[playerIndex++]!,
    (state) => states.push(state),
  );

  controller.preview('Marcus');
  controller.preview('Theo');

  assert.equal(signals[0]!.aborted, true);
  assert.equal(players[0]!.stopCalls, 1);
  assert.deepEqual(states.at(-1), { name: 'Theo', phase: 'loading' });
  assert.deepEqual(
    requests,
    [{ text: "Hi, I'm Marcus." }, { text: "Hi, I'm Theo." }],
    'name previews must not send a retired voice label',
  );

  streams[0]!.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(players[0]!.playCalls, 0, 'the stale preview must never begin playback');
  assert.deepEqual(states.at(-1), { name: 'Theo', phase: 'loading' });

  streams[1]!.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(players[1]!.playCalls, 1);
  assert.deepEqual(states.at(-1), { name: 'Theo', phase: 'playing' });

  plays[1]!.resolve(undefined);
  await Promise.resolve();
  await Promise.resolve();
  assert.deepEqual(states.at(-1), { name: null, phase: 'idle' });
});

test('dispose aborts and stops an in-flight preview without publishing unmounted state', () => {
  const stream = deferred<void>();
  const states: NamePreviewState[] = [];
  let signal: AbortSignal | undefined;
  let stopCalls = 0;

  const controller = new NameVoicePreviewController(
    async (_params, _onChunk, _onUnavailable, nextSignal) => {
      signal = nextSignal;
      await stream.promise;
    },
    () => ({
      add() {},
      async play() {},
      stop() {
        stopCalls += 1;
      },
    }),
    (state) => states.push(state),
  );

  controller.preview('Jordan');
  controller.dispose();

  assert.equal(signal?.aborted, true);
  assert.equal(stopCalls, 1);
  assert.deepEqual(states, [{ name: 'Jordan', phase: 'loading' }]);
});