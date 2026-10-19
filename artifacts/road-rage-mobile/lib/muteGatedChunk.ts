/**
 * Mute-gated audio chunk handler for pipelined TTS paths.
 *
 * Returns an `onAudioChunk` callback: while `voiceOnRef.current` is true (or
 * `forceAudio` is set), chunks are forwarded to `player.add()`.  The first
 * chunk that arrives while muted causes `player.stop()` to be called once,
 * then all subsequent muted chunks are silently discarded.
 *
 * Used by all three TTS paths in map.tsx:
 *   - speak()          – nav quips / verdicts
 *   - speakAndWait()   – canned voice-turn lines
 *   - runVoiceCommand  – sentence-pipelined AI chat
 *
 * Exported for unit-testing in isolation (no React, no native deps).
 */
export function muteGatedChunkHandler(
  player: { add: (b64: string) => void; stop: () => void },
  voiceOnRef: { current: boolean },
  forceAudio: boolean,
): (b64: string) => void {
  // Track whether we've already issued the stop so it fires at most once
  // even when many chunks arrive after the mute toggle.
  let stopped = false;
  return (b64: string) => {
    if (!voiceOnRef.current && !forceAudio) {
      if (!stopped) {
        stopped = true;
        player.stop();
      }
      return; // discard chunk — muted
    }
    player.add(b64);
  };
}
