/**
 * Exercises the real streamSpeak SSE loop with a server tts_unavailable event.
 * The server uses this event when no TTS provider can produce audio.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

let ssePayload = '';

mock.module('react-native', {
  namedExports: { Platform: { OS: 'web' } },
});
mock.module('expo-secure-store', {
  namedExports: { getItemAsync: async () => null },
});
mock.module('@react-native-async-storage/async-storage', {
  defaultExport: { getItem: async () => null },
});
mock.module('expo/fetch', {
  namedExports: {
    fetch: async () => ({
      ok: true,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(ssePayload));
          controller.close();
        },
      }),
    }),
  },
});

// No top-level await: tsx transforms this file to CommonJS.
const rageApiPromise = import('../lib/rageApi');

test('calls onUnavailable exactly once and delivers no audio for tts_unavailable', async () => {
  ssePayload = 'data: {"type":"tts_unavailable"}\n\n';
  const { streamSpeak } = await rageApiPromise;
  const audioChunks: string[] = [];
  let unavailableCount = 0;

  await streamSpeak(
    { text: 'Say something' },
    (chunk) => audioChunks.push(chunk),
    () => { unavailableCount += 1; },
  );

  assert.strictEqual(unavailableCount, 1, 'tts_unavailable must reach the caller exactly once');
  assert.deepStrictEqual(audioChunks, [], 'tts_unavailable must not be delivered as audio');
});

test('does not throw when tts_unavailable has no onUnavailable callback', async () => {
  ssePayload = 'data: {"type":"tts_unavailable"}\n\n';
  const { streamSpeak } = await rageApiPromise;
  const audioChunks: string[] = [];

  await assert.doesNotReject(
    streamSpeak({ text: 'Say something' }, (chunk) => audioChunks.push(chunk)),
    'existing callers without onUnavailable must continue normally',
  );
  assert.deepStrictEqual(audioChunks, [], 'unavailable event must not yield audio without a callback');
});