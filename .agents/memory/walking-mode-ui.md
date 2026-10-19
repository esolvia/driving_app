---
name: Walking-mode presentation
description: Non-driving travel modes must not show driving-only UI or quips
---

Walking routes come from Google (real pedestrian routing) — the backend was never the problem; the complaint was presentation. Rule: any driving-only concept (orange route tube + chevrons, traffic delay/dot, toll/highway route tabs, ALPR camera badges/actions, toll-themed Karen route quips) must be gated on `travelMode === 'driving'`.

**How it looks:** walking = dotted blue polyline (`lineDashPattern`, `routeWalk` color token), tabs FASTEST/ROUTE 2/ROUTE 3.

**Why:** user rejected walking mode that "looks like driving directions".

**Gotchas:** web Leaflet ignores dash patterns (walking renders solid on web); OSRM fallback walking is still car geometry (public OSRM is car-only) — only Google gives true foot routes.
