---
name: Companion voice cache pattern
description: Rules for the atomic character+sex voice snapshot and device-TTS fallback register
---
Rule: the companion's pre-profile voice state is ONE versioned JSON AsyncStorage record (`companion_voice_profile`, `{v:1, character, sex}`), written in a single setItem. Never split coupled cache fields across keys — separate writes can be torn by an app kill and pair a new character with a stale sex.

**Why:** two-key caching was rejected in review: a torn write could make a male companion briefly speak in the female register after restart.

**How to apply:**
- The legacy raw `companion_character_type` key is kept ONLY for gate.tsx's kid-safe check; never use it for sex/voice.
- Unknown/unresolved sex must map to the NEUTRAL device-TTS register (lib/fallbackVoice.ts), never female.
- Device-TTS fallbacks must await the hydration promise, and speak()'s busy flag must be held until Speech.speak onDone/onError — otherwise queued lines overlap the fallback utterance.
