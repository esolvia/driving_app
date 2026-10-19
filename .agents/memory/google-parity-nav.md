---
name: Google-parity nav layer
description: Gotchas from the traffic/ETA/snap/autocomplete navigation upgrade
---
- Places Autocomplete (New) REQUIRES an `X-Goog-FieldMask` header — omitting it is a Google 400 and the client silently falls back to legacy text search.
- Autocomplete suggestions carry NO coordinates; the mobile app uses `lat===0 && lon===0 && placeId` as the unresolved sentinel. Any new consumer of search results must guard it (resolve via placeDetails first).
- Session token lifecycle: one token per typing session, reused across keystrokes, consumed by place-details at tap, reset to null on clear/short query. Breaking this reverts billing to per-keystroke.
- Road snap is async polish only: raw GPS fix always moves the puck first; snap applies only when fresh (no newer fix) and <30 m from raw. Never make the puck wait on snap.
- Every billable Google proxy endpoint (places, photos, directions, snap-roads) must be per-IP rate limited server-side — a client-side throttle is not protection.
- Driving requests use `routingPreference: TRAFFIC_AWARE_OPTIMAL` (not TRAFFIC_AWARE); server tests assert this exact string.
**Why:** architect review flagged the missing field mask, unthrottled snap endpoint, and token leak on cleared searches — all three shipped fixed.
**How to apply:** when touching search, puck positioning, or adding Google-backed endpoints.
