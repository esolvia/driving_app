/**
 * Trip-start double-speak regression (#1164) — run the REAL StreamingPcmPlayer
 * from lib/audio.ts against mocked react-native / expo-av modules.
 *
 * The glitch: when server TTS was slow/unavailable, map.tsx committed to the
 * device-TTS fallback, but a LATE server PCM chunk could still start streamed
 * playback on top of Speech.speak — the driver heard the companion stutter
 * and repeat her trip-start line. The fix hard-stops the streaming player
 * BEFORE the fallback commits, so late chunks are discarded.
 *
 * These tests protect that exact ordering guarantee:
 *  - stop() before the fallback commit → late add() chunks never become
 *    audible (hasStarted stays false) and play() resolves 'interrupted'.
 *  - positive control: WITHOUT stop(), the same late chunk DOES flip
 *    hasStarted — proving the assertion above can actually catch a
 *    regression.
 *
 * Requires node's module mocking, so it is run via:
 *   node --experimental-test-module-mocks --import tsx --test <this file>
 * The wrapper in tripStartDoubleSpeak.test.ts spawns that command, keeping
 * the standard `tsx --test tests/*.test.ts` runner working unchanged.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// ── module mocks (must be registered before importing lib/audio) ─────────────

// Platform 'web' keeps playback off native file/session APIs while still
// exercising the real buffering, stop and hasStarted logic.
mock.module('react-native', {
  namedExports: {
    Platform: { OS: 'web', select: (o: any) => o.web ?? o.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
  },
});

mock.module('expo-av', {
  namedExports: {
    Audio: {
      setAudioModeAsync: async () => {},
      Sound: { createAsync: async () => ({ sound: {} }) },
    },
  },
});

mock.module('expo-file-system/legacy', {
  namedExports: {
    cacheDirectory: 'file:///cache/',
    writeAsStringAsync: async () => {},
    EncodingType: { Base64: 'base64' },
  },
});

// Minimal Web Audio mock for the positive-control test: playback "starts"
// instantly and each source "ends" on the next tick.
class FakeAudioContext {
  currentTime = 0;
  destination = {};
  async resume() {}
  async close() {}
  createBuffer(_ch: number, samples: number, rate: number) {
    return {
      duration: samples / rate,
      getChannelData: () => new Float32Array(samples),
    };
  }
  createBufferSource() {
    const src: any = {
      buffer: null,
      onended: null as null | (() => void),
      connect() {},
      start() {
        setTimeout(() => src.onended?.(), 0);
      },
      stop() {
        src.onended?.();
      },
    };
    return src;
  }
}
(globalThis as any).AudioContext = FakeAudioContext;

// tsx compiles this file as CJS, so no top-level await — resolve the module
// (after the mocks above are registered) inside each test instead.
const audioPromise = import('../lib/audio');

// PCM16 mono @ 24kHz. STREAM_START_BYTES is 24000*2*0.35 = 16800 — one full
// second of "audio" is comfortably past the start threshold.
const oneSecondB64 = (m: Awaited<typeof audioPromise>) =>
  m.base64Encode(new Uint8Array(24000 * 2));

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

test('stop() before fallback commit: a late server chunk never becomes audible', async () => {
  const m = await audioPromise;
  const b64 = oneSecondB64(m);
  const player = new m.StreamingPcmPlayer();
  const done = player.play(); // started immediately, waiting for chunks

  // Server is slow: no chunks have arrived when map.tsx's unavailable
  // callback fires. It hard-stops the player, THEN commits to device TTS.
  await tick();
  assert.equal(player.hasStarted, false, 'nothing audible before stop');
  player.stop(); // ← the #1164 fix: must precede the fallback commit

  // Fallback commits (usedFallback = true; Speech.speak(...)) — and NOW a
  // late server PCM chunk lands, well past the start threshold.
  player.add(b64);
  player.end();
  await tick();

  assert.equal(
    player.hasStarted,
    false,
    'late chunk after stop() must NEVER start streamed playback — that is the double-speak glitch',
  );
  assert.equal(player.isEmpty, true, 'chunks added after stop() must be discarded');
  assert.equal(await done, 'interrupted', 'play() resolves interrupted, not audible done');
  assert.equal(player.hasStarted, false, 'still not audible after play() settles');
});

test('positive control: without stop(), the same late chunk DOES become audible', async () => {
  const m = await audioPromise;
  const b64 = oneSecondB64(m);
  const player = new m.StreamingPcmPlayer();
  const done = player.play();
  await tick();

  player.add(b64);
  player.end();
  const result = await done;

  assert.equal(
    player.hasStarted,
    true,
    'sanity check: a chunk past the start threshold flips hasStarted — proves the negative test above can catch a regression',
  );
  assert.equal(result, 'done');
});

test('stop() after audible start still halts and reports hasStarted (fallback must be skipped)', async () => {
  // The inverse ordering guard in map.tsx: if streamed audio already began,
  // the unavailable callback returns early (player.hasStarted → no device
  // TTS). Verify hasStarted reads true once audio starts, so that early
  // return actually fires.
  const m = await audioPromise;
  const b64 = oneSecondB64(m);
  const player = new m.StreamingPcmPlayer();
  const done = player.play();
  player.add(b64);
  await tick();
  await tick();
  assert.equal(player.hasStarted, true, 'streamed audio began');
  player.stop();
  player.end();
  await done;
  assert.equal(player.hasStarted, true, 'hasStarted stays true — callers skip the fallback');
});
