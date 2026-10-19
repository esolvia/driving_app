/**
 * Device-TTS barge-in regression coverage.
 *
 * streamSpeak can report unavailable before PCM playback starts. In that case
 * map.tsx waits for the companion cache, then uses Speech.speak instead. This
 * test mirrors that small lifecycle without importing map.tsx (which pulls in
 * native modules): the global interrupt target must cancel a deferred fallback,
 * stop an active fallback, settle it once, and never replay its line.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  registerSpeechInterruptTarget,
  offerBargeTranscript,
  __resetSpeechInterruptForTests,
} from '../lib/speechInterrupt';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

test.beforeEach(() => __resetSpeechInterruptForTests());

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/**
 * Miniature mirror of map.tsx's fallback branch:
 * - interrupt sets ttsCancelled, calls Speech.stop, and settles active fallback
 * - the cache-ready continuation checks ttsCancelled before Speech.speak
 * - settlement is idempotent, so a late native onDone cannot replay the line
 */
class DeviceTtsFallbackLine {
  readonly spoken: string[] = [];
  speechStopCalls = 0;
  releaseCalls = 0;
  replayCalls = 0;
  private ttsCancelled = false;
  private usedFallback = false;
  private interruptedLine: string;
  private fallbackInterrupt: (() => void) | null = null;
  private settled = false;
  private unregister: () => void;

  constructor(
    private readonly text: string,
    private readonly cacheReady: Promise<void>,
  ) {
    this.interruptedLine = text;
    this.unregister = registerSpeechInterruptTarget({
      getSpokenText: () => this.text,
      interrupt: () => {
        this.ttsCancelled = true;
        this.speechStopCalls += 1; // map.tsx: Speech.stop()
        this.fallbackInterrupt?.();
        this.interruptedLine = '';
      },
    });
  }

  start(): Promise<void> {
    this.usedFallback = true;
    return this.cacheReady.then(() => {
      if (this.ttsCancelled) {
        this.interruptedLine = '';
        this.release();
        return;
      }
      this.fallbackInterrupt = () => this.settleFallback();
      this.spoken.push(this.text); // map.tsx: Speech.speak(text, ...)
    });
  }

  nativeDone(): void {
    this.settleFallback();
  }

  private settleFallback(): void {
    if (this.settled) return;
    this.settled = true;
    this.release();
  }

  private release(): void {
    if (this.releaseCalls) return;
    this.releaseCalls += 1;
    // Mirror map.tsx's foreground replay safety net: device TTS owns its own
    // completion, so release must never replay its interrupted-line marker.
    if (!this.usedFallback && this.interruptedLine) {
      this.replayCalls += 1;
      this.spoken.push(this.interruptedLine);
    }
  }

  finish(): void {
    this.unregister();
  }
}

test('barge-in before device-TTS fallback starts cancels the deferred Speech.speak', async () => {
  // No grace window active at registration (notifyNavAudioStarted not called
  // here — the DeviceTtsFallbackLine mirror calls it inside start() before
  // Speech.speak). The strong command 'stop' therefore fires immediately.
  const cache = deferred();
  const line = new DeviceTtsFallbackLine('Turn left in 300 feet.', cache.promise);
  const start = line.start();

  assert.equal(offerBargeTranscript('stop'), true, 'driver speech must interrupt the fallback target');
  cache.resolve();
  await start;

  assert.deepEqual(line.spoken, [], 'ttsCancelled must block deferred Speech.speak');
  assert.equal(line.speechStopCalls, 1, 'interrupt must still call Speech.stop before fallback begins');
  assert.equal(line.releaseCalls, 1, 'cancelled fallback must release the speech channel');
  line.finish();
});

