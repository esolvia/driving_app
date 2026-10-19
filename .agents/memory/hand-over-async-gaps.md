---
name: Hand-over async cancellation gaps
description: All the async windows in the voice pipeline where a map-tap hand-over can fire and be silently dropped or override the green indicator. Required 7 review rounds to close all gaps.
---

# Hand-over async cancellation gaps

**Why:** Every `await` in the voice pipeline is a window where a tap can fire. If the
cancellation signal (`pendingHandOverRef`, `bargeResolve`, `handOverResolve`) is not
consulted at every window, the driver sees green but the mic never opens promptly, OR
a stale reply starts playing over the open turn.

**How to apply:** Any new `await` added to `runVoiceCommand` or `speakAndWait` that
appears between the turn-start and the live recorder opening must check
`pendingHandOverRef.current` (or its equivalent) immediately after the await resolves.

## Closed gaps (all in `artifacts/road-rage-mobile/app/map.tsx`)

### 1. Before `runVoiceCommand` even sets `thinking`
Guard at the very top of `runVoiceCommand` (before `setVoiceTurn('thinking')`).
Covers: tap during `transcribeClip` or between `listenOnceRaw` and `runVoiceCommand`.

### 2. After `companionCacheReadyRef` await in `runVoiceCommand`
Guard after `await Promise.resolve(companionCacheReadyRef.current).catch(() => {})`,
which is the last async point before the streaming pipeline.
Restores `setVoiceTurn('listening')` (indicator was set to amber by the top-of-function code).

### 3. Streaming chat path — race settlement
`chatHandOverInterrupt` calls `bargeResolve?.('')` so the `Promise.race([streamAndPlay, bargeFired])` exits
immediately instead of waiting up to 45 s for the watchdog.
`turnHandedOver = true` blocks late audio chunks from calling `setVoiceTurn('speaking')`.

### 4. `speakAndWait` — race settlement
`handOverSignal` promise (resolved by `handOverInterrupt`) is added as a third racer in the
`streamSpeak` `Promise.race` so canned/fallback replies exit in <1 s instead of waiting 30 s.

### 5. `speakAndWait` — muted-path ordering
`pendingHandOverRef.current` is checked **before** the `!voiceOn` branch so a hand-over
during muted mode discards the reply rather than queuing it in `pendingVoiceTurnReplyRef`
for later replay.

### 6. Device-TTS fallback — inner `.then()` guard
The `companionCacheReadyRef.current.then()` continuation inside `speakAndWait` must
re-check `bargeCancelled` BEFORE calling `Speech.speak`. Without it a tap that fires while
hydration is pending lets stale speech start after the mic is already open.

## Source-pattern tests
`tests/tapToFinish.test.ts` — describe block "map.tsx hand-over integration guards"
covers all six gaps via source-string assertions. Use `'Speech.speak(text,'` (the call
signature) not `'Speech.speak'` when anchoring around that call — comments in the same
block mention it by name and fool `indexOf`.

## Brittle window-size issue
Several other test files slice `runVoiceCommand` by fixed character count. Adding guards
at the top of the function shifts every downstream pattern outside those windows. When
adding new guard blocks, bump window sizes in:
- `tests/rageLevelStaleness.test.ts` — three slices of ~20 000 chars
- `tests/rememberedPlaces.test.ts` — slice of ~13 000 chars
