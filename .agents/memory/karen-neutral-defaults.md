---
name: Karen demoted — neutral defaults
description: Karen is an ordinary character; all no-profile/unknown paths resolve to the neutral "buddy" persona (NEUTRAL_DEFAULTS), never Karen.
---

Rule: any missing/failed/unknown companion profile path (server prompts, characterHint synthesis, DB auto-create, mobile wake word, portraits, UI copy) must resolve to the neutral "Buddy" persona (`NEUTRAL_DEFAULTS`, character_type `'buddy'`, deliberately NOT in VALID_CHARACTER_TYPES so it routes to the neutral base), never Karen.

**Why:** Karen used to be hardcoded as the app default in ~15 places, causing her to "butt in" on users who picked other companions (startup, offline fallback, failed profile loads, wake word).

**How to apply:** New speech/UI paths must gate Karen behavior on a strict `character_type === 'karen'` check from a *resolved* profile (or an explicit `characterHint: 'karen'`). Event prompts are character-neutral (describe the event, "react in character"); Karen's flavor lives only in her own base. Guard test: `api-server/src/routes/openai/no-karen-default.test.ts`. Note: "road rage" as a phrase is app-feature naming, not a Karen marker — scan for her BASE opener instead.
