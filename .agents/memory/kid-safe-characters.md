---
name: Kid-safe characters
description: kid/dragon/bad_kid companions and the kid-safety enforcement rules
---
New companion ids: `kid`, `dragon`, `bad_kid` (kid-level personas that tell original stories and sing original songs — never copyrighted lyrics).

**Rule:** kid-safety is enforced at EVERY layer, not just prompts:
- Mobile: `KID_SAFE_CHARACTERS` / `NO_SPICE_CHARACTERS` (adds reverend, zen) + `hidesSpicePages()` in WizardContext; wizard skips + entry-guards step5/step6; hydration and submit clamp levels to none.
- Server: `KID_SAFE_CHARACTER_TYPES` exported from persona.ts; companion profile writes AND reads clamp profanity/sexual levels to none; prompt builder clamps again.
- Startup race: map.tsx seeds companionCharacterRef from AsyncStorage key `companion_character_type` and characterFallback returns neutral lines until the profile resolves; gate.tsx skips the Karen rant for cached kid-safe characters.

**Why:** review found Karen profanity could leak to kid profiles via startup races, legacy DB rows, and deep-linked wizard pages. Any new speech path must route fallbacks through `characterFallback`, never `getFallbackQuip` directly.

Dragon has a single portrait (no sex/ethnicity variants) — special-cased in companionPortraits.ts.

**Voices:** kid/bad_kid use ElevenLabs premade childlike voices Gigi (jBpfuIE2acCO8z3wKNLl) and Mimi (zrHiDhphv9ZnVXBqCLjz) — the API key lacks `voices_read` permission, so the voice library can't be browsed; test candidate voice IDs with a direct TTS call instead. The "patrick" voice ID in VOICE_ID_MAP 404s (coach:male, motivator:nonbinary likely silent) — user cancelled the fix task, left as-is.
