# Hands-free "Hey Rager" — end-to-end test checklist

Verifies the wake word → transcribe → chat → avatar-speaks loop on a device
running the Expo app. Run the scripted checks first, then walk through the
on-device checklist in a quiet room, then (optionally) on an actual drive.

## Scripted checks (run from repo root)

| # | Check | Command | Pass condition | Last run |
|---|-------|---------|----------------|----------|
| S1 | Wake regex + `extractCommand` unit tests | `pnpm --filter @workspace/road-rage-mobile run test` | 15/15 pass | ✅ 2026-08-03, 15 pass |
| S2 | Transcribe endpoint alive | `curl -X POST https://$REPLIT_DEV_DOMAIN/api/openai/rage/transcribe -H 'Content-Type: application/json' -d '{"audio":"<base64 wav>"}'` | HTTP 200, `{"text": ...}` | ✅ 2026-08-03, 200 `{"text":""}` for a 440 Hz tone (no speech → empty transcript, correct) |
| S3 | Typecheck after wake-word refactor | `pnpm --filter @workspace/road-rage-mobile run typecheck` | clean | ✅ 2026-08-03 |

## On-device checklist (Expo app, mic + speaker on)

Setup: open the map screen, enable the wake toggle in settings, keep the
avatar panel connected. Watch the voice-turn state chip (idle / listening /
thinking / speaking) while testing.

**Before testing:** tap the **DEBUG** chip in settings. The overlay's first
line shows the active wake engine:
- `✅ wake engine: ON-DEVICE (sub-second)` — native recognizer is linked and
  available; expect ~0.5–1 s light-up after "Hey Buddy" finishes.
- `⚠️ wake engine: CLIP-LOOP fallback (~4 s)` — native module not available
  on this build/device; light-up takes one 3-second clip window + transcription.
  Also look for `wake: native unavailable → clip loop` in the log.

### 1. Wake detection
- [ ] Say **"Hey Buddy"** (bare phrase) → haptic buzz within **~0.5–1 s** on
      a native build (ON-DEVICE engine); ~4–8 s on clip-loop fallback.
- [ ] Say **"Hey Rager, where should I eat?"** → haptic buzz, then she answers the question. One shot, no follow-up prompt.
- [ ] Say bare **"Rager!"** → wakes.
- [ ] Say **"hey raider"** / **"hey razor"** (deliberate mumble) → still wakes (mis-transcription tolerance).
- [ ] Say **"my rage level is high"** and **"grab the razor"** → must NOT wake (loose variants require "hey").
- [ ] Talk normally about driving for 30 s without her name → never wakes.

### 2. Silence gating (no wasted transcription calls)
- [ ] Sit silent for 60 s with wake enabled. Tail the API server logs: **zero** `/rage/transcribe` requests should arrive (clips below −45 dBFS are skipped).
- [ ] Speak once → exactly one transcribe request for that clip window.

### 3. Name-only follow-up (5 s listen)
- [ ] Say only **"Hey Rager."** → she replies "What. You said my name, so talk." then the mic reopens (state = listening) for ~5 s.
- [ ] Give a command in that window → she answers it.
- [ ] Stay silent in that window → she says the "summoned me and said nothing" line, then returns to idle and the background wake loop resumes.

### 4. She doesn't hear herself
- [ ] During her reply (state = speaking), the wake loop is paused — saying "hey rager" mid-reply does nothing until she returns to idle.
- [ ] After a full turn, wake loop resumes: "hey rager" works again.

### 5. Nav insults stay muted during a voice turn
- [ ] Start a **simulated drive**, then trigger a voice turn. While she's listening/thinking/speaking, pass a turn point on the route → no nav line plays over her (dropped by the busy guard).
- [ ] After the turn ends, subsequent nav events speak normally again.

### 6. Avatar speaks the reply
- [ ] With the avatar connected, her voice-turn reply comes out of the avatar stream (lips move), not the local TTS.
- [ ] Kill the avatar (toggle off) → replies fall back to local TTS audio.

### 7. Manual mic button parity
- [ ] Tap the TALK/mic button → same listen → think → speak flow without needing the wake word.

## Known limitations (by design, verify they're acceptable)
- **ON-DEVICE engine**: wake latency ~0.5–1 s (bare phrase fires after 100 ms
  settle; phrase+command fires after 400 ms settle, then hands off for transcription).
- **CLIP-LOOP fallback** (Expo Go / web / device without OS recognizer): wake
  latency up to one 3 s clip window plus server transcription time (~4–8 s total).
- A wake word spoken exactly across a clip boundary (clip-loop only) can be
  missed; repeat it.
- Mic-hold after an avatar line is a duration *estimate* (see task "Free the
  mic on time when the backup voice speaks"), so very long replies may clip
  the start of a fast follow-up.
