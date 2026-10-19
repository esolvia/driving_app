---
name: Voice-nav tag handoff
description: How the AI sets navigation hands-free and the race rules around it
---
The companion sets the map destination via a leading `[NAVIGATE: query]` tag in her reply (server `lib/navTag.ts` filter strips it from text/TTS and emits SSE `type:'navigate'`; prompt block `NAV_TAG_PROMPT` only added when speak/voice).

**Why:** the driver must never be told to type a destination — hands-free is the product promise; and an interrupted/hushed turn routing anyway was a review-caught race.

**How to apply:** any new consumer of the navigate event must keep the handoff TURN-SCOPED: hold the query in a turn-local, commit only if the turn ends clean (no barge-in, no tap-to-hush/`convoCancelRef`), and re-check the cancel flag after every await before routing. Route silently (`navigateVoiceDest(q, true)`) — she already confirmed out loud. Tapping her bubble while a conversation is active ends it (`onTalkPress` → endConvoNow), never starts a new turn.
