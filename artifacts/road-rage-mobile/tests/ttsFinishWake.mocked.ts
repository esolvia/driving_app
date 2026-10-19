/**
 * TTS-finish signal tests (#522) — run the REAL waitForTtsFinish() /
 * PcmCollector.play() from lib/audio.ts against mocked react-native / expo-av.
 *
 * Why this matters: the wake loop ("Hey Rager") awaits waitForTtsFinish()
 * instead of a fixed 2-second backoff after Karen speaks. A regression where
 * the finish signal stays pending would silently re-introduce the long delay
 * (the loop's 5s safety race would become the effective wait), and one where
 * an idle call returns a pending promise would delay every recorder rollover.
 *
 * Guarantees locked in here:
 *  1. With NO TTS active, waitForTtsFinish() resolves immediately.
 *  2. While play() is mid-playback, waitForTtsFinish() is pending — and
 *     resolves within ~200ms of the clip finishing.
 *  3. A subsequent call after playback has ended resolves immediately again
 *     (the signal is reset, not left armed).
 *
 * Requires node's module mocking, so it is run via:
 *   node --experimental-test-module-mocks --import tsx --test <this file>
 * The wrapper in ttsFinishWake.test.ts spawns that command, keeping the
 * standard `tsx --test tests/*.test.ts` runner working unchanged.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// ── module mocks (must be registered before importing lib/audio) ─────────────

// Platform 'web' keeps playback on the data-URI path (no file writes) while
// still exercising the real serial queue + finish-signal wiring.
mock.module('react-native', {
  namedExports: {
    Platform: { OS: 'web', select: (o: any) => o.web ?? o.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
  },
});

/** One controller per Audio.Sound.createAsync call — tests decide when each
 *  fake sound "finishes". */
interface FakeSound {
  finish: () => void;
}
const sounds: FakeSound[] = [];

mock.module('expo-av', {
  namedExports: {
    Audio: {
      setAudioModeAsync: async () => {},
      Sound: {
        createAsync: async (_src: unknown, _opts: unknown) => {
          let statusCb: ((s: any) => void) | null = null;
          const ctl: FakeSound = {
            finish: () => statusCb?.({ isLoaded: true, didJustFinish: true }),
          };
          sounds.push(ctl);
          const sound = {
            setOnPlaybackStatusUpdate: (cb: (s: any) => void) => { statusCb = cb; },
            unloadAsync: async () => {},
            stopAsync: async () => {},
          };
          return { sound };
        },
      },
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

// No top-level await (tsx transforms this file to CJS); resolve inside tests.
const audioPromise = import('../lib/audio');

/** ~0.5s of silent PCM16 @24kHz — long enough that the size-based safety-net
 *  timer (estimatedMs + 500) cannot fire before the test drives finish(). */
const SILENT_B64 = 'A'.repeat(32000);

const waitFor = async (cond: () => boolean, ms = 5000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

/** Race a promise against a timer; returns 'resolved' or 'timeout'. */
const settleWithin = (p: Promise<unknown>, ms: number) =>
  Promise.race([
    p.then(() => 'resolved' as const),
    new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), ms)),
  ]);

test('waitForTtsFinish() resolves immediately when no TTS is active', async () => {
  const audio = await audioPromise;
  const result = await settleWithin(audio.waitForTtsFinish(), 50);
  assert.strictEqual(
    result,
    'resolved',
    'with no TTS playing, waitForTtsFinish() must resolve immediately — a pending idle signal would stall every wake-loop recorder rollover',
  );
});

test('waitForTtsFinish() armed during play() resolves within ~200ms of the clip finishing', async () => {
  const audio = await audioPromise;

  const collector = new audio.PcmCollector();
  collector.add(SILENT_B64);
  const playDone = collector.play();

  // Wait until playback has actually started (sound created ⇒ signal armed).
  await waitFor(() => sounds.length === 1);

  // Arm the wake loop's wait mid-playback: it must be PENDING now — an
  // already-resolved signal here would let the wake loop yank the audio
  // session while Karen is mid-sentence.
  const wakeWait = audio.waitForTtsFinish();
  const midPlayback = await settleWithin(wakeWait, 100);
  assert.strictEqual(
    midPlayback,
    'timeout',
    'waitForTtsFinish() must be pending while a clip is playing',
  );

  // Karen finishes speaking.
  const finishedAt = Date.now();
  sounds[0]!.finish();

  const result = await settleWithin(wakeWait, 200);
  const elapsed = Date.now() - finishedAt;
  assert.strictEqual(
    result,
    'resolved',
    `waitForTtsFinish() must resolve promptly after playback ends (still pending after ${elapsed}ms) — a stuck signal re-introduces the wake loop's long backoff`,
  );

  assert.strictEqual(await playDone, 'done');
});

test('waitForTtsFinish() resolves immediately again after playback has ended', async () => {
  const audio = await audioPromise;
  const result = await settleWithin(audio.waitForTtsFinish(), 50);
  assert.strictEqual(
    result,
    'resolved',
    'the finish signal must be reset after a clip ends — a leftover armed promise would delay the next wake-loop cycle',
  );
});