test('barge-in during device TTS stops it and late release never replays the line', async () => {
  // No grace window active (notifyNavAudioStarted not called in this mirror).
  // The strong command 'stop' therefore fires immediately on first offer.
  const line = new DeviceTtsFallbackLine('Take the next exit.', Promise.resolve());
  await line.start();
  assert.deepEqual(line.spoken, ['Take the next exit.'], 'device fallback should have started');

  assert.equal(offerBargeTranscript('stop'), true, 'driver speech must cut off active device TTS');
  assert.equal(line.speechStopCalls, 1, 'interrupt must call Speech.stop for device TTS');
  assert.equal(line.releaseCalls, 1, 'fallbackInterrupt must settle and release active device TTS');

  line.nativeDone(); // Native callbacks can arrive late after Speech.stop().
  assert.deepEqual(line.spoken, ['Take the next exit.'], 'late onDone/release must not replay the interrupted line');
  assert.equal(line.replayCalls, 0, 'interrupted device TTS must never be replayed');
  assert.equal(line.releaseCalls, 1, 'late onDone must not release a second time');
  line.finish();
});

test('map.tsx keeps the device-TTS barge-in interrupt wiring intact', () => {
  const speakStart = mapSrc.indexOf('const speak = useCallback(');
  assert.ok(speakStart !== -1, 'speak() must exist');
  const interruptStart = mapSrc.indexOf('interrupt: () => {', speakStart);
  const interruptEnd = mapSrc.indexOf('},\n      });', interruptStart);
  assert.ok(interruptStart !== -1 && interruptEnd !== -1, 'speak() interrupt handler must exist');
  const interruptBody = mapSrc.slice(interruptStart, interruptEnd);

  assert.ok(interruptBody.includes('ttsCancelled = true'), 'interrupt must cancel a deferred fallback');
  assert.ok(interruptBody.includes('Speech.stop()'), 'interrupt must stop active device TTS');
  assert.ok(interruptBody.includes('fallbackInterrupt?.()'), 'interrupt must settle the active fallback gate');
  assert.ok(
    /if \(ttsCancelled \|\| speakGen !== navSpeakGenRef\.current\) \{[\s\S]{0,300}resolve\(\);/.test(mapSrc),
    'the fallback continuation must resolve without Speech.speak after cancellation',
  );
});

test('map.tsx arms nav grace from playbackScheduled (not playbackModeSet) so WAV-write + silence padding are excluded', () => {
  // The grace window must arm at sound.playAsync() time — after the WAV write,
  // createAsync, and the 150ms leading-silence prepend — not at setAudioModeAsync
  // (playbackModeSet), which can fire 200ms+ before the first audible syllable.
  // Source-pattern test: verify the call site in speak() uses playbackScheduled.
  const speakStart = mapSrc.indexOf('const speak = useCallback(');
  assert.ok(speakStart !== -1, 'speak() must exist in map.tsx');

  // Must use playbackScheduled (audio hardware scheduling point).
  const scheduledIdx = mapSrc.indexOf('player.playbackScheduled.then', speakStart);
  assert.ok(scheduledIdx !== -1, 'speak() must arm grace window via player.playbackScheduled.then()');

  // Must NOT arm via playbackModeSet inside speak() — that fires at setAudioModeAsync,
  // before the WAV write + createAsync + 150ms silence that precede first audio.
  const modeSetWindow = mapSrc.slice(speakStart, speakStart + 3000);
  const graceModeSet = /player\.playbackModeSet\.then[\s\S]{0,200}notifyNavAudioStarted/.test(modeSetWindow);
  assert.ok(!graceModeSet, 'speak() must NOT arm grace window from playbackModeSet.then() — that fires too early');

  // Must still arm grace window in the Speech.speak device-TTS fallback path.
  const speechSpeakIdx = mapSrc.indexOf('Speech.speak(text,', speakStart);
  assert.ok(speechSpeakIdx !== -1, 'speak() must have a Speech.speak fallback path');
  const fallbackWindow = mapSrc.slice(scheduledIdx, speechSpeakIdx + 200);
  assert.ok(
    fallbackWindow.includes('notifyNavAudioStarted'),
    'speak() must call notifyNavAudioStarted in both PCM and device-TTS fallback paths',
  );
});