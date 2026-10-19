/**
 * Audio helpers: assemble streamed base64 pcm16 (24kHz mono) chunks into a
 * playable WAV, play it with expo-av, and record microphone input.
 */
import { AppState, AppStateStatus, Platform } from 'react-native';
import { Audio } from 'expo-av';
import * as FileSystem from 'expo-file-system/legacy';
import { micHeld, reassertMicSession } from './micHold';
import { voiceDebugLog, voiceTurnTimingMark } from './voiceDebug';
import {
  STREAM_MIN_SEGMENT_BYTES,
  StreamingPcmBuffer,
} from './streamingPcmBuffer';

const SAMPLE_RATE = 24000;

// ---------- base64 ----------

const B64_CHARS =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LOOKUP: Record<string, number> = {};
for (let i = 0; i < B64_CHARS.length; i++) {
  B64_LOOKUP[B64_CHARS[i]!] = i;
}

export function base64Decode(b64: string): Uint8Array {
  const clean = b64.replace(/[^A-Za-z0-9+/]/g, '');
  const len = Math.floor((clean.length * 3) / 4);
  const bytes = new Uint8Array(len);
  let p = 0;
  for (let i = 0; i + 3 < clean.length || i + 1 < clean.length; i += 4) {
    const a = B64_LOOKUP[clean[i]!] ?? 0;
    const b = B64_LOOKUP[clean[i + 1]!] ?? 0;
    const c = clean[i + 2] !== undefined ? (B64_LOOKUP[clean[i + 2]!] ?? 0) : -1;
    const d = clean[i + 3] !== undefined ? (B64_LOOKUP[clean[i + 3]!] ?? 0) : -1;
    bytes[p++] = (a << 2) | (b >> 4);
    if (c >= 0 && p < len) bytes[p++] = ((b & 15) << 4) | (c >> 2);
    if (d >= 0 && p < len) bytes[p++] = ((c & 3) << 6) | d;
  }
  return bytes.subarray(0, p);
}

export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : NaN;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : NaN;
    out += B64_CHARS[a >> 2];
    out += B64_CHARS[((a & 3) << 4) | (Number.isNaN(b) ? 0 : b >> 4)];
    out += Number.isNaN(b) ? '=' : B64_CHARS[((b & 15) << 2) | (Number.isNaN(c) ? 0 : c >> 6)];
    out += Number.isNaN(c) ? '=' : B64_CHARS[c & 63];
  }
  return out;
}

/**
 * Resolves immediately when no TTS is playing, or when the current TTS clip
 * finishes. The wake loop awaits this instead of a fixed backoff so it resumes
 * within ~100ms of the audio session being released.
 */
let _ttsFinishPromise: Promise<void> = Promise.resolve();
/** Serializes all PcmCollector playback — overlapping sounds cause static. */
let _playSerial: Promise<unknown> = Promise.resolve();
/**
 * Playback epoch (#endtrip): bumping it cancels every job still WAITING in the
 * serial queue — stopping the active player alone can't reach jobs queued
 * behind it. Audio created after the bump (arrival/verdict quips) plays fine.
 */
let _playEpoch = 0;
export function bumpPlaybackEpoch(): void {
  _playEpoch++;
}
/** Hard cap on a single playback job — a hung native call must not wedge the queue. */
const PLAY_WATCHDOG_MS = 45000;

// Locked-phone navigation (#bg-nav): while a drive is active, backgrounding
// must NOT interrupt playback — iOS keeps the audio session alive (UIBackgroundModes
// audio + staysActiveInBackground) so callouts speak with the screen locked.
let _backgroundPlaybackAllowed = false;
export function setBackgroundPlaybackAllowed(v: boolean): void {
  _backgroundPlaybackAllowed = v;
}
function wavFromPcm16(pcm: Uint8Array): Uint8Array {
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length);
  out.set(new Uint8Array(header), 0);
  out.set(pcm, 44);
  return out;
}

/**
 * Collects base64 PCM16 (mono, 24 kHz) audio chunks and plays them when
 * finished. The server streams exactly ONE audio format — raw PCM16 from Murf
 * Falcon 2 — so there is no byte-sniffing or format guessing here. (The old
 * MP3 sniffer misread Murf's near-silence PCM onset bytes 0xFF 0xFF as an MP3
 * sync frame, which is exactly the static-producing guesswork this replaces.)
 */
export class PcmCollector {
  private chunks: Uint8Array[] = [];
  /** Barge-in (#barge-everywhere): set when the driver interrupts playback. */
  private stopRequested = false;
  private stopFn: (() => void) | null = null;

  add(b64: string): void {
    if (this.stopRequested) return; // single-stop contract: discard late chunks
    this.chunks.push(base64Decode(b64));
  }

