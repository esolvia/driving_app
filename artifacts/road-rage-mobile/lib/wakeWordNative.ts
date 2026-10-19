/**
 * On-device wake word engine ("Hey Buddy" in ~1s) built on
 * expo-speech-recognition's continuous mode. The keyword is spotted locally
 * (on-device recognition when the platform supports it — offline capable);
 * only after the wake phrase is heard does the app hand the utterance to the
 * server pipeline for command handling.
 *
 * This module is deliberately isolated: it lazily requires the native module
 * inside try/catch so that
 *   - web and Expo Go (where the native module is absent) fall back cleanly
 *     to the clip-loop path in hooks/useWakeWord.ts, and
 *   - unit tests (plain Node via tsx) never touch native imports.
 *
 * NOTE: keep imports relative (no `@/` alias) — alias imports anywhere in a
 * test-reachable chain flip the test runner into esbuild bundle mode which
 * chokes on react-native Flow syntax.
 */
import { detectWake, extractCommand } from './wakeWord';
import { offerBargeTranscript, notifySpeechRecognizerReset } from './speechInterrupt';
import { voiceDebugLog } from './voiceDebug';
import { acquireMicHold, releaseMicHold, registerSessionReassert } from './micHold';

/** Echo-cancelled voice-chat session shared by wake + barge listeners:
 *  defaultToSpeaker keeps playback on the loud speaker, mixWithOthers keeps
 *  expo-av audio alive alongside the open mic (#barge-everywhere). */
export const VOICE_SESSION_IOS = {
  category: 'playAndRecord',
  categoryOptions: ['defaultToSpeaker', 'allowBluetooth', 'mixWithOthers'],
  mode: 'voiceChat',
} as const;

/** After the wake pattern matches an interim result, wait this long for the
 *  transcript to stop growing before firing — lets "Hey Buddy find tacos"
 *  arrive as one utterance instead of firing on "hey buddy" and losing the
 *  command. A bare "Hey Buddy" fires ~this long after the driver stops
 *  talking — well under the ~1s light-up target. */
export const WAKE_SETTLE_MS = 400;
/** After an interim result containing only the wake phrase, wait briefly for
 *  the OS to emit its final result before responding. */
export const WAKE_BARE_SETTLE_MS = 100;
/** Hard cap: fire this long after the first wake match even if the driver is
 *  still talking (they can finish via the normal command follow-up). */
export const WAKE_MAX_WAIT_MS = 4000;
/** Delay before restarting recognition after the OS ends a continuous
 *  session (silence timeout etc.). */
const RESTART_DELAY_MS = 250;
/** Liveness heartbeat (#barge-everywhere): on Android the recognizer session
 *  can die SILENTLY (no 'end', no 'error') when expo-av playback grabs the
 *  audio input — leaving the app with no ear during exactly the moments the
 *  driver wants to talk over her. Poll the module state and restart when it
 *  reports inactive. Field report: "she does not listen while she is
 *  talking" — the wake session is the interrupt ear, so a dead session kills
 *  both wake and barge-in for the rest of the drive segment. */
const LIVENESS_POLL_MS = 5000;
/** Error codes that mean the recognizer can't run at all — fall back to the
 *  clip loop rather than retrying forever. */
const FATAL_CODES = new Set([
  'not-allowed',
  'service-not-allowed',
  'language-not-supported',
  'audio-capture',
]);

export interface NativeWakeHandle {
  stop(): void;
}

export interface NativeWakeOpts {
  pattern: RegExp;
  /** Live pattern getter — the companion profile can resolve AFTER the
   *  continuous session starts (e.g. Karen loads a second after app open).
   *  When provided, every transcript is matched against the CURRENT pattern
   *  instead of the one frozen at session start, so "Hey Karen" starts
   *  working the moment the profile says Karen. */
  getPattern?: () => RegExp;
  /** Fired once with the full utterance heard around the wake phrase, plus
   *  the exact pattern that matched it — the caller must extract the command
   *  with THIS pattern, not whatever the live pattern is at fire time (the
   *  profile can change during the settle window). */
  onWake: (transcript: string, matchedPattern?: RegExp) => void;
  /** The engine died in a way the clip loop might survive — caller should
   *  fall back. The handle is already stopped when this fires. */
  onUnavailable: () => void;
  /** Mic / speech-recognition permission denied. */
  onNoMic: () => void;
}

