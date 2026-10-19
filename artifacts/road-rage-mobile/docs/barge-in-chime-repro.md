# Barge-in grace window — notification-chime repro script

Verifies that a notification chime (SMS ding, calendar alert, etc.) transcribed
as a silencing command **cannot** cut the companion off during the first 500 ms
of her reply, while a genuine spoken "stop" at ~600 ms still works immediately.

Unit coverage is already in `tests/bargeIn.test.ts` (grace-window suite).
This document covers the on-device smoke test and the production-log check that
confirms `playbackStartedAt` is captured at the right moment.

---

## Pre-flight (scripted)

Run these before touching a real device:

| # | Check | Command | Pass condition |
|---|-------|---------|----------------|
| S1 | Grace-window unit tests | `pnpm --filter @workspace/road-rage-mobile run test` | All grace-window tests pass (search output for `grace window`) |
| S2 | Typecheck | `pnpm --filter @workspace/road-rage-mobile run typecheck` | Clean (0 errors) |

---

## Setup

1. Install a **debug build** on an **iOS or Android device** (physical hardware —
   simulators do not reproduce real ASR behavior accurately).
2. Open **Settings → Companion → DEBUG** — enable the voice debug overlay.
   The overlay streams `voiceDebugLog` output in real time.
3. Have a **second device or computer** ready to trigger a notification sound
   (see "Triggering a chime" below).
4. Pick a destination and start a short drive or tap **Simulate Drive** so the
   companion is actively navigating.
5. Tap the mic / say the wake word to open a voice turn and let her begin a
   reply (state chip: `speaking`).

### Triggering a chime

| Platform | Method |
|----------|--------|
| iOS Simulator | Device menu → **Trigger Push Notification** (fires the default iOS ding) |
| Android Emulator | `adb shell cmd notification post -S bigtext -t "Test" TestPkg 1` |
| Real device (any) | Send yourself an SMS or calendar reminder from the second device the moment she starts speaking |
| Any | Play a short beep/ding sound file from a laptop speaker held close to the phone mic |

---

## Step 1 — Chime must NOT cut her off (grace window active)

**Goal:** a notification sound during the first 500 ms of her reply is silently
discarded even if the on-device ASR transcribes it as "stop" or "quiet".

1. Trigger a chime **within ~300 ms** of the moment she starts speaking
   (watch the state chip flip from `thinking` → `speaking` as your cue).
2. Observe:
   - She **continues speaking** without interruption. ✅
   - The debug overlay shows:
     ```
     barge-in armed t=NNNNN grace=500ms
     barge-in rejected (echo/weak): "stop"   ← or "quiet", "ding", etc.
     ```
   - No `barge-in accepted` line appears within 500 ms of the arm timestamp. ✅

**Fail condition:** She stops speaking before finishing her reply within 500 ms
of playback start.

### Reading the timestamps

```
barge-in armed t=42100 grace=500ms          ← arm time: epoch % 100000 = 42100
barge-in rejected (echo/weak): "stop"       ← fired at some t=42350
```

Delta = 42350 − 42100 = **250 ms** → inside the grace window → correctly rejected.

If the chime arrives AFTER 500 ms the delta will be ≥ 500 and the rejection
will be due to echo/noise filtering, not the grace window — that is also fine
and expected.

---

## Step 2 — Spoken "stop" at ~600 ms must silence her immediately

**Goal:** the grace window expires at 500 ms; a genuine driver command spoken
immediately after must still work.

1. Wait until she has been speaking for **roughly 600 ms** (about half a
   second after the state chip shows `speaking`).
2. Say **"stop"** clearly and directly at the phone mic.
3. Observe:
   - She **stops speaking immediately** (well under 1 s from your word). ✅
   - The debug overlay shows:
     ```
     barge-in accepted t=MMMMM: "stop"
     ```
   - `MMMMM − NNNNN ≥ 500` (the accepted timestamp is at least 500 ms after
     the arm timestamp). ✅

**Fail condition:** She ignores "stop" after the 600 ms mark, or requires
multiple attempts.

---

## Step 3 — Regression: commands work normally without a grace window

Confirm the fix did not accidentally gate all barge-in:

1. Let her speak for **2+ seconds** (well past the grace window).
2. Say **"stop"** or **"quiet"**.
3. She stops within ~500 ms of your word. ✅

---

## What to capture for QA sign-off

Copy the relevant debug overlay lines into a comment on the task:

```
barge-in armed t=NNNNN grace=500ms
barge-in rejected (echo/weak): "stop"   ← delta < 500ms (Step 1)
barge-in accepted t=MMMMM: "stop"       ← delta ≥ 500ms (Step 2)
```

All three lines present with correct deltas = **PASS**.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| No `barge-in armed` line in overlay | Debug logging not enabled, or build is stale | Toggle DEBUG off/on in Settings; rebuild if needed |
| `barge-in accepted` appears < 500 ms after arm for "stop" | Grace window not firing — `startBargeInListener` may be called before `playbackModeSet` resolves | Check `map.tsx`: the call must be inside `player.playbackModeSet.then(...)` |
| Chime triggers barge but at > 500 ms | The notification arrived too late — move it earlier in the test | Retry with a faster cue |
| "stop" at 600 ms is not accepted | Echo filter misclassifying the word | Check REPLY text; "stop" in STRONG_INTERRUPT_WORDS bypasses echo filter — should never be rejected post-grace |
| Overlay shows nothing | Voice debug logging disabled or wrong build | Settings → Companion → DEBUG toggle; confirm dev build |