  /** Hard-stop playback (or prevent it starting). Safe to call anytime.
   *  Idempotent — repeated calls (multiple interrupt paths firing for the
   *  same line) must not re-run stop side effects (#single-stop). */
  stop(): void {
    if (this.stopRequested) return;
    this.stopRequested = true;
    this.stopFn?.();
  }

  get isEmpty(): boolean {
    return this.chunks.length === 0;
  }

  private assemble(): Uint8Array {
    const total = this.chunks.reduce((n, c) => n + c.length, 0);
    const buf = new Uint8Array(total);
    let p = 0;
    for (const c of this.chunks) {
      buf.set(c, p);
      p += c.length;
    }
    // Memory (#cost-performance): the chunk list is a full extra copy of the
    // clip — release it as soon as the contiguous buffer exists so peak
    // memory during playback prep is one copy lower.
    this.chunks = [];
    return buf;
  }

  /**
   * Play assembled audio and return a Promise that resolves when the audio
   * actually finishes playing — not after a guessed timer (#18 fix: free the
   * mic on time). Falls back to a generous timer if the playback status event
   * never fires (e.g. very short clips on web).
   *
   * Always PCM16 @ 24 kHz: wraps the assembled bytes in a WAV header.
   *
   * Returns 'interrupted' when the app goes to background mid-playback so the
   * caller can re-queue the line for when the app returns to the foreground.
   * Returns 'done' when the audio finishes normally.
   */
  async play(): Promise<'done' | 'interrupted'> {
    // Global serialization: never let two collectors play at once. Overlapping
    // Sound instances fight for the audio session and come out as bursts of
    // static/garbled audio (route quips + voice replies can race).
    //
    // Watchdog: playNow is raced against a hard cap so a hung native call
    // (file write, setAudioModeAsync, createAsync) can never wedge the queue
    // and silence all future audio. On timeout or throw, the TTS-finish
    // signal is released so the wake loop doesn't wait forever either.
    const epochAtEnqueue = _playEpoch;
    const run = _playSerial.then(async (): Promise<'done' | 'interrupted'> => {
      if (epochAtEnqueue !== _playEpoch) return 'interrupted'; // cancelled while queued (#endtrip)
      try {
        return await Promise.race([
          this.playNow(),
          new Promise<'done'>((resolve) =>
            setTimeout(() => resolve('done'), PLAY_WATCHDOG_MS),
          ),
        ]);
      } finally {
        // Belt-and-braces: if playNow bailed before finish() ran, release the
        // wake loop's TTS-finish wait.
        const res = _ttsFinishResolve;
        _ttsFinishResolve = null;
        _ttsFinishPromise = Promise.resolve();
        res?.();
      }
    });
    _playSerial = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async playNow(): Promise<'done' | 'interrupted'> {
    if (this.isEmpty) return 'done';
    if (this.stopRequested) return 'interrupted';

    // Arm the TTS finish signal before touching the audio session so the wake
    // loop can await it as soon as it detects a conflict.
    _ttsFinishPromise = new Promise<void>((res) => {
      _ttsFinishResolve = res;
    });

    const raw = this.assemble();
    // Known format: raw PCM16 mono @ 24 kHz — wrap in a WAV header, no sniffing.
    const audio = wavFromPcm16(raw);
    const mimeType = 'audio/wav';
    const ext = 'wav';

    let uri: string;
    if (Platform.OS === 'web') {
      uri = `data:${mimeType};base64,${base64Encode(audio)}`;
    } else {
      uri = `${FileSystem.cacheDirectory}rage-${Date.now()}.${ext}`;
      await FileSystem.writeAsStringAsync(uri, base64Encode(audio), {
        encoding: FileSystem.EncodingType.Base64,
      });
    }
    await serializeModeChange(() =>
      Audio.setAudioModeAsync({
        playsInSilentModeIOS: true,
        // Nav speech must keep playing when the screen locks mid-drive
        // (paired with the iOS "audio" background mode) (#screen-off-nav).
        staysActiveInBackground: true,
        // Never flip to playback-only while a recognizer is listening — that
        // makes barge-in deaf exactly while she speaks (#barge-everywhere).
        allowsRecordingIOS: micHeld(),
      }),
    );
    // expo-av replaced the session category options — restore the live
    // recognizer's defaultToSpeaker/voiceChat config (quiet-earpiece fix).
    if (micHeld()) reassertMicSession();
    if (this.stopRequested) return 'interrupted'; // stopped while configuring
    const { sound } = await Audio.Sound.createAsync({ uri }, { shouldPlay: true });
    // stop() may have landed while the sound was loading — before stopFn was
    // assigned below. Without this check the clip would play to its natural
    // end after a barge-in ("she keeps talking after I cut her off").
    if (this.stopRequested) {
      sound.stopAsync().catch(() => {});
      sound.unloadAsync().catch(() => {});
      const res = _ttsFinishResolve;
      _ttsFinishResolve = null;
      _ttsFinishPromise = Promise.resolve();
      res?.();
      return 'interrupted';
    }
    // Safety-net duration: PCM16 mono, so the exact duration is known from size.
    const estimatedMs = Math.min(30000, 500 + (raw.length / (SAMPLE_RATE * 2)) * 1000);
    const result = await new Promise<'done' | 'interrupted'>((resolve) => {
      let resolved = false;
      let appStateSub: ReturnType<typeof AppState.addEventListener> | null = null;
      let timeoutId: ReturnType<typeof setTimeout> | null = null;

      const finish = (outcome: 'done' | 'interrupted') => {
        if (resolved) return;
        resolved = true;
        if (timeoutId !== null) clearTimeout(timeoutId);
        appStateSub?.remove();
        appStateSub = null;
        sound.unloadAsync().catch(() => {});
        // Signal the wake loop that the audio session is being released so it
        // can re-enter recording mode immediately instead of waiting out a fixed
        // backoff timer.
        const res = _ttsFinishResolve;
        _ttsFinishResolve = null;
        _ttsFinishPromise = Promise.resolve();
        res?.();
        resolve(outcome);
      };

      // Barge-in: stop() during playback halts the sound immediately.
      this.stopFn = () => {
        sound.stopAsync().catch(() => {});
        finish('interrupted');
      };

      sound.setOnPlaybackStatusUpdate((status) => {
        if (status.isLoaded && status.didJustFinish) {
          if (Platform.OS === 'web') {
            // On web, some browsers fire didJustFinish slightly before the
            // audio decoder actually outputs its last samples — especially on
            // clips shorter than ~200ms.  A short post-finish pause ensures
            // playback has truly ended before we release the mic.
            setTimeout(() => finish('done'), 80);
          } else {
            finish('done');
          }
        }
      });

      // Detect app going to background mid-playback (phone calls, notifications,
      // home button press). Native only — web has no AppState events.
      if (Platform.OS !== 'web') {
        appStateSub = AppState.addEventListener(
          'change',
          (nextState: AppStateStatus) => {
            // Only a true backgrounding counts. iOS fires 'inactive' for
            // transient overlays (Control Center / volume pull-down, app
            // switcher swipe, incoming-call banner) while audio keeps
            // playing — unloading the sound there cut lines off mid-word
            // with an audible pop and triggered a spurious replay loop.
            // If a real backgrounding follows, 'background' fires next and
            // we catch it then.
            if (nextState === 'background' && !_backgroundPlaybackAllowed) {
              finish('interrupted');
            }
            // Phone-call / Siri interruption during a drive: when background
            // playback IS allowed the handler above is a no-op, but iOS
            // suspends the AVAudioSession and never fires didJustFinish —
            // leaving the serializer busy until the safety-net timer.
            // When the call ends and the app returns to active, poll the
            // actual sound state and release the serializer immediately if
            // playback is no longer running.
            if (nextState === 'active' && _backgroundPlaybackAllowed) {
              sound.getStatusAsync().then((status) => {
                if (!status.isLoaded || !status.isPlaying) {
                  finish('interrupted');
                }
              }).catch(() => finish('interrupted'));
            }
          },
        );
      }

      // Safety-net: on web enforce a minimum 300ms floor so very short clips
      // (where estimatedMs would be near zero) still get a generous window.
      const safetyNetMs =
        Platform.OS === 'web'
          ? Math.max(300, estimatedMs) + 500
          : estimatedMs + 500;
      timeoutId = setTimeout(() => finish('done'), safetyNetMs);
    });
    return result;
  }
}

// ---------- streaming playback ----------

/** Start playing once ~0.35s of audio has buffered (PCM16 mono @ 24kHz).
 *  History: 0.5s → 0.35s → 0.25s (#reply-latency), then back to 0.35s after
 *  drivers reported a stutter on her FIRST words: a 0.25s first segment left
 *  no headroom for the second segment's load, so slow first chunks produced
 *  an audible hiccup right at the start of every reply. 0.35s costs ~100ms
 *  of latency but gives the double-buffer a head start. Underruns are logged
 *  ("stream underrun: waited Nms") — tune with those, not by feel. */
/** Don't play a mid-stream segment shorter than ~1.2s. History: 0.25s →
 *  0.6s → 1.2s (all anti-underrun/anti-chop): when chunks trickle in barely
 *  faster than playback, a small minimum produced a run of tiny segments,
 *  each with its own Sound load + boundary — audible as choppy speech. The
 *  chop clustered at the START of every line (field report: "stutters when
 *  she starts to speak") because the 0.35s first segment was followed by
 *  several 0.6s ones before the buffer caught up; by mid-line takeSegment
 *  drains a large buffer and boundaries vanish. 1.2s halves the early
 *  boundary count; time-to-first-word is untouched because playback start
 *  is gated by STREAM_START_BYTES, not this. Tune with the "stream
 *  underrun" voice-debug logs, not by feel. */
/**
 * Plays streamed base64 PCM16 chunks progressively: playback starts as soon
 * as ~0.5s of audio has arrived (or the stream ends), instead of waiting for
 * the whole clip to download. Mid-stream segment boundaries are cut at
 * near-silent samples to avoid clicks; on web, segments are scheduled
 * gaplessly via Web Audio.
 *
 * Contract (mirrors PcmCollector.play):
 * - Serialized through the same global queue — never overlaps other playback.
 * - Arms the TTS-finish signal at start and releases it only after the LAST
 *   segment finishes, so the wake loop re-arms correctly.
 * - Returns 'interrupted' when the app backgrounds mid-playback (native).
 * - Guarded by the same watchdog so a hung native call can't wedge the queue.
 *
 * Usage: const p = new StreamingPcmPlayer(); const done = p.play();
 * feed p.add(b64) as chunks arrive; call p.end() when the stream settles
 * (success OR failure — end() is what lets play() resolve); await done.
 */
export class StreamingPcmPlayer {
  private buffer = new StreamingPcmBuffer();
  private started = false;
  /** Set by stop() — abandon remaining audio ASAP (driver barge-in). */
  private stopRequested = false;
  /** Sound currently playing on native, so stop() can halt it mid-segment. */
  private activeSound: Audio.Sound | null = null;
  /** Resolver for the segment currently being awaited — stop() calls it so a
   *  barge-in never waits out the per-segment safety timer. */
  private segmentAbort: (() => void) | null = null;
  /** Web Audio sources currently scheduled/playing — stop() must halt them
   *  too; clearing buffered data alone lets an already-scheduled segment keep
   *  talking after End Navigation (#endtrip). */
  private webSources = new Set<{ stop(): void }>();

