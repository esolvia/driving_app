/**
 * Barge-in listener (#barge-in): runs expo-speech-recognition's continuous
 * mode WHILE the companion is speaking so the driver can talk over her.
 *
 * Echo safety: the session is started in the platform's voice-chat audio
 * mode (iOS AVAudioSession .voiceChat → hardware echo cancellation of the
 * device's own output; Android VOICE_RECOGNITION source applies AEC), and
 * every transcript is additionally filtered through shouldBargeIn() against
 * the reply text spoken so far. Both layers must pass before she is cut off.
 *
 * Flow:
 *  - interim result passes shouldBargeIn → onInterrupt() fires ONCE
 *    (caller stops playback immediately), then we keep listening until the
 *    transcript settles / final result, and fire onCommand(fullText).
 *  - any failure to start or fatal error → resolves/tears down silently;
 *    barge-in is a best-effort enhancement, never a blocker.
 *
 * Deliberately isolated with a lazy require (same pattern as
 * wakeWordNative.ts) so web/Expo Go and unit tests never touch the native
 * module. Keep imports relative (no `@/` alias) — see esbuild test note.
 */
import { createGenericBargeConfirmer, classifyBarge, BARGE_GRACE_MS } from './bargeIn';
import { voiceDebugLog } from './voiceDebug';
import { acquireMicHold, releaseMicHold, registerSessionReassert } from './micHold';
import { VOICE_SESSION_IOS } from './wakeWordNative';

/** After the first accepted interruption, wait this long for the transcript
 *  to stop growing before treating it as the driver's full sentence. */
export const BARGE_SETTLE_MS = 700;
/** Hard cap between onInterrupt and onCommand — never leave the turn hung. */
export const BARGE_MAX_WAIT_MS = 6000;
/** Delay before restarting recognition after an OS silence timeout. */
const RESTART_DELAY_MS = 250;
/** Liveness heartbeat: revive a recognizer session that died silently
 *  (Android playback stealing the audio input — no 'end'/'error' event). */
const LIVENESS_POLL_MS = 5000;
/** Errors that mean the recognizer can't run — stop trying quietly. */
const FATAL_CODES = new Set([
  'not-allowed',
  'service-not-allowed',
  'language-not-supported',
  'audio-capture',
]);

export interface BargeInHandle {
  stop(): void;
}

export interface BargeInOpts {
  /** Reply text the companion has spoken so far (echo filter reference). */
  getSpokenText: () => string;
  /** Driver interruption accepted — stop playback NOW. Fires once. */
  onInterrupt: () => void;
  /** Full settled utterance, fired once after onInterrupt. May be called
   *  with the interim text if the session dies before a final result. */
  onCommand: (transcript: string) => void;
}

/**
 * Coordinates the two-stage barge contract for callers that stop playback on
 * onInterrupt but must keep the recognizer alive until onCommand settles.
 */
export function createBargeCommandHandoff(
  maxWaitMs = BARGE_MAX_WAIT_MS + 500,
): {
  acceptInterrupt(): void;
  acceptCommand(transcript: string): void;
  waitForCommand(): Promise<string | null>;
} {
  let interrupted = false;
  let commandText: string | null = null;
  let resolveCommand: (transcript: string) => void = () => {};
  const commandSignal = new Promise<string>((resolve) => {
    resolveCommand = resolve;
  });

  return {
    acceptInterrupt() {
      interrupted = true;
    },
    acceptCommand(transcript: string) {
      if (!transcript) return;
      commandText = transcript;
      resolveCommand(transcript);
    },
    async waitForCommand() {
      if (!interrupted || commandText !== null) return commandText;

      let timeout: ReturnType<typeof setTimeout> | null = null;
      const settled = await Promise.race([
        commandSignal,
        new Promise<null>((resolve) => {
          timeout = setTimeout(() => resolve(null), maxWaitMs);
        }),
      ]);
      if (timeout) clearTimeout(timeout);
      return settled || commandText;
    },
  };
}
type SpeechModule = {
  ExpoSpeechRecognitionModule: {
    start(options: Record<string, unknown>): void;
    stop(): void;
    abort(): void;
    setCategoryIOS?(options: unknown): void;
    isRecognitionAvailable(): boolean;
    getStateAsync?(): Promise<string>;
    getPermissionsAsync(): Promise<{ granted: boolean }>;
    requestPermissionsAsync?(): Promise<{ granted: boolean }>;
    addListener(
      event: string,
      listener: (ev: never) => void,
    ): { remove(): void };
  };
};

let cachedModule: SpeechModule | null | undefined;