type SpeechModule = {
  ExpoSpeechRecognitionModule: {
    start(options: Record<string, unknown>): void;
    stop(): void;
    abort(): void;
    setCategoryIOS?(options: unknown): void;
    isRecognitionAvailable(): boolean;
    getStateAsync?(): Promise<string>;
    supportsOnDeviceRecognition(): boolean;
    getPermissionsAsync(): Promise<{ granted: boolean }>;
    requestPermissionsAsync(): Promise<{ granted: boolean }>;
    addListener(
      event: string,
      listener: (ev: never) => void,
    ): { remove(): void };
  };
};

let cachedModule: SpeechModule | null | undefined;

/** Test seam: inject a fake speech module (or null to simulate absence). */
export function __setSpeechModuleForTests(mod: SpeechModule | null): void {
  cachedModule = mod;
}

/** Lazily require the native module; null when absent (web / Expo Go). */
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

/** True when the on-device recognizer can run here (native platform, module
 *  linked, OS recognizer available). */
export function isNativeWakeAvailable(): boolean {
  const mod = getSpeechModule();
  if (!mod) return false;
  try {
    return mod.ExpoSpeechRecognitionModule.isRecognitionAvailable();
  } catch {
    return false;
  }
}

/**
 * Start continuous on-device keyword spotting. Resolves to a handle when the
 * engine started, or null when it can't run here (caller should use the clip
 * loop). Permission is requested if missing; denial calls onNoMic and
 * resolves null.
 */
