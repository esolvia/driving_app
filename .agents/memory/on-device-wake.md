---
name: On-device wake word
description: Wake phrase is spotted locally via continuous speech recognition; the server clip loop exists only as a fallback.
---
Decision: "Hey Buddy" detection runs on-device (expo-speech-recognition continuous mode); the record-clip → server STT loop is fallback-only (web, Expo Go, no OS recognizer, fatal engine errors). Wake is enabled on web too — it just uses the fallback there.

**Why:** server STT light-up was bounded by clip length + network + Whisper; the driver wanted ~1s.

**How to apply:** never import the speech-recognition module statically from shared/test-reachable code (lazy require with a test seam); wake should fire only after the interim transcript settles or finalizes so the command rides along in one utterance; a fresh EAS build is required before the native path exists on a device.