/** Ask for speech permission at most once per app session (#barge-in). */
let permissionRequestedThisSession = false;

/** Test seam: reset the once-per-session permission request flag. */
export function __resetBargePermissionRequestForTests(): void {
  permissionRequestedThisSession = false;
}

/** Test seam: inject a fake speech module (or null to simulate absence). */
export function __setBargeSpeechModuleForTests(mod: SpeechModule | null): void {
  cachedModule = mod;
}

function getSpeechModule(): SpeechModule | null {
  if (cachedModule !== undefined) return cachedModule;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const mod = require('expo-speech-recognition') as SpeechModule;
    cachedModule = mod?.ExpoSpeechRecognitionModule ? mod : null;
  } catch {
    cachedModule = null;
  }
  return cachedModule;
}

/**
 * Start listening for a driver interruption during companion playback.
 * Resolves to a handle, or null when barge-in can't run here (module absent,
 * recognizer unavailable, or permission missing — permission is NOT
 * requested here; a system dialog mid-reply would be worse than no barge-in).
 */
export async function startBargeInListener(
  opts: BargeInOpts,
): Promise<BargeInHandle | null> {
  const mod = getSpeechModule();
  if (!mod) {
    voiceDebugLog('barge-in unavailable: speech module absent');
    return null;
  }
  const rec = mod.ExpoSpeechRecognitionModule;
  try {
    if (!rec.isRecognitionAvailable()) {
      voiceDebugLog('barge-in unavailable: recognizer not available');
      return null;
    }
    let perm = await rec.getPermissionsAsync();
    // Talk-over is a make-or-break feature: if permission was never granted
    // (e.g. wake word disabled, so its request path never ran), ask ONCE per
    // session instead of silently never working. A single system dialog on
    // the first reply beats barge-in being permanently dead.
    if (!perm.granted && !permissionRequestedThisSession && rec.requestPermissionsAsync) {
      permissionRequestedThisSession = true;
      perm = await rec.requestPermissionsAsync();
    }
    if (!perm.granted) {
      voiceDebugLog('barge-in unavailable: speech permission not granted');
      return null;
    }
  } catch (err) {
    voiceDebugLog(`barge-in unavailable: permission check failed (${String(err).slice(0, 80)})`);
    return null;
  }

  let stopped = false;
  let interrupted = false;
  let lastRejectLogAt = 0;
  /** Short wall-clock tag for correlating trigger → stop → handoff logs. */
  const now4 = () => String(Date.now() % 100000);
  let commandFired = false;
  let transcript = '';
  // Capture the moment barge-in is armed (≈ playback start, since we are
  // called right after playbackModeSet resolves) so the grace window can
  // block STRONG_INTERRUPT_WORDS during the first BARGE_GRACE_MS of playback.
  //
  // PRODUCTION LOG VERIFICATION — how to confirm playbackStartedAt is correct:
  //
  //  1. Enable voice debug logging (toggle "DEBUG" in Settings → Companion).
  //     The log emits "barge-in armed t=NNNNN grace=500ms" immediately here.
  //     NNNNN is Date.now() % 100000 (last 5 digits of epoch ms) — compact
  //     enough to scan without clutter.
  //
  //  2. When a notification chime or near-start sound fires during the first
  //     500 ms of a reply, the recognizer may produce a result immediately.
  //     Look for "barge-in rejected (echo/weak)" lines in the log.
  //     To confirm the rejection was the GRACE WINDOW (not echo):
  //       a. Note the arm timestamp from "barge-in armed t=NNNNN".
  //       b. Note the wall-clock modulo-100000 at the rejected result
  //          (subtract NNNNN; wrap around 100000 if needed).
  //       c. Delta < 500 ms AND the transcript was "stop"/"quiet"/"enough"/
  //          "shush"/"hush"/"pause"/"shutup"/"silence" (≤3 tokens) →
  //          grace-window rejection confirmed.
  //
  //  3. Spoken "stop" at ~600 ms (after the window): the result listener
  //     calls confirmer.offer() → classifyBarge returns 'command' → grace
  //     window check fails (now() - playbackStartedAt ≥ 500) → returns true
  //     immediately. Look for "barge-in accepted t=NNNNN" in the log; the
  //     NNNNN should be ~600+ ms after the arm timestamp.
  //
  //  4. If "barge-in accepted" arrives within 500 ms of the arm timestamp
  //     for a strong command, the grace window is NOT firing. Possible causes:
  //       • startBargeInListener was called BEFORE playbackModeSet resolved —
  //         check map.tsx: the call must be inside player.playbackModeSet.then().
  //       • The device clock rolled backward (very rare) — check for a
  //         negative delta between arm and accept timestamps.
  const playbackStartedAt = Date.now();
  voiceDebugLog(`barge-in armed t=${playbackStartedAt % 100000} grace=${BARGE_GRACE_MS}ms`);
  // Temporal confirmation (#false-barge): generic speech needs a second
  // growing interim result before she yields; commands stay instant.
  const confirmer = createGenericBargeConfirmer(Date.now, playbackStartedAt);
  let interruptedAt = 0;
  let settleTimer: ReturnType<typeof setTimeout> | null = null;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let livenessTimer: ReturnType<typeof setInterval> | null = null;
  const subs: { remove(): void }[] = [];

  const clearTimers = () => {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = null;
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    if (livenessTimer) clearInterval(livenessTimer);
    livenessTimer = null;
  };

  let holdReleased = false;
  let unregisterReassert: (() => void) | null = null;
  const teardown = () => {
    stopped = true;
    clearTimers();
    for (const s of subs) {
      try {
        s.remove();
      } catch {
        /* already removed */
      }
    }
    subs.length = 0;
    if (!holdReleased) {
      holdReleased = true;
      releaseMicHold();
      unregisterReassert?.();
    }
    try {
      rec.abort();
    } catch {
      /* not running */
    }
  };

  const fireCommand = () => {
    if (commandFired || !interrupted) return;
    commandFired = true;
    const text = transcript;
    voiceDebugLog(
      `barge-in command +${Date.now() - interruptedAt}ms: "${text.slice(0, 60)}"`,
    );
    teardown();
    opts.onCommand(text);
  };

  const armSettle = () => {
    if (settleTimer) clearTimeout(settleTimer);
    const elapsed = Date.now() - interruptedAt;
    const wait = Math.min(BARGE_SETTLE_MS, Math.max(0, BARGE_MAX_WAIT_MS - elapsed));
    settleTimer = setTimeout(fireCommand, wait);
  };

  let startRetried = false;
  const startRecognition = () => {
    if (stopped) return;
    // A consumed/superseded restart timer must not linger and block the
    // liveness heartbeat — this runs for BOTH the timer path and direct calls.
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    try {
      rec.start({
        lang: 'en-US',
        interimResults: true,
        continuous: true,
        // Voice-chat session mode → hardware acoustic echo cancellation, so
        // the recognizer hears the driver, not the companion's own speaker
        // output. mixWithOthers keeps expo-av playback alive alongside it.
        iosCategory: VOICE_SESSION_IOS,
      });
      // Positive confirmation (#share-voice-log): absence of this line in a
      // shared log proves the recognizer never started during playback.
      voiceDebugLog('barge-in listening (talk-over armed)');
    } catch (err) {
      // A transient start failure (audio session mid-handoff) gets one quiet
      // retry before giving up — talk-over must not die to a timing race.
      if (!stopped && !startRetried) {
        startRetried = true;
        voiceDebugLog(`barge-in start failed, retrying: ${String(err).slice(0, 80)}`);
        restartTimer = setTimeout(startRecognition, RESTART_DELAY_MS);
        return;
      }
      voiceDebugLog(`barge-in start failed permanently: ${String(err).slice(0, 80)}`);
      if (!stopped) teardown();
    }
  };

  subs.push(
    rec.addListener('result', ((ev: {
      isFinal?: boolean;
      results?: { transcript?: string }[];
    }) => {
      if (stopped || commandFired) return;
      const text = ev?.results?.[0]?.transcript ?? '';
      if (!text) return;
      transcript = text;
      if (!interrupted) {
        let accepted = confirmer.offer(text, opts.getSpokenText());
        // Final-result-only Android path (#barge-in, task-1234): some Android
        // devices (older hardware, aggressive battery management) deliver speech
        // recognition results only as isFinal:true — no interim results ever
        // arrive. The temporal confirmer arms on the first generic result but
        // waits for a growing second result to fire. On final-only devices that
        // second result never comes, so generic speech is silently dropped.
        //
        // When the result is marked final, bypass ONLY the two-result
        // temporal gate (for 'generic' class results). Commands are intentionally
        // NOT rescued here — the confirmer returns false for strong commands
        // during the BARGE_GRACE_MS window to prevent notification chimes from
        // cutting off speech, and that decision must be preserved. Outside the
        // grace window the confirmer already returns true for commands, so they
        // never reach this branch anyway.
        if (!accepted && ev?.isFinal) {
          const cls = classifyBarge(text, opts.getSpokenText());
          if (cls === 'generic') {
            voiceDebugLog(`barge-in final-only accept: "${text.slice(0, 60)}"`);
            accepted = true;
          }
        }
        if (!accepted) {
          // Instrumentation (#voice-debug): echo-filter rejections, throttled
          // — a stream of these while she speaks proves self-triggering risk.
          const now = Date.now();
          if (now - lastRejectLogAt > 2000) {
            lastRejectLogAt = now;
            voiceDebugLog(`barge-in rejected (echo/weak): "${text.slice(0, 40)}"`);
          }
          return;
        }
        interrupted = true;
        interruptedAt = Date.now();
        voiceDebugLog(`barge-in accepted t=${now4()}: "${text.slice(0, 60)}"`);
        // Single-stop contract: onInterrupt fires exactly ONCE per listener —
        // `interrupted` latches, so later partials can only extend the
        // transcript, never re-fire a stop/duck cycle.
        opts.onInterrupt();
      }
      if (ev?.isFinal) fireCommand();
      else armSettle();
    }) as never),
  );

  subs.push(
    rec.addListener('end', (() => {
      if (stopped || commandFired) return;
      if (interrupted) {
        // Session ended after the driver interrupted — use what we have.
        fireCommand();
        return;
      }
      // OS silence timeout — restart quietly while she's still speaking.
      transcript = '';
      confirmer.reset(); // a fresh utterance must confirm from scratch
      restartTimer = setTimeout(startRecognition, RESTART_DELAY_MS);
    }) as never),
  );

  subs.push(
    rec.addListener('error', ((ev: { error?: string }) => {
      if (stopped || commandFired) return;
      const code = ev?.error ?? '';
      if (FATAL_CODES.has(code)) {
        voiceDebugLog(`barge-in engine fatal: ${code}`);
        if (interrupted) {
          fireCommand();
          return;
        }
        teardown();
      }
      // Benign errors (no-speech etc.) are followed by `end` → restart.
    }) as never),
  );

  // Hold the mic while listening: a playback mode-set mid-reply must not
  // strip record capability from the voice-chat session (#barge-everywhere).
  acquireMicHold();
  // Re-assert speaker routing after expo-av mode changes (see micHold.ts).
  unregisterReassert = registerSessionReassert(() => {
    try {
      rec.setCategoryIOS?.(VOICE_SESSION_IOS as never);
    } catch {
      /* not iOS / module absent */
    }
  });
  startRecognition();
  if (stopped) return null; // start() threw synchronously

  // Liveness heartbeat (#barge-everywhere): on Android the recognizer can die
  // SILENTLY (no 'end'/'error') when playback grabs the audio input — leaving
  // no ear for the rest of a long reply. Poll module state and revive it.
  if (typeof rec.getStateAsync === 'function') {
    let probing = false; // single probe/revival in flight at a time
    livenessTimer = setInterval(() => {
      if (stopped || commandFired || restartTimer || probing) return;
      probing = true;
      rec
        .getStateAsync!()
        .then((state) => {
          if (stopped || commandFired || restartTimer) return;
          // Only a fully 'inactive' session is dead — 'starting',
          // 'recognizing' and 'stopping' (which will emit 'end') are alive.
          if (state !== 'inactive') return;
          // Driver's interruption already accepted? The session died holding
          // their words — deliver them (mirrors the 'end' handler), never
          // wipe the transcript with a revive.
          if (interrupted) {
            fireCommand();
            return;
          }
          voiceDebugLog('barge-in session dead (no end event) — reviving');
          transcript = '';
          confirmer.reset();
          startRecognition();
        })
        .catch(() => {
          /* state probe failed — try again next beat */
        })
        .finally(() => {
          probing = false;
        });
    }, LIVENESS_POLL_MS);
  }

  return {
    stop() {
      if (!stopped) {
        // Grace-on-stop: if the driver's interruption was already accepted
        // (interrupted = true) but the settled command hasn't fired yet
        // (commandFired = false), deliver it now rather than silently
        // discarding the driver's words.
        //
        // This covers the "last-word gap": play() resolves, the turn's
        // finally block calls stop() a fraction of a second later, but a
        // result event carrying the driver's utterance was already queued
        // in the event-emitter's macrotask queue. Without this guard the
        // result listener's `if (stopped) return` would discard it.
        //
        // fireCommand() calls teardown() internally, so we don't call it
        // separately. When no interrupt has been accepted yet, fall through
        // to a plain teardown so the listener closes silently.
        if (interrupted && !commandFired) fireCommand();
        else teardown();
      }
    },
  };
}
