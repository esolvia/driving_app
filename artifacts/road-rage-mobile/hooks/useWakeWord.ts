/**
 * Alexa-style wake word ("Hey Karen"). While enabled, records short mic clips
 * in a loop, transcribes them server-side, and fires onWake(transcript) when
 * her name shows up. The whole utterance is passed along so "Hey Rager, where
 * should I eat" is handled as one shot — no follow-up prompt needed.
 *
 * Lifecycle safety: each focus/enable period gets a generation token; only the
 * current generation may keep its recording, upload, or fire onWake. On blur
 * or disable the in-flight recording is stopped and discarded immediately.
 *
 * Gap minimisation: audio mode is set once per loop session (not per clip).
 * The next recorder is created immediately after stopping the previous one so
 * the new clip starts while the old file is still being read and transcribed —
 * the dead-air window is reduced to just the stop+create round-trip.
 */
import { useCallback, useEffect, useRef } from 'react';
import type { Audio } from 'expo-av';
import { useFocusEffect } from 'expo-router';
import {
  enterRecordingMode,
  exitRecordingMode,
  createRecorder,
  stopRecorderGetUri,
  readUriAsBase64,
  waitForTtsFinish,
} from '@/lib/audio';
import { detectWake, transcriptTail, WAKE_PATTERN } from '@/lib/wakeWord';
import {
  startNativeWake,
  type NativeWakeHandle,
} from '@/lib/wakeWordNative';
import { createWakeWarningCounter } from '@/lib/wakeWarningCounter';
import { DEAF_THRESHOLD } from '@/lib/deafenedThreshold';

export {
  WAKE_WORD,
  WAKE_PATTERN,
  buildWakePattern,
  extractCommand,
} from '@/lib/wakeWord';
import { voiceDebugLog } from '@/lib/voiceDebug';

const CLIP_MS = 3000;
/** Clips whose peak level stays BELOW this (dBFS) are skipped — silence.
 *  A peak exactly at the threshold still counts as speech (inclusive gate). */
const SILENCE_DB = -45;
/** Meter polling interval while a clip records. */
const METER_POLL_MS = 150;
/**
 * Speech-end early stop: once the clip has heard speech (above SILENCE_DB)
 * and then measures this much continuous silence, stop the clip immediately
 * instead of waiting out the full CLIP_MS window. Cuts up to ~3s off the
 * wake→reply latency ("Hey Buddy …" is transcribed right after you stop
 * talking, not seconds after the clip started). 900ms still tolerates a
 * natural mid-command pause ("Hey Buddy … find me tacos").
 */
const SPEECH_END_SILENCE_MS = 900;

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}/api`;

/** Transcribe a base64 audio clip via the rage transcribe endpoint. */
export async function transcribeClip(audio: string): Promise<string> {
  const res = await fetch(`${API_BASE}/openai/rage/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audio }),
  });
  if (!res.ok) return '';
  const data = (await res.json()) as { text?: string };
  return data.text ?? '';
}

/** Number of consecutive below-gate silent clips before firing onSilent. */
const SILENT_THRESHOLD = 3;

