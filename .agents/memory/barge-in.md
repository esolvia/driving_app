---
name: Barge-in (interrupt her mid-reply)
description: How the driver can talk over the companion — echo-safe recognizer during playback, hard-stop player, transcript flows as the next turn
---

While a reply is streaming/playing, an expo-speech-recognition continuous session runs. It may start only AFTER the player signals its playback audio-session mode is set (`StreamingPcmPlayer.playbackModeSet` readiness promise — never a timer): its `playAndRecord + voiceChat` echo-cancelled session must be the one that sticks, and slow chunks or a blocked serialized playback queue delay the player's mode set arbitrarily. Accepted interruptions call `StreamingPcmPlayer.stop()` (hard stop: drops buffer, aborts the in-flight segment via `segmentAbort` so it never waits out the safety timer, resolves 'interrupted' — callers must never route a driver interruption into the foreground-resume replay path), then the settled transcript is returned by `runVoiceCommand` and consumed by `convoLoop(pending)` as the next turn — no re-recording (re-recording loses the utterance onset).

Echo safety is two-layer and both must pass: OS AEC (voiceChat mode) + text filter `shouldBargeIn()` in lib/bargeIn.ts (single word must be an INTERRUPT_WORD; multi-word rejected if ≥70% of tokens appear in the reply text streamed so far).

**Rules:**
- Never let a stray recognized syllable cut her off — keep the single-word whitelist gate.
- `onInterrupt` only means “stop playback”; the settled words arrive later through `onCommand`. After any accepted interrupt, keep the listener alive and wait for `onCommand` with the bounded max-wait before teardown/return, or the next conversation turn is silently dropped.
- Barge-in is best-effort: any recognizer failure must degrade to the pre-barge-in behavior, never block the turn — and no recognizer session may outlive the turn.
- Thresholds (settle 700ms, echo overlap 0.7) are untuned on real devices/loud speakers — expect device-tuning follow-up.

**Mic hold (quiet-mic root cause):** playback used to call `setAudioModeAsync({allowsRecordingIOS:false})`, stripping record capability from the AVAudioSession WHILE recognizers were live — the app was deaf exactly during companion speech, which is why barge-in "didn't work" on device. Fix: lib/micHold.ts hold counter; wake/barge listeners acquire/release for their lifetime; ALL `allowsRecordingIOS` playback/reset sites pass `micHeld()`. Never reintroduce a hardcoded `allowsRecordingIOS: false`.

**Speaker routing:** expo-av mode changes REPLACE iOS category options and drop `defaultToSpeaker` → quiet earpiece playback. Live recognizers register a session re-assert (`setCategoryIOS(VOICE_SESSION_IOS)` from wakeWordNative) via micHold's `registerSessionReassert`; playback calls `reassertMicSession()` after every mode set while held. The wake listener now starts with the same voiceChat/defaultToSpeaker/mixWithOthers iosCategory as the barge listener (AEC while always-on).

**Gotcha:** mobile guard tests grep runVoiceCommand with fixed char windows; inserting code there breaks them — widen windows, don't restructure to appease them.

**Barge-everywhere:** ALL speech paths are interruptible, not just streamed chat replies. Quips/nav callouts (speak()) register with lib/speechInterrupt.ts; the always-on wake recognizer feeds transcripts through offerBargeTranscript() — never start a second recognizer session while wake is running (singleton native module). speakAndWait runs its own listener only because wake is paused during voice turns; the chat turn's listener must be stopped before its speakAndWait fallback. Strong stop words (stop/quiet/hush…) bypass the echo filter by design. Cumulative-utterance baseline in speechInterrupt prevents line A's interrupting sentence from also killing line B; deferred device-TTS fallbacks must check the cancelled flag before Speech.speak.

## Hardening (Aug 2026)
- startBargeInListener now REQUESTS speech permission once per session if not granted (wake-word-off users otherwise had barge-in permanently dead); all null-return paths voiceDebugLog a reason; sync start() throw gets ONE retry after RESTART_DELAY_MS before teardown (micHoldLifecycle test reflects the retry contract).

**Barge window (Aug 2026):** 400ms confirm window was too tight for real-phone interim cadence (~0.5-1s) — talk-over never fired. Now 2000ms + instant accept for 5+ token interims (ONLY with a non-empty spoken-text echo reference), and confirmation requires the second interim to CONTINUE the same utterance (≥70% pending-token reuse), never two unrelated fragments. Bare wake word now opens the mic silently — no spoken "I'm listening" (guarded by #silent-summon comment).

**Stop-everything (Aug 2026):** bottom-nav companion portrait tap = universal stop (stopAllSpeechNow in map.tsx): stops convo+nav players, bumps navSpeakGen + playback epoch, clears pending refs, unloads mic, and stops ALL live barge handles via activeBargeHandlesRef (owning turns take 30-45s to reach finally). Quiet tap still opens portrait card. listenOnce/listenOnceRaw check convoCancelRef right after startRecording (late-recorder race). Settings has SHARE VOICE LOG chip (buffer 40 lines); bargeInNative logs 'barge-in listening' on successful start — absence in a shared log means the recognizer never started on-device.

**Silent session death (field: "she doesn't listen while talking"):** on Android the recognizer can die with NO end/error event when expo-av playback grabs the audio input. Both wake and barge listeners now run a 5s liveness heartbeat (getStateAsync → 'inactive' → revive; deliver a pending wake/command instead of reviving). Every consumed restart timer must null itself (startRecognition clears it) or the heartbeat is blocked forever. "shut up"/"shutup"/"silence" are strong silencing commands; bare 'shut' deliberately excluded (echo self-silence).