  /** Set only when real audio is about to play (non-empty stream past the
   *  start threshold) — NOT when play() is merely called. */
  private audible = false;

  /** Resolver for playbackModeSet — declared BEFORE the promise field so the
   *  executor's assignment isn't clobbered by initializer order. */
  private modeSetResolve: (() => void) | null = null;
  /**
   * Readiness signal (#barge-in): resolves once this player's playback audio
   * mode has actually been set (native), or web playback is about to start —
   * i.e. the point after which no further session mode change will come from
   * this player. A concurrent recognizer must be started only AFTER this,
   * so its echo-cancelled voice-chat session is the one that sticks; a timer
   * is not a synchronization mechanism (slow chunks or a blocked global
   * playback queue can delay the mode set arbitrarily). Also resolves when
   * play() finishes without audio (empty stream, stop before start,
   * watchdog), so waiters can never hang.
   */
  readonly playbackModeSet: Promise<void> = new Promise<void>((res) => {
    this.modeSetResolve = res;
  });

  private signalModeSet(): void {
    const r = this.modeSetResolve;
    this.modeSetResolve = null;
    r?.();
  }

  /** Resolver for playbackScheduled — declared before its promise field. */
  private playbackScheduledResolve: (() => void) | null = null;
  /**
   * Audio-scheduling signal: resolves at the closest measurable point to the
   * first audible sample — right after sound.playAsync() on native (first
   * segment) or after src.start() on Web Audio (first source).
   *
   * This is intentionally LATER than playbackModeSet (which fires at
   * setAudioModeAsync, before the WAV write + createAsync + 150ms leading-
   * silence padding).  Nav-callout grace window (BARGE_GRACE_MS) must arm
   * here, not at playbackModeSet, so the full 500ms is available from the
   * first perceptible syllable.
   *
   * Always resolves — play() finally fires it for empty/stopped/watchdog
   * paths so waiters never hang.  Idempotent: repeated signalPlaybackScheduled
   * calls are safe (only the first fires).
   */
  readonly playbackScheduled: Promise<void> = new Promise<void>((res) => {
    this.playbackScheduledResolve = res;
  });

