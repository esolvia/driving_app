---
name: iOS map camera needs altitude
description: react-native-maps animateCamera zoom is ignored on iOS Apple Maps; always pass altitude too
---
On iOS with the default Apple Maps provider, `animateCamera({ zoom })` is silently ignored — only `altitude` moves the camera. This caused the "nav looks like a zoomed-out map" bug.

**Rule:** every `animateCamera` call must include BOTH `zoom` (Google/Android) and `altitude` (iOS). Rough mapping used: zoom 17 ≈ altitude 400, zoom 16 ≈ 800, zoom 15 ≈ 1600, zoom 12 ≈ 12000. NAV_CAMERA carries pitch 50 + zoom 17 + altitude 400.

Related: nav `speak()` in map.tsx returns boolean (accepted vs dropped); step-callout fired-flags (`stepPreviewFiredRef`, `stepIdxFired`) must only be set when speak() returned true, so callouts dropped by a busy voice channel retry on the next GPS tick. Source-pattern tests (avatarTtsGate, stepPreviewMultiTripReset) grep exact guard strings — keep `return false;` guards and compound-key add/has strings verbatim.
