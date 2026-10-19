---
name: Conversation latency pipeline
description: How voice-turn latency was cut — end-of-speech metering, sentence-pipelined TTS, one-round-trip chat+audio
---

Three changes replaced the old ~5s-plus voice-turn lag:

1. **End-of-speech detection** (`lib/endOfSpeech.ts`, pure/zero-import): recordings use `startRecording({metering:true})` and a 150ms poll; a turn ends 1.5s of silence AFTER speech (speech ≥ -35 dBFS), no-speech bail at 5s (keeps the two-idle ~10s channel-close contract), 12s hard cap, fixed-5s fallback when the platform reports no metering. Never revert to a fixed recording window.
2. **Sentence-pipelined TTS** (api-server rage.ts `createSentenceTTSQueue`): completed sentences are synthesized while the LLM still streams. Policy: stop-on-failure (never skip a middle sentence and continue); abbreviation-aware boundaries (Mr./Dr./Ave. don't split); Murf calls chained serially to preserve audio order. Duo (catladies) cannot pipeline — speaker tags may split. Voice replies must pass refusal validation before any text or audio is emitted.
3. **One round-trip chat+audio**: `/openai/rage/messages` accepts an out-of-schema `speak:true` flag (read manually — zod schema is codegen'd); mobile `streamChatWithAudio` plays chunks via StreamingPcmPlayer. On any stream error, `player.end(); await playPromise` BEFORE fallback speech or audio overlaps.

**Why:** driver complained turns felt like walkie-talkie, but also must never be cut off mid-pause — 1.5s silence is the chosen trade-off.

**How to apply:** keep pipelining only where refusal validation can gate every emitted chunk before speech begins.

Mobile voice turns intentionally transcribe first and then use the text chat + audio stream. Do not recreate a separate speech-to-speech client wrapper for the server's legacy voice endpoint.

**Why:** the unused parallel client path had no app caller, so its event contract could drift unnoticed while the real conversation flow evolved.

**How to apply:** extend the active chat + audio pipeline for new mobile voice behavior. Only add a speech-to-speech client again as an explicit migration with end-to-end contract coverage.

## Stutter/gap fixes (Aug 2026)
- Server sentence queue now PREFETCHES Murf synthesis (max 2 in flight) while emitting audio strictly in sentence order via per-job chunk buffers + emit chain (createSentenceTTSQueue signature is (synth(text,emit), emit)). Stop-on-failure now means "never emit after a failed sentence" — a prefetched Murf call may still fire.
- Native StreamingPcmPlayer double-buffers segments: next WAV is written+loaded (shouldPlay:false) while current plays; stop() wakes buffer waiters via notify; finally-block unloads any prefetched-but-unplayed Sound (leak fix from review).

## Aug 2026 retune
- End-of-speech silence 1000→650ms→450ms, metering poll 150→100→60ms, playback head start 0.5s→0.35s→0.25s (safe now that client double-buffers + server prefetches sentences). Driver has rejected 1.5s and 1s as too slow — don't raise these without asking. 450ms/0.25s are near the floor: below ~400ms silence a normal breath gets clipped; below ~0.25s head start the first segment risks underruns (watch for "stream underrun" voice-debug lines before lowering further).
- Stage timing instrumentation: `voiceTurnTimingStart/Mark` in `lib/voiceDebug.ts` anchor t0 at end-of-speech and log every stage (clip-ready → transcript → ai-request → first-text → first-audio → audible) in the voice-debug overlay; server logs "rage timing:" lines (transcriptMs/firstDeltaMs/firstAudioMs/totalMs) in /messages and /voice-messages. Use these before guessing where latency goes.