  private signalPlaybackScheduled(): void {
    const r = this.playbackScheduledResolve;
    this.playbackScheduledResolve = null;
    r?.();
  }

  /** True once audible playback has begun — callers use this to skip the
   *  device-TTS fallback so streamed PCM and Speech.speak never overlap.
   *  Deliberately NOT `started` (which flips synchronously on play()): an
   *  empty/failed stream must still allow the device-TTS fallback. */
  get hasStarted(): boolean {
    return this.audible;
  }

  add(b64: string): void {
    if (this.stopRequested) return; // barge-in: discard late chunks
    this.buffer.add(base64Decode(b64));
  }

  /** Signal that no more chunks will arrive. Safe to call multiple times. */
  end(): void {
    this.buffer.end();
  }

  /**
   * Hard-stop playback NOW (#barge-in): drops all buffered audio, halts the
   * segment currently playing, and lets play() resolve 'interrupted'. Chunks
   * add()ed after stop() are discarded. Safe to call at any time, including
   * before playback started or after it finished.
   */
  stop(): void {
    // Single-stop contract: irreversible; repeated calls are no-ops so
    // racing interrupt paths can't re-run stop churn (audible stutter).
    if (this.stopRequested) return;
    voiceDebugLog(`player stop: buffered=${this.buffer.byteLength}b`);
    this.stopRequested = true;
    this.buffer.clear();
    // Wake the segment prefetcher so it re-checks stopRequested.
    this.activeSound?.stopAsync().catch(() => {});
    // Resolve the in-flight segment wait NOW — otherwise a stop landing
    // while a sound loads waits out the safety timer and wedges the queue.
    this.segmentAbort?.();
    // Web: halt every scheduled Web Audio source NOW — they play on the
    // AudioContext timeline and would otherwise run to their natural end
    // ("voice keeps talking after End Trip", #endtrip).
    for (const s of this.webSources) {
      try {
        s.stop();
      } catch {
        /* already ended */
      }
    }
    this.webSources.clear();
  }

