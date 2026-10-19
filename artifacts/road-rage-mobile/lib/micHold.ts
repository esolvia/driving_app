/**
 * Mic hold (#barge-everywhere): while ANY speech recognizer is live (wake
 * listener, barge-in listener), audio playback must NOT reconfigure the
 * session to playback-only (`allowsRecordingIOS: false`) — on iOS that
 * yanks record capability out from under the recognizer, making the app
 * deaf exactly while the companion is speaking, which is when barge-in
 * matters. Playback mode-set calls read `micHeld()` instead of hardcoding
 * `false`.
 *
 * Zero native imports on purpose: wakeWordNative/bargeInNative and audio.ts
 * all import this, and unit tests import those files in plain node.
 */
let holds = 0;

export function acquireMicHold(): void {
  holds += 1;
}

export function releaseMicHold(): void {
  holds = Math.max(0, holds - 1);
}

/** True while at least one recognizer needs the mic to stay available. */
export function micHeld(): boolean {
  return holds > 0;
}

/**
 * Session re-assert registry: expo-av's setAudioModeAsync REPLACES the iOS
 * category options — even with allowsRecordingIOS:true it drops the
 * recognizer's `defaultToSpeaker`, routing playback to the quiet earpiece.
 * Live recognizers register a re-assert callback (setCategoryIOS with their
 * voiceChat + defaultToSpeaker config); playback calls reassertMicSession()
 * right after every mode change while the mic is held.
 */
type Reassert = () => void;
const reasserts = new Set<Reassert>();

export function registerSessionReassert(fn: Reassert): () => void {
  reasserts.add(fn);
  return () => {
    reasserts.delete(fn);
  };
}

export function reassertMicSession(): void {
  for (const fn of [...reasserts]) {
    try {
      fn();
    } catch {
      /* best-effort */
    }
  }
}

/** Test seam. */
export function __resetMicHoldForTests(): void {
  holds = 0;
  reasserts.clear();
}
