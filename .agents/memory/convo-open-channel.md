---
name: Open-channel conversation mode
description: Voice UX rule — one wake phrase opens a multi-turn conversation; the mic loop keeps cycling until an end phrase, silence, cap, or unmount.
---

Rule: the companion conversation is an open channel. One "Hey Buddy" (or avatar tap) starts it; after each reply the mic re-opens automatically. Never regress to requiring the wake phrase per sentence.

**Why:** the wake-phrase-per-sentence flow was the user's #1 complaint ("not like talking to a friend at all").

**How to apply:**
- Channel closes on: explicit hang-up phrases (unanchored regex), ambiguous closers ("that's it", "I'm done") ONLY as a whole utterance (anchored regex — mid-sentence must not hang up), two silent 5s listens in a row, a hard turn cap, or screen unmount (cancel ref).
- Cancellation must be re-checked after EVERY network await inside the loop (e.g. transcription) — a transcript resolving post-unmount must never speak/navigate.
- Chat context flows via the rolling voice history; the busy flag is held for the whole conversation so the wake loop and nav quips stay deferred (quips are one-deep, newest-wins).
- Nav intents mid-conversation hand off to the map and close the channel (otherwise the route quip gets recorded as the driver's next sentence).
- Guard tests exist (convo mode test file) that grep this wiring — keep them updated on refactor.

**Proactive check-ins (#proactive-convo):** every other idle-jab slot (idleCheckInNextRef, reset true in stopDrive) fetches an 'idle' quip with an end-with-a-question context and hands it to openTopicConvo → speaks then opens the mic. Gen-guarded on success AND failure. Keep-awake: activateKeepAwakeAsync('drive') at drive starts, deactivate in stopDrive, keepAwakeWantedRef guards the async race. iOS UIBackgroundModes is ['audio'] only — 'location' without a background task/Always permission is useless; true locked-phone nav not implemented.