  get isEmpty(): boolean {
    return this.buffer.isEmpty;
  }

  private async waitFor(cond: () => boolean): Promise<void> {
    await this.buffer.waitFor(cond);
  }

  /** Drain the buffer into one contiguous byte array. */
  private drain(): Uint8Array {
    return this.buffer.drain();
  }

  /**
   * Take the next playable segment, or null when the caller should wait for
   * more data. Mid-stream, the tail is cut at a quiet sample and the
   * remainder is pushed back so the next segment starts click-free.
   */
  private takeSegment(): Uint8Array | null {
    return this.buffer.takeSegment();
  }

  /**
   * Start (serialized) playback. Call once, immediately after construction —
   * it waits internally for the first chunks. Resolves after the last
   * segment finishes (or 'interrupted' on backgrounding).
   */
  play(): Promise<'done' | 'interrupted'> {
    if (this.started) return Promise.resolve('done');
    this.started = true;
    const epochAtEnqueue = _playEpoch;
    const run = _playSerial.then(async (): Promise<'done' | 'interrupted'> => {
      if (epochAtEnqueue !== _playEpoch) return 'interrupted'; // cancelled while queued (#endtrip)
      try {
        return await Promise.race([
          this.playNow(),
          new Promise<'done'>((resolve) =>
            setTimeout(() => resolve('done'), PLAY_WATCHDOG_MS),
          ),
        ]);
      } finally {
        // Playback is over one way or another — release any readiness waiter
        // (covers empty streams, pre-start stop and the watchdog path).
        this.signalModeSet();
        // Ensure playbackScheduled resolves even when no audio was ever
        // scheduled (empty stream, stopped before start, watchdog): callers
        // must never hang waiting for it.
        this.signalPlaybackScheduled();
        const res = _ttsFinishResolve;
        _ttsFinishResolve = null;
        _ttsFinishPromise = Promise.resolve();
        res?.();
      }
    });
    _playSerial = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async playNow(): Promise<'done' | 'interrupted'> {
    // Wait until we have enough to start, or the stream already ended.
    await this.buffer.waitForStart();
    if (this.stopRequested) return 'interrupted'; // stopped before start (barge-in)
    if (this.buffer.isEmpty) return 'done'; // fallback path / empty stream
    this.audible = true; // real audio from here on — fallback must not layer on top
    voiceTurnTimingMark('audible'); // #reply-latency: playback is starting NOW

    // Arm the TTS finish signal before touching the audio session.
    _ttsFinishPromise = new Promise<void>((res) => {
      _ttsFinishResolve = res;
    });

    if (Platform.OS === 'web') {
      this.signalModeSet(); // web: no session mode — ready immediately
      return this.playNowWeb();
    }

    await serializeModeChange(() =>
      Audio.setAudioModeAsync({
        playsInSilentModeIOS: true,
        // Keep speaking when the screen locks mid-drive (#screen-off-nav).
        staysActiveInBackground: true,
        // Keep the mic available while a recognizer is live so the driver
        // can interrupt playback by talking (#barge-everywhere).
        allowsRecordingIOS: micHeld(),
      }),
    );
    // Restore recognizer speaker routing (see micHold.ts).
    if (micHeld()) reassertMicSession();
    // The playback mode is now set — from here on this player will not touch
    // the audio session mode again, so the barge-in recognizer may start.
    this.signalModeSet();

    let interrupted = false;
    let currentSound: Audio.Sound | null = null;
    // Prefetched-but-unplayed segment Sound — must be unloaded on any exit
    // path (stop/barge-in/backgrounding) or repeated barge-ins leak native
    // audio resources.
    let pending: Promise<{ sound: Audio.Sound; segLen: number } | null> | null =
      null;
    // One listener for the whole clip: only a true backgrounding counts (see
    // PcmCollector.playNow for why 'inactive' is deliberately ignored).
    const appStateSub = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        if (nextState === 'background' && !_backgroundPlaybackAllowed) {
          interrupted = true;
          currentSound?.stopAsync().catch(() => {});
          this.buffer.wake();
        }
        // Phone-call / Siri interruption during a drive: when background
        // playback IS allowed, the handler above is a no-op — but iOS
        // suspends the AVAudioSession and the current segment's Sound goes
        // silent without ever firing didJustFinish.  The segment loop is
        // blocked inside `await new Promise<void>` waiting for segmentAbort
        // or the safety-net timer — neither fires while iOS holds the
        // session.  Poll on foreground return; if the sound is no longer
        // playing, mark interrupted, call segmentAbort to immediately
        // resolve the in-flight segment promise (so the loop exits without
        // waiting out the per-segment safety timer), and wake the buffer to
        // unblock the segment feeder.
        if (nextState === 'active' && _backgroundPlaybackAllowed) {
          const snap = currentSound;
          // Guard: only abort if snap is STILL the active segment when the
          // async status response arrives.  If the segment finished naturally
          // between the snapshot and the callback (currentSound was set to
          // null and then a new segment started), aborting via segmentAbort
          // would cut off the newly-started segment, not the killed one.
          const abortSegment = () => {
            if (currentSound !== snap) return; // stale snapshot — segment already turned over
            interrupted = true;
            this.segmentAbort?.();
            this.buffer.wake();
          };
          if (snap) {
            snap.getStatusAsync().then((status) => {
              if (!status.isLoaded || !status.isPlaying) abortSegment();
            }).catch(() => abortSegment());
          }
        }
      },
    );
    try {
      // Double-buffered segments (#convo-stutter): while one segment plays,
      // the NEXT segment's WAV is already written to disk and loaded into a
      // Sound, so a segment boundary no longer pauses for a filesystem write
      // + Sound load — the main cause of mid-sentence stutter on device.
      let firstSegment = true;
      const takeNextSegment = async (): Promise<Uint8Array | null> => {
        while (!interrupted && !this.stopRequested) {
          const seg = this.takeSegment();
          if (seg) return seg;
          if (this.buffer.ended && this.buffer.isEmpty) return null;
          // Instrumentation (#voice-debug): a long wait here means chunks are
          // arriving slower than playback (buffer underrun) — the proof for
          // choppiness lands in the voice-debug overlay, not a guess.
          const waitStart = Date.now();
          await this.waitFor(
            () =>
              this.buffer.ended ||
              this.stopRequested ||
              this.buffer.byteLength >= STREAM_MIN_SEGMENT_BYTES ||
              interrupted,
          );
          const waitedMs = Date.now() - waitStart;
          if (waitedMs > 250 && !this.stopRequested && !interrupted) {
            voiceDebugLog(`stream underrun: waited ${waitedMs}ms for audio`);
          }
        }
        return null;
      };
      const prepareNext = async (): Promise<{
        sound: Audio.Sound;
        segLen: number;
      } | null> => {
        const seg = await takeNextSegment();
        if (!seg) return null;
        // First-syllable stutter fix: the device audio session is still
        // ramping up when the first segment starts, which clips/garbles the
        // opening ~100ms of speech. Prepend a short block of silence so the
        // ramp happens over silence, not over the first syllable.
        let pcm = seg;
        if (firstSegment) {
          firstSegment = false;
          const silence = new Uint8Array(
            Math.floor((SAMPLE_RATE * 2 * 150) / 1000 / 2) * 2, // 150ms, even
          );
          const padded = new Uint8Array(silence.length + seg.length);
          padded.set(silence, 0);
          padded.set(seg, silence.length);
          pcm = padded;
        }
        const wav = wavFromPcm16(pcm);
        const uri = `${FileSystem.cacheDirectory}rage-${Date.now()}-${Math.floor(Math.random() * 1e6)}.wav`;
        await FileSystem.writeAsStringAsync(uri, base64Encode(wav), {
          encoding: FileSystem.EncodingType.Base64,
        });
        const { sound } = await Audio.Sound.createAsync(
          { uri },
          { shouldPlay: false },
        );
        return { sound, segLen: seg.length };
      };
      pending = prepareNext();
      while (!interrupted && !this.stopRequested) {
        const prepared = await pending.catch(() => null);
        if (!prepared) break;
        if (interrupted || this.stopRequested) {
          prepared.sound.unloadAsync().catch(() => {});
          break;
        }
        const { sound, segLen } = prepared;
        currentSound = sound;
        this.activeSound = sound;
        // Kick off preparing the following segment while this one plays.
        pending = prepareNext();
        await sound.playAsync().catch(() => {});
        // Native: first segment is now submitted to the audio hardware.
        // Idempotent — only the very first call fires playbackScheduled.
        this.signalPlaybackScheduled();
        if (this.stopRequested) sound.stopAsync().catch(() => {});
        const estimatedMs = Math.min(
          30000,
          500 + (segLen / (SAMPLE_RATE * 2)) * 1000,
        );
        await new Promise<void>((resolve) => {
          let resolved = false;
          const finish = () => {
            if (resolved) return;
            resolved = true;
            this.segmentAbort = null;
            clearTimeout(timeoutId);
            sound.stopAsync().catch(() => {});
            sound.unloadAsync().catch(() => {});
            resolve();
          };
          this.segmentAbort = finish;
          sound.setOnPlaybackStatusUpdate((status) => {
            if (status.isLoaded && status.didJustFinish) finish();
            // stopAsync (interruption or barge-in stop()) doesn't fire
            // didJustFinish; catch the stopped state so we don't wait out
            // the safety timer.
            if (
              status.isLoaded &&
              !status.isPlaying &&
              (interrupted || this.stopRequested)
            )
              finish();
          });
          const timeoutId = setTimeout(finish, estimatedMs + 500);
          // stop()/backgrounding may have landed while the sound was still
          // loading — the status listener above was not installed yet, so
          // check explicitly instead of waiting for the safety timer.
          if (interrupted || this.stopRequested) finish();
        });
        currentSound = null;
        this.activeSound = null;
      }
    } finally {
      appStateSub.remove();
      this.activeSound = null;
      // Unload any prefetched-but-unplayed Sound — including one whose
      // prepare completes AFTER this teardown (the then fires whenever the
      // promise settles). Double-unload of an already-played sound is a
      // harmless no-op.
      pending
        ?.then((p) => p?.sound.unloadAsync().catch(() => {}))
        .catch(() => {});
    }
    return interrupted || this.stopRequested ? 'interrupted' : 'done';
  }

