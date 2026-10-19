/**
 * Playback-epoch cancellation tests (#endtrip) — run the REAL PcmCollector /
 * StreamingPcmPlayer / bumpPlaybackEpoch from lib/audio.ts against mocked
 * react-native / expo-av modules.
 *
 * What a regression here means:
 *  - a quip queued in the global serial playback queue at the moment the
 *    driver hits End Navigation would still play seconds later ("the voice
 *    keeps talking after End Trip" — hit twice in production).
 *  - or the inverse: audio created AFTER the bump (arrival/verdict quips)
 *    would be silently swallowed.
 *
 * Requires node's module mocking, so it is run via:
 *   node --experimental-test-module-mocks --import tsx --test <this file>
 * The wrapper in playbackEpoch.test.ts spawns that command, keeping the
 * standard `tsx --test tests/*.test.ts` runner working unchanged.
 */
import { test, mock } from 'node:test';
import assert from 'node:assert/strict';

// ── module mocks (must be registered before importing lib/audio) ─────────────

// Platform 'web' keeps playback on the data-URI path (no file writes) while
// still exercising the real serial queue + epoch check.
mock.module('react-native', {
  namedExports: {
    Platform: { OS: 'web', select: (o: any) => o.web ?? o.default },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
  },
});

/** One controller per Audio.Sound.createAsync call — tests decide when each
 *  fake sound "finishes" so they can hold the serial queue open. */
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

// ── fake Web Audio (for the web streaming stop test) ─────────────────────────

class FakeSource {
  onended: (() => void) | null = null;
  buffer: unknown = null;
  started = false;
  stopped = false;
  connect(): void {}
  start(_at?: number): void {
    this.started = true;
    webSources.push(this);
  }
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.onended?.();
  }
}
const webSources: FakeSource[] = [];

class FakeAudioContext {
  currentTime = 0;
  destination = {};
  async resume(): Promise<void> {}
  async close(): Promise<void> {}
  createBuffer(_ch: number, samples: number, rate: number) {
    return { duration: samples / rate, getChannelData: () => new Float32Array(samples) };
  }
  createBufferSource(): FakeSource {
    return new FakeSource();
  }
}
(globalThis as any).AudioContext = FakeAudioContext;

// No top-level await (tsx transforms this file to CJS); resolve inside tests.
const audioPromise = import('../lib/audio');

/** ~0.05s of silent PCM16 @24kHz, base64-encoded ("AAAA..." = zero bytes). */
const SILENT_B64 = 'A'.repeat(3200);

const waitFor = async (cond: () => boolean, ms = 5000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

test('play() job queued before bumpPlaybackEpoch() resolves interrupted WITHOUT playing; one created after the bump plays', async () => {
  const audio = await audioPromise;

  // Job 1: starts playing and holds the serial queue open.
  const c1 = new audio.PcmCollector();
  c1.add(SILENT_B64);
  const p1 = c1.play();
  await waitFor(() => sounds.length === 1);

  // Job 2: enqueued BEHIND job 1 — still waiting in the serial queue.
  const c2 = new audio.PcmCollector();
  c2.add(SILENT_B64);
  const p2 = c2.play();

  // End Navigation: bump the epoch while job 2 is still queued.
  audio.bumpPlaybackEpoch();

  // Let job 1 finish so the queue advances to job 2.
  sounds[0]!.finish();
  assert.strictEqual(await p1, 'done', 'in-flight job finishes normally');
  assert.strictEqual(
    await p2,
    'interrupted',
    'job enqueued before the epoch bump must be cancelled, not played',
  );
  assert.strictEqual(
    sounds.length,
    1,
    'cancelled job must never create a Sound — no audio may reach the speaker',
  );

  // Job 3: created AFTER the bump (e.g. arrival/verdict quip) — must play.
  const c3 = new audio.PcmCollector();
  c3.add(SILENT_B64);
  const p3 = c3.play();
  await waitFor(() => sounds.length === 2);
  sounds[1]!.finish();
  assert.strictEqual(await p3, 'done', 'audio created after the bump must play normally');
});

test('StreamingPcmPlayer queued behind an active job is also cancelled by the epoch bump', async () => {
  const audio = await audioPromise;
  const before = sounds.length;

  // Hold the queue open with a collector job.
  const c1 = new audio.PcmCollector();
  c1.add(SILENT_B64);
  const p1 = c1.play();
  await waitFor(() => sounds.length === before + 1);

  // Streaming player enqueued behind it, with data already buffered.
  const sp = new audio.StreamingPcmPlayer();
  const p2 = sp.play();
  sp.add(SILENT_B64);
  sp.end();

  audio.bumpPlaybackEpoch();
  sounds[before]!.finish();

  assert.strictEqual(await p1, 'done');
  assert.strictEqual(
    await p2,
    'interrupted',
    'queued streaming playback must be cancelled by the epoch bump',
  );
  assert.strictEqual(
    sounds.length,
    before + 1,
    'cancelled streaming job must never create a Sound',
  );
});

test('web streaming: stop() halts an ALREADY-SCHEDULED Web Audio source and resolves interrupted', async () => {
  const audio = await audioPromise;
  webSources.length = 0;

  const sp = new audio.StreamingPcmPlayer();
  const p = sp.play();
  // Enough buffered audio to pass the start threshold (0.5s @ 24kHz PCM16 =
  // 24000 bytes → 32000 base64 chars) so a Web Audio source gets scheduled.
  sp.add('A'.repeat(32000));
  await waitFor(() => webSources.length === 1);
  assert.strictEqual(webSources[0]!.started, true, 'a source must be scheduled and playing');
  assert.strictEqual(webSources[0]!.stopped, false);

  // End Navigation / barge-in: the scheduled source must be halted NOW —
  // clearing future buffered data alone would let this segment keep talking.
  sp.stop();

  assert.strictEqual(
    await p,
    'interrupted',
    'stopping mid-playback must resolve interrupted',
  );
  assert.strictEqual(
    webSources[0]!.stopped,
    true,
    'the already-scheduled Web Audio source must be stopped, not left to play out',
  );
});