export function useWakeWord(
  enabled: boolean,
  onWake: (transcript: string, firedPattern?: RegExp) => void,
  opts?: {
    /** Called when DEAF_THRESHOLD consecutive clips return empty transcriptions. */
    onDeafened?: () => void;
    /** Called when SILENT_THRESHOLD consecutive clips are all below the silence gate. */
    onSilent?: () => void;
    /** Called after a non-empty transcription so visible mic warnings can clear. */
    onHeard?: () => void;
    /** Called when the wake loop can't start because no recorder could be
     *  created — i.e. mic permission is denied. Lets the UI actually request
     *  the permission instead of dying silently. */
    onNoMic?: () => void;
    /** Wake regex (from buildWakePattern). Defaults to the Karen+Buddy pattern. */
    pattern?: RegExp;
  },
): void {
  const onWakeRef = useRef(onWake);
  onWakeRef.current = onWake;
  const patternRef = useRef(opts?.pattern ?? WAKE_PATTERN);
  patternRef.current = opts?.pattern ?? WAKE_PATTERN;
  const onDeafenedRef = useRef(opts?.onDeafened);
  onDeafenedRef.current = opts?.onDeafened;
  const onSilentRef = useRef(opts?.onSilent);
  onSilentRef.current = opts?.onSilent;
  const onHeardRef = useRef(opts?.onHeard);
  onHeardRef.current = opts?.onHeard;
  const onNoMicRef = useRef(opts?.onNoMic);
  onNoMicRef.current = opts?.onNoMic;
  const generationRef = useRef(0);
  const activeRecRef = useRef<Audio.Recording | null>(null);
  const nativeHandleRef = useRef<NativeWakeHandle | null>(null);

  const loop = useCallback(async (gen: number) => {
    const alive = () => generationRef.current === gen;

    /**
     * Recover the recorder after a stop/create failure. Retries (with backoff)
     * for as long as the loop is alive — a single failed recovery must NOT
     * silently kill the wake loop for the rest of the drive (field bug: buddy
     * "worked once, then never responded again" — the loop had died here).
     * Returns null only when the loop generation ended or mic permission is gone.
     */
    const recoverRecorder = async (): Promise<Audio.Recording | null> => {
      for (let attempt = 1; alive(); attempt++) {
        await Promise.race([
          waitForTtsFinish(),
          new Promise((r) => setTimeout(r, 5000)), // safety cap
        ]);
        if (!alive()) return null;
        try {
          await enterRecordingMode();
          const r = await createRecorder({ metering: true });
          if (r) return r;
          // null = mic permission revoked — nothing to retry against.
          onNoMicRef.current?.();
          return null;
        } catch {
          voiceDebugLog(`wake: recorder recovery attempt ${attempt} failed, retrying`);
          await new Promise((r) => setTimeout(r, Math.min(1000 * attempt, 4000)));
        }
      }
      return null;
    };

    // Set audio mode once for the entire session — not per clip.
    try {
      await enterRecordingMode();
    } catch {
      return;
    }
    if (!alive()) {
      exitRecordingMode().catch(() => {});
      return;
    }

    // Tail of the previous clip's transcript — stitched onto the next clip's
    // check so a wake phrase split across the recording gap still matches.
    let prevTail = '';

    const warningCounter = createWakeWarningCounter({
      onDeafened: () => onDeafenedRef.current?.(),
      onSilent: () => onSilentRef.current?.(),
      onHeard: () => onHeardRef.current?.(),
    }, {
      deaf: DEAF_THRESHOLD,
      silent: SILENT_THRESHOLD,
    });

    // Create the very first recorder.
    let rec: Awaited<ReturnType<typeof createRecorder>>;
    try {
      rec = await createRecorder({ metering: true });
    } catch {
      exitRecordingMode().catch(() => {});
      return;
    }
    if (!rec) {
      // Mic permission denied — the loop can't run at all. Tell the UI so it
      // can request the permission (system dialog) instead of failing silently.
      onNoMicRef.current?.();
      exitRecordingMode().catch(() => {});
      return;
    }
    if (!alive()) {
      rec.stopAndUnloadAsync().catch(() => {});
      exitRecordingMode().catch(() => {});
      return;
    }
    activeRecRef.current = rec;

    // Each iteration: wait out the clip window, then stop + immediately start
    // the next recorder before processing the previous clip's audio. The new
    // recording is already running while we read the file and hit the network,
    // so gap = stop_latency + create_latency only (no file I/O in the gap).
    while (alive()) {
      // ── 1. Sample the meter while this clip records ──
      // Early stop: once speech has been heard and is followed by
      // SPEECH_END_SILENCE_MS of continuous silence, end the clip right away
      // so transcription starts the moment the driver stops talking.
      let peakDb = -Infinity;
      let heardSpeech = false;
      let silenceSince = 0;
      const start = Date.now();
      while (alive() && Date.now() - start < CLIP_MS) {
        await new Promise((r) => setTimeout(r, METER_POLL_MS));
        try {
          const status = await rec.getStatusAsync();
          if (status.isRecording && typeof status.metering === 'number') {
            peakDb = Math.max(peakDb, status.metering);
            if (status.metering >= SILENCE_DB) {
              heardSpeech = true;
              silenceSince = 0;
            } else if (heardSpeech) {
              if (silenceSince === 0) silenceSince = Date.now();
              else if (Date.now() - silenceSince >= SPEECH_END_SILENCE_MS) break;
            }
          }
        } catch {
          break;
        }
      }

      if (!alive()) {
        activeRecRef.current = null;
        rec.stopAndUnloadAsync().catch(() => {});
        break;
      }

      // ── 2. Stop current clip — get URI only, no mode change, no file read ──
      let uri: string | null = null;
      try {
        activeRecRef.current = null;
        uri = await stopRecorderGetUri(rec);
      } catch {
        prevTail = '';
        // Recording can fail while TTS playback owns the audio session.
        // Wait for TTS to finish (resolves in ~100ms after the clip ends) rather
        // than spinning on a fixed timer — this avoids a race where the session
        // is released mid-backoff and the next enterRecordingMode() conflicts.
        const recovered = await recoverRecorder();
        if (!recovered) break;
        rec = recovered;
        activeRecRef.current = rec;
        continue;
      }

      // Never yank the audio session while the companion is mid-sentence —
      // creating a recorder during TTS playback is what cut replies off after
      // a couple of words. Resolves instantly when nothing is playing.
      // Bounded (5s race, same as recoverRecorder) so a hung/stale TTS-finish
      // promise can never freeze the wake loop forever.
      await Promise.race([
        waitForTtsFinish(),
        new Promise<void>((r) => setTimeout(r, 5000)),
      ]);
      if (!alive()) break;

      // ── 3. Start next recorder immediately — minimise dead-air gap ──
      //    Gap = stopAndUnloadAsync latency + createAsync latency only.
      //    File read and transcription happen below while the mic is already open.
      let nextRec: Audio.Recording | null = null;
      try {
        nextRec = await createRecorder({ metering: true });
      } catch {
        // Will retry after processing
      }

      if (!alive()) {
        nextRec?.stopAndUnloadAsync().catch(() => {});
        break;
      }

      if (nextRec) {
        activeRecRef.current = nextRec;
      }

      // ── 4. Process previous clip (mic already running on nextRec) ──
      // Inclusive boundary: a clip peaking EXACTLY at SILENCE_DB is still
      // sent for transcription — soft-spoken drivers must not be discarded.
      if (uri && (peakDb === -Infinity || peakDb >= SILENCE_DB)) {
        // This clip had audio above the silence gate — reset the silent counter.
        warningCounter.recordAudibleClip();
        try {
          const clip = await readUriAsBase64(uri);
          voiceDebugLog(`clip ${peakDb === -Infinity ? 'no-meter' : `peak ${Math.round(peakDb)}dB`} · ${Math.round(clip.length / 1366)}KB`);
          const text = await transcribeClip(clip);
          voiceDebugLog(text ? `heard: "${text.slice(0, 60)}"` : 'heard: (nothing)');
          // A non-empty result clears the prior deaf-warning streak. Empty
          // results advance it so repeated silent failures alert the driver.
          warningCounter.recordTranscription(text);
          const hit = detectWake(prevTail, text, patternRef.current);
          if (alive() && hit !== null) {
            voiceDebugLog('WAKE fired');
            onWakeRef.current(hit, patternRef.current);
            // Stop the next recorder before handing control back.
            if (nextRec) {
              activeRecRef.current = null;
              nextRec.stopAndUnloadAsync().catch(() => {});
            }
            exitRecordingMode().catch(() => {});
            return; // re-enable restarts the loop
          }
          prevTail = transcriptTail(text);
        } catch (e) {
          voiceDebugLog(`transcribe FAILED: ${e instanceof Error ? e.message.slice(0, 60) : 'unknown'}`);
          // A rejected transcription is treated like an empty result.
          warningCounter.recordTranscription('');
          prevTail = ''; // clip lost — nothing reliable to stitch against
          // transient network error — keep listening
        }
      } else {
        // Clip was below the silence gate (measurable but quiet).
        if (uri && peakDb !== -Infinity && peakDb < SILENCE_DB) {
          warningCounter.recordSilentClip();
        }
        prevTail = ''; // silent clip — wake phrase can't straddle silence
      }

      // ── 5. Roll over to the next recorder ──
      if (!nextRec) {
        // Failed to create next recorder (e.g. TTS session conflict). Recover
        // with retries — never let one failure kill the loop for the drive.
        prevTail = '';
        const recovered = await recoverRecorder();
        if (!recovered) break;
        rec = recovered;
        activeRecRef.current = rec;
      } else {
        rec = nextRec;
      }
    }

    // Clean up if the loop exits without a wake match.
    activeRecRef.current = null;
    exitRecordingMode().catch(() => {});
  }, []);

  /**
   * On-device keyword spotting path — sub-second light-up. Tries to start the
   * native continuous recognizer; when it can't run here (web, Expo Go, no OS
   * recognizer), falls back to the server clip loop. A runtime engine failure
   * mid-drive also falls back so the driver never loses the wake word.
   */
  const start = useCallback(
    async (gen: number) => {
      const alive = () => generationRef.current === gen;
      let micDenied = false;
      let handle: NativeWakeHandle | null = null;
      try {
        handle = await startNativeWake({
          pattern: patternRef.current,
          // Live getter — the companion profile (e.g. Karen) can resolve after
          // the continuous session starts; her name must match immediately.
          getPattern: () => patternRef.current,
          onWake: (transcript, matchedPattern) => {
            nativeHandleRef.current = null;
            if (!alive()) return;
            voiceDebugLog('WAKE fired');
            // Prefer the pattern that actually matched — the live one may have
            // changed during the settle window (profile resolving to Karen).
            onWakeRef.current(transcript, matchedPattern ?? patternRef.current);
            // re-enable restarts the engine
          },
          onUnavailable: () => {
            nativeHandleRef.current = null;
            if (!alive()) return;
            voiceDebugLog('wake: native engine died — falling back to clip loop');
            loop(gen);
          },
          onNoMic: () => {
            micDenied = true;
            nativeHandleRef.current = null;
            if (alive()) onNoMicRef.current?.();
          },
        });
      } catch {
        handle = null;
      }
      if (handle) {
        if (!alive()) {
          handle.stop();
          return;
        }
        nativeHandleRef.current = handle;
        voiceDebugLog('wake: on-device engine active');
        return;
      }
      if (!alive() || micDenied) return;
      // Native path unavailable (web / Expo Go / no OS recognizer) — use the
      // clip-loop fallback. Skipped when the mic was outright denied: the
      // onNoMic branch already told the UI, and the loop would just fail again.
      voiceDebugLog('wake: native unavailable → clip loop (4 s window)');
      loop(gen);
    },
    [loop],
  );

  const stopCurrent = useCallback(() => {
    generationRef.current += 1;
    const native = nativeHandleRef.current;
    nativeHandleRef.current = null;
    native?.stop();
    const rec = activeRecRef.current;
    activeRecRef.current = null;
    if (rec) {
      rec.stopAndUnloadAsync().catch(() => {});
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (!enabled) return;
      const gen = generationRef.current + 1;
      generationRef.current = gen;
      start(gen);
      return stopCurrent;
    }, [enabled, start, stopCurrent]),
  );

  useEffect(() => stopCurrent, [stopCurrent]);
}