  /**
   * Web: schedule PCM segments back-to-back on an AudioContext timeline —
   * sample-accurate, so consecutive segments are truly gapless.
   */
  private async playNowWeb(): Promise<'done' | 'interrupted'> {
    const AC =
      (globalThis as { AudioContext?: typeof AudioContext; webkitAudioContext?: typeof AudioContext })
        .AudioContext ??
      (globalThis as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) {
      // No Web Audio — degrade to collect-then-play via a PcmCollector-style
      // single WAV data URI once the stream ends.
      await this.waitFor(() => this.buffer.ended);
      const all = this.drain();
      if (all.length === 0) return 'done';
      const fallback = new PcmCollector();
      fallback['chunks'].push(all);
      return fallback['playNow']();
    }
    const ctx = new AC();
    try {
      await ctx.resume().catch(() => {});
      let nextTime = ctx.currentTime + 0.05;
      let lastEnded: Promise<void> = Promise.resolve();
      for (;;) {
        if (this.stopRequested) break; // barge-in / End Navigation (#endtrip)
        if (this.buffer.isEmpty) {
          if (this.buffer.ended) break;
          await this.waitFor(() => this.buffer.byteLength > 0 || this.buffer.ended);
          continue;
        }
        // Take everything buffered — Web Audio boundaries are gapless, so no
        // quiet-cut needed; just keep sample alignment.
        const raw = this.drain();
        const usable = raw.length - (raw.length % 2);
        if (usable === 0) continue;
        const samples = usable / 2;
        const buf = ctx.createBuffer(1, samples, SAMPLE_RATE);
        const ch = buf.getChannelData(0);
        for (let i = 0; i < samples; i++) {
          let v = raw[i * 2]! | (raw[i * 2 + 1]! << 8);
          if (v >= 0x8000) v -= 0x10000;
          ch[i] = v / 32768;
        }
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        const startAt = Math.max(ctx.currentTime, nextTime);
        nextTime = startAt + buf.duration;
        this.webSources.add(src);
        lastEnded = new Promise<void>((resolve) => {
          src.onended = () => {
            this.webSources.delete(src);
            resolve();
          };
          // Safety net per source in case onended never fires.
          setTimeout(resolve, (nextTime - ctx.currentTime) * 1000 + 1000);
          src.start(startAt);
          // Web: first source is now scheduled on the AudioContext timeline.
          // Idempotent — only the very first call fires playbackScheduled.
          this.signalPlaybackScheduled();
        });
        // stop() may have landed while this segment was being built — halt
        // the source we just scheduled rather than letting it play out.
        if (this.stopRequested) {
          try {
            src.stop();
          } catch {
            /* already ended */
          }
          this.webSources.delete(src);
          break;
        }
        if (!this.buffer.ended) {
          await this.waitFor(() => this.buffer.byteLength > 0 || this.buffer.ended);
        }
      }
      await lastEnded;
      if (!this.stopRequested) {
        // Small post-finish pause (mirrors PcmCollector's web behavior) so the
        // mic never re-opens over the decoder's final samples.
        await new Promise((r) => setTimeout(r, 80));
      }
    } finally {
      this.webSources.clear();
      ctx.close().catch(() => {});
    }
    return this.stopRequested ? 'interrupted' : 'done';
  }
}

