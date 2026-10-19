---
name: Avatar removed
description: HeyGen/LiveAvatar was stripped from the app; decision and what was removed.
---

# HeyGen/LiveAvatar Removed

**Decision:** Avatar removed entirely — latency and unreliability hurt ratings more than the feature helped.

**Why:** 3-5s cold start, HeyGen credit 403s, and WebRTC instability made the app look buggy. ElevenLabs voice alone carries Rager's personality.

**What was removed:**
- `artifacts/api-server/src/routes/avatar/` (liveavatar.ts, adaptive-quality.ts) — no longer registered in routes/index.ts
- `artifacts/road-rage-mobile/lib/avatarApi.ts` and `lib/avatars.ts` — no longer imported anywhere
- `components/AvatarPanel.tsx` — still exists as a file but is unused
- `lib/quoteCardProps.ts` — unused; TripReportCard now resolves voice label from VOICE_OPTIONS directly
- All avatar state, refs, and functions from map.tsx (startAvatar, stopAvatar, reconnectAvatar, etc.)
- AVATAR ON toggle and character picker from settings sheet
- `avatarCharacter`/`setAvatarCharacter` removed from RageContext

**Quote card** redesigned: replaced avatar photo with a 🤬 emoji block + character name. Props `avatarThumb` and `avatarLabel` removed from RagerQuoteCard.

**Voice is unaffected:** ElevenLabs TTS handles all quips and rants.
