---
name: characterHint persona fallback
description: How the app avoids silently reverting to Karen when the companion profile can't be loaded
---
Every rage endpoint body may carry optional `characterHint` (the client's cached `companion_character_type` AsyncStorage key). Server `rage.ts synthesizeProfileFromHint` uses it ONLY when the real profile is absent (no/expired token, DB error, no row) to synthesize a conservative profile (mild profanity, no sexual content, kid-safe types clamped to none). Real profile always wins; hint === 'karen' is ignored (Karen IS the legacy default path, so the hint can never relax anything an unauthenticated client couldn't already get).

Mobile injection points: `rageApi.sseEvents` (auto-injects from AsyncStorage), `buildQuipBody` callers (map fireEvent, gate greeting/forecast), `RagingModal` rant body.

**Why:** the "preacher spoke like Karen" bug — profile load failures silently fell back to full Karen persona/voice.

**How to apply:** any NEW speech endpoint must accept characterHint (add to openapi.yaml, regen) and use `tryLoadCompanion` which handles the fallback.

Cold-start gotcha: `companionCharacterRef` starts as 'karen'; any speech fired on mount (greeting, intro) MUST await `companionCacheReadyRef.current` first or it races AsyncStorage hydration and sends hint 'karen' — the real-user "preacher greeted me like Karen" bug.