// ---------- recording ----------

/** Whether mic permission is currently granted (never throws). */
export async function getMicPermissionGranted(): Promise<boolean> {
  try {
    const p = await Audio.getPermissionsAsync();
    return !!p.granted;
  } catch {
    return false;
  }
}

/** Request mic permission (shows the system dialog when possible); never throws. */
export async function requestMicPermission(): Promise<boolean> {
  try {
    const p = await Audio.requestPermissionsAsync();
    return !!p.granted;
  } catch {
    return false;
  }
}

export async function startRecording(opts?: {
  metering?: boolean;
}): Promise<Audio.Recording | null> {
  const perm = await Audio.requestPermissionsAsync();
  if (!perm.granted) return null;
  await Audio.setAudioModeAsync({
    allowsRecordingIOS: true,
    playsInSilentModeIOS: true,
  });
  const { recording } = await Audio.Recording.createAsync(
    opts?.metering
      ? {
          ...Audio.RecordingOptionsPresets.HIGH_QUALITY,
          isMeteringEnabled: true,
        }
      : Audio.RecordingOptionsPresets.HIGH_QUALITY,
  );
  return recording;
}

/** Stop a recording and return its contents as base64. */
export async function stopRecording(
  recording: Audio.Recording,
): Promise<string | null> {
  await recording.stopAndUnloadAsync();
  await Audio.setAudioModeAsync({ allowsRecordingIOS: micHeld() });
  if (micHeld()) reassertMicSession();
  const uri = recording.getURI();
  if (!uri) return null;
  if (Platform.OS === 'web') {
    const res = await fetch(uri);
    const buf = new Uint8Array(await res.arrayBuffer());
    return base64Encode(buf);
  }
  return FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
}

