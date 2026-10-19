/**
 * Tap-talk state decision for the map-tap talk toggle (#map-tap-talk).
 *
 * Pure, zero-import module — esbuild-test-safe and unit-testable outside
 * React. The single/double-tap ROUTING lives in the map component; this
 * module is only the per-state ACTION decision for a single tap.
 *
 * Resulting intuitive color loop:
 *   red (hers) —[tap once]→ green (yours) —[tap once]→ red (she answers)
 */

export type VoiceTurnState = 'idle' | 'listening' | 'thinking' | 'speaking';

/**
 * What a single map tap should do, given the current voice-turn state.
 *
 * - 'tap-to-finish'  Mic is GREEN (driver's turn). End the recording NOW and
 *                    send whatever was heard — no need to wait for the 450 ms
 *                    silence gate. Indicator flips green → red while she thinks.
 * - 'hand-over'      She is speaking or thinking (red / amber indicator). Cut
 *                    her reply short and give the mic to the driver; indicator
 *                    flips to green immediately.
 * - 'open-mic'       Everything is quiet (idle). Open the mic for the driver.
 */
export type TapTalkAction = 'tap-to-finish' | 'hand-over' | 'open-mic';

/**
 * Decide what a single map tap should do.
 *
 * @param voiceTurnBusy  True whenever a voice turn is in progress (listening,
 *                       thinking, or speaking). Mirrors `voiceTurnBusyRef`.
 * @param voiceTurn      The visible indicator state — distinguishes "driver's
 *                       turn (green / listening)" from "her turn (amber/red)".
 */
export function decideSingleTapAction(
  voiceTurnBusy: boolean,
  voiceTurn: VoiceTurnState,
): TapTalkAction {
  if (!voiceTurnBusy) return 'open-mic';
  // A turn is in progress. If the indicator is already green the driver owns
  // the mic — tap again to finish their turn early.
  if (voiceTurn === 'listening') return 'tap-to-finish';
  // voiceTurn === 'thinking' | 'speaking': she owns the channel — hand over.
  return 'hand-over';
}

/**
 * What a double map tap should do.
 *
 * - 'end-conversation'  Any speech or voice turn is live. Silence her and
 *                       close the channel immediately.
 * - 'summon-companion'  Everything is quiet. Invite her to open with a
 *                       question — driver wants her to talk first.
 * - 'blocked'           The tap happened too soon after a map pan/pinch/zoom;
 *                       the gesture guardrail suppresses it.
 */
export type DoubleTapAction = 'end-conversation' | 'summon-companion' | 'blocked';

/**
 * Decide what a map double-tap should do.
 *
 * Pure, zero-side-effect function — safe to call from any thread or test.
 *
 * @param anyVoiceActive    True when ANY audio or voice turn is active
 *                          (voiceTurnBusy || navSpeakBusy || activeTurnPlayer
 *                           || activeNavPlayer). The caller is responsible for
 *                          OR-ing all four busy signals.
 * @param msSinceGesture    Milliseconds elapsed since the last map
 *                          pan/pinch/zoom gesture stamped the guardrail.
 * @param gestureCooldownMs Taps are suppressed while msSinceGesture is below
 *                          this threshold (MAP_TAP_GESTURE_COOLDOWN_MS).
 */
export function decideDoubleTapAction(
  anyVoiceActive: boolean,
  msSinceGesture: number,
  gestureCooldownMs: number,
): DoubleTapAction {
  // Ending live speech is ALWAYS allowed — on Android the native double-tap
  // zoom animation stamps the gesture guardrail before our handler runs, so
  // cooldown-gating this path would permanently block "double tap to end the
  // conversation" (#double-tap-android). Silencing her is never harmful.
  if (anyVoiceActive) return 'end-conversation';
  if (msSinceGesture < gestureCooldownMs) return 'blocked';
  return 'summon-companion';
}
