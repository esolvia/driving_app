---
name: Silent startup rule
description: Product rule — the companion must never speak automatically at app open.
---
The driver (owner) explicitly requires NO spoken audio at app startup: no mount greeting, no spoken first-time buddy intro. The companion speaks only once genuinely live (drive events, voice chat).

**Why:** Auto-greetings double-played with static (mount greeting + buddy intro have separate playback paths) and the owner has asked twice for silence at open.

**How to apply:** The first-time intro is a visible cue only. A guard test in the mobile tests ("startup is SILENT") fails if streamSpeak/PcmCollector/fireEvent('greeting') reappear in map.tsx's greeting effect. Don't add any new speech path that fires on mount.
