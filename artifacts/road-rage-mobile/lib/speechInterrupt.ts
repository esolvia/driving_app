/**
 * Global speech-interrupt registry (#barge-everywhere): makes EVERY companion
 * speech path interruptible, not just streamed chat replies.
 *
 * While a quip / nav callout / canned line is playing, the speaker registers
 * itself here. The always-on wake-word recognizer (wakeWordNative.ts) feeds
 * every interim transcript through offerBargeTranscript(); when the transcript
 * looks like the driver deliberately talking over her (shouldBargeIn), the
 * registered speaker's interrupt() fires once and playback stops.
 *
 * Pure, relative-import-only module so it stays esbuild-test-safe.
 */
import { createGenericBargeConfirmer } from './bargeIn';

export interface SpeechInterruptTarget {
  /** Text of the line currently being spoken (echo-filter reference). */
  getSpokenText: () => string;
  /** Stop playback NOW. Called at most once per registration. */
  interrupt: () => void;
}

let target: SpeechInterruptTarget | null = null;

/** Latest transcript seen from the recognizer's current utterance. Continuous
 *  sessions grow one cumulative transcript per utterance — words spoken
 *  BEFORE a line registered (e.g. the sentence that interrupted the previous
 *  line) must not interrupt the new line too. */
let lastTranscript = '';
/** Transcript snapshot taken when the current target registered. */
let baselineTranscript = '';
/** Clock source — injectable for tests; production always uses Date.now. */
let _now: () => number = Date.now;
/** Temporal confirmation (#false-barge): generic speech must show up in two
 *  consecutive growing interim results before it interrupts; deliberate
 *  commands ("stop", "quiet") stay instant.
 *
 *  Created WITHOUT playbackStartedAt at registration time — the grace window
 *  is armed later via notifyNavAudioStarted() when audio is actually audible.
 *  This prevents a 500ms+ TTS fetch delay from exhausting the entire grace
 *  window before the first syllable plays. */
let confirmer = createGenericBargeConfirmer(_now);

/**
 * The recognizer finished/reset its utterance (session end/restart) — the
 * next transcript starts fresh.
 */
export function notifySpeechRecognizerReset(): void {
  lastTranscript = '';
  baselineTranscript = '';
  confirmer.reset();
}

/**
 * Register the currently speaking line. Returns an unregister function —
 * callers MUST call it when playback ends (finally block) so a stale target
 * can never swallow a later interrupt.
 *
 * The confirmer is reset WITHOUT a playbackStartedAt here — the grace window
 * (BARGE_GRACE_MS) is not yet active.  Call notifyNavAudioStarted() once the
 * first audio chunk is actually audible to arm it.  This decoupling ensures a
 * slow TTS fetch (500ms+) does not exhaust the window before any sound plays,
 * and also allows the driver to cancel a pending line before it starts.
 */
export function registerSpeechInterruptTarget(
  t: SpeechInterruptTarget,
): () => void {
  target = t;
  // Anything already in the recognizer's cumulative transcript predates this
  // line — only NEW words may interrupt it.
  baselineTranscript = lastTranscript;
  // Fresh confirmer without playbackStartedAt — grace window arms at audio onset.
  confirmer = createGenericBargeConfirmer(_now);
  return () => {
    if (target === t) target = null;
  };
}

/**
 * Arm the BARGE_GRACE_MS grace window for the currently registered line.
 *
 * Called by speak() in map.tsx when the first audio chunk arrives (PCM path)
 * or right before Speech.speak fires (device-TTS fallback).  This ties the
 * grace window to actual audio onset rather than TTS-fetch start, so a 500ms+
 * network delay cannot exhaust the 500ms window before the first syllable is
 * audible — which was the original bug this task set out to fix.
 *
 * Recreating the confirmer also resets any pending temporal-confirmation state
 * that accumulated during the fetch delay, preventing pre-onset ambient noise
 * from instantly confirming a barge right as audio begins.
 */
export function notifyNavAudioStarted(): void {
  confirmer = createGenericBargeConfirmer(_now, _now());
}

/** True when some speech is currently registered as interruptible. */
export function hasSpeechInterruptTarget(): boolean {
  return target !== null;
}

/**
 * Offer a recognizer transcript as a possible driver interruption.
 * Returns true when it interrupted the current speech.
 */
export function offerBargeTranscript(text: string): boolean {
  lastTranscript = text;
  const t = target;
  if (!t) return false;
  // Strip the words that were already on the transcript when this line
  // registered — only speech uttered DURING the line counts. If the
  // recognizer revised earlier words (no longer a prefix), fall back to the
  // full text rather than silently ignoring genuine new speech.
  let effective = text;
  if (baselineTranscript) {
    if (text.length <= baselineTranscript.length) return false; // nothing new
    if (text.toLowerCase().startsWith(baselineTranscript.toLowerCase())) {
      effective = text.slice(baselineTranscript.length);
    }
  }
  if (!confirmer.offer(effective, t.getSpokenText())) return false;
  target = null; // fire at most once per registration
  try {
    t.interrupt();
  } catch {
    /* stopping playback must never crash the recognizer loop */
  }
  return true;
}

/** Test seam: inject a clock so grace-window timing can be controlled. */
export function __setClockForSpeechInterruptTests(clockFn: () => number): void {
  _now = clockFn;
}

/** Test seam: clear any registered target between tests. */
export function __resetSpeechInterruptForTests(): void {
  target = null;
  lastTranscript = '';
  baselineTranscript = '';
  _now = Date.now;
  confirmer = createGenericBargeConfirmer(_now);
}