// ---------- low-latency wake-loop helpers ----------

/**
 * Serializes all audio-session mode changes. enterRecordingMode() used to race
 * an un-awaited exitRecordingMode() (fired when the wake loop hands off to a
 * voice turn) — on iOS the losing call left the session in the wrong state and
 * the next recorder create failed, which could kill the wake loop.
 */
let _modeSerial: Promise<unknown> = Promise.resolve();
function serializeModeChange<T>(fn: () => Promise<T>): Promise<T> {
  const run = _modeSerial.then(fn, fn);
  _modeSerial = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/**
 * Enter recording mode once before a wake loop. Must be paired with
 * exitRecordingMode() when the loop ends.
 */
export async function enterRecordingMode(): Promise<void> {
  await serializeModeChange(() =>
    Audio.setAudioModeAsync({
      allowsRecordingIOS: true,
      playsInSilentModeIOS: true,
    }),
  );
}

/** Exit recording mode after a wake loop finishes. */
export async function exitRecordingMode(): Promise<void> {
  await serializeModeChange(() =>
    Audio.setAudioModeAsync({ allowsRecordingIOS: micHeld() }),
  );
  if (micHeld()) reassertMicSession();
}

/**
 * Create a new recorder without touching audio mode (assumes enterRecordingMode
 * has already been called). Returns null when mic permission is absent.
 */
export async function createRecorder(opts?: {
  metering?: boolean;
}): Promise<Audio.Recording | null> {
  const perm = await Audio.requestPermissionsAsync();
  if (!perm.granted) return null;
  const { recording } = await Audio.Recording.createAsync(
    opts?.metering
      ? {
          ...Audio.RecordingOptionsPresets.HIGH_QUALITY,
          isMeteringEnabled: true,
        }
      : Audio.RecordingOptionsPresets.HIGH_QUALITY,
  );
  return recording;
}

/**
 * Stop a recorder and return the file URI. Does NOT change audio mode or read
 * the file — the caller can start the next recorder immediately, then read the
 * file while the new recording is already running.
 */
export async function stopRecorderGetUri(
  recording: Audio.Recording,
): Promise<string | null> {
  await recording.stopAndUnloadAsync();
  return recording.getURI() ?? null;
}

/** Read a recording URI as a base64 string. */
export async function readUriAsBase64(uri: string): Promise<string> {
  if (Platform.OS === 'web') {
    const res = await fetch(uri);
    const buf = new Uint8Array(await res.arrayBuffer());
    return base64Encode(buf);
  }
  return FileSystem.readAsStringAsync(uri, {
    encoding: FileSystem.EncodingType.Base64,
  });
}

let _ttsFinishResolve: (() => void) | null = null;

export function waitForTtsFinish(): Promise<void> {
  return _ttsFinishPromise;
}