export async function startNativeWake(
  opts: NativeWakeOpts,
): Promise<NativeWakeHandle | null> {
  const mod = getSpeechModule();
  if (!mod) return null;
  const rec = mod.ExpoSpeechRecognitionModule;
  try {
    if (!rec.isRecognitionAvailable()) return null;
  } catch {
    return null;
  }

  try {
    let perm = await rec.getPermissionsAsync();
    if (!perm.granted) perm = await rec.requestPermissionsAsync();
    if (!perm.granted) {
      opts.onNoMic();
      return null;
    }
  } catch {
    return null;
  }

  let stopped = false;
  let fired = false;
  /** Latest transcript for the current utterance. */
  let transcript = '';
  /** Set once the wake pattern has matched an interim result. */
  let matchedAt = 0;
  /** Snapshot of the pattern that produced the match — command extraction
   *  must use this exact pattern even if the live one changes mid-settle. */
  let matchedPattern: RegExp | null = null;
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

  const fire = () => {
    if (stopped || fired || !matchedAt) return;
    fired = true;
    const text = transcript;
    voiceDebugLog('WAKE fired (on-device)');
    teardown();
    opts.onWake(text, matchedPattern ?? undefined);
  };

  const armSettle = () => {
    if (settleTimer) clearTimeout(settleTimer);
    const elapsed = Date.now() - matchedAt;
    // Fast-fire: if the transcript is *only* the wake phrase (no trailing
    // command), the driver finished speaking — no need to wait for more words.
    // Use a short bare-wake settle so the OS has a chance to emit a final result
    // before we fire, but don't hold up the light-up for the full window.
    const isBareWake =
      extractCommand(transcript, matchedPattern ?? opts.getPattern?.() ?? opts.pattern) === '';
    const settle = isBareWake ? WAKE_BARE_SETTLE_MS : WAKE_SETTLE_MS;
    const wait = Math.min(settle, Math.max(0, WAKE_MAX_WAIT_MS - elapsed));
    settleTimer = setTimeout(fire, wait);
  };

  const startRecognition = () => {
    if (stopped) return;
    // A consumed/superseded restart timer must not linger and block the
    // liveness heartbeat — this runs for BOTH the timer path and direct calls.
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = null;
    let onDevice = false;
    try {
      onDevice = rec.supportsOnDeviceRecognition();
    } catch {
      onDevice = false;
    }
    try {
      rec.start({
        lang: 'en-US',
        interimResults: true,
        continuous: true,
        // Offline keyword spotting when the platform supports it; otherwise
        // the OS recognizer may use the network for the wake word too — still
        // far faster than the clip-upload loop.
        requiresOnDeviceRecognition: onDevice,
        // #barge-everywhere: this always-on session doubles as the interrupt
        // ear while the companion speaks. Voice-chat mode → hardware echo
        // cancellation (hears the driver, not the speaker output);
        // defaultToSpeaker + mixWithOthers keep playback loud and alive
        // alongside the open mic.
        iosCategory: VOICE_SESSION_IOS,
      });
    } catch {
      teardown();
      opts.onUnavailable();
    }
  };

  subs.push(
    rec.addListener('result', ((ev: {
      isFinal?: boolean;
      results?: { transcript?: string }[];
    }) => {
      if (stopped || fired) return;
      const text = ev?.results?.[0]?.transcript ?? '';
      if (!text) return;
      // #barge-everywhere: while a quip/nav line is playing, this same
      // always-on session doubles as the interrupt ear — the driver talking
      // over her cuts her off without needing the wake phrase. Wake detection
      // still runs on the same transcript ("Hey Buddy…" both silences and
      // summons her).
      offerBargeTranscript(text);
      transcript = text;
      const livePattern = opts.getPattern?.() ?? opts.pattern;
      if (!matchedAt && detectWake('', text, livePattern) !== null) {
        matchedAt = Date.now();
        matchedPattern = livePattern;
        voiceDebugLog(`wake matched (on-device): "${text.slice(0, 60)}"`);
      }
      if (matchedAt) {
        if (ev?.isFinal) fire();
        else armSettle();
      }
    }) as never),
  );

  subs.push(
    rec.addListener('end', (() => {
      if (stopped || fired) return;
      // Wake phrase was heard but the session ended before a final result —
      // fire with what we have rather than dropping the wake.
      if (matchedAt) {
        fire();
        return;
      }
      // Continuous sessions end on OS silence timeouts — restart quietly.
      transcript = '';
      // The cumulative utterance transcript is gone — the barge baseline
      // must reset with it (#barge-everywhere).
      notifySpeechRecognizerReset();
      restartTimer = setTimeout(startRecognition, RESTART_DELAY_MS);
    }) as never),
  );

  subs.push(
    rec.addListener('error', ((ev: { error?: string; message?: string }) => {
      if (stopped || fired) return;
      const code = ev?.error ?? '';
      if (FATAL_CODES.has(code)) {
        voiceDebugLog(`wake engine fatal: ${code}`);
        teardown();
        if (code === 'not-allowed') opts.onNoMic();
        else opts.onUnavailable();
      }
      // Benign errors ("no-speech" etc.) are followed by an `end` event which
      // restarts recognition — nothing to do here.
    }) as never),
  );

  // Hold the mic for the listener's whole lifetime: playback mode-sets must
  // not flip the session to playback-only while this session is live, or the
  // driver can't be heard (and can't barge in) while the companion speaks.
  acquireMicHold();
  // expo-av mode changes REPLACE the session category options (dropping
  // defaultToSpeaker → quiet earpiece playback); re-assert ours after each.
  unregisterReassert = registerSessionReassert(() => {
    try {
      rec.setCategoryIOS?.(VOICE_SESSION_IOS as never);
    } catch {
      /* not iOS / module absent */
    }
  });
  startRecognition();
  if (stopped) return null; // start() threw synchronously

  // Liveness heartbeat: revive a session that died with no 'end'/'error'
  // event (Android playback stealing the audio input). Guarded so it never
  // double-starts: skips while a scheduled restart is already pending, and
  // re-checks stopped/fired after the async state read.
  if (typeof rec.getStateAsync === 'function') {
    let probing = false; // single probe/revival in flight at a time
    livenessTimer = setInterval(() => {
      if (stopped || fired || restartTimer || probing) return;
      probing = true;
      rec
        .getStateAsync!()
        .then((state) => {
          if (stopped || fired || restartTimer) return;
          // Only a fully 'inactive' session is dead — 'starting',
          // 'recognizing' and 'stopping' (which will emit 'end') are alive.
          if (state !== 'inactive') return;
          // A wake phrase already matched? The session died holding a
          // pending command — deliver it (mirrors the 'end' handler), never
          // discard the driver's words to a revive.
          if (matchedAt) {
            fire();
            return;
          }
          voiceDebugLog('wake session dead (no end event) — reviving');
          transcript = '';
          notifySpeechRecognizerReset();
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
      if (!stopped) teardown();
    },
  };
}
