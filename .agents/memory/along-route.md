---
name: Along-route navigation math
description: All GPS nav distances are measured along the route polyline, not crow-flies.
---

lib/routeProgress.ts: buildRouteProgress (cumulative vertex distances + ORDERED step→vertex mapping) and projectAlongRoute (closest-segment projection with a continuity hint).

**Rules:**
- GPS tick, callouts, step advancement, HUD countdown, and remaining-miles all use along-route distance when on route; straight-line only as off-route fallback. Arrival detection stays straight-line.
- Step mapping must stay ORDERED (search from previous step's vertex) — global-nearest binds later steps to the wrong pass on out-and-back/loop routes.
- Projection must receive prevAlongMeters (lastAlongRef in map.tsx) — a progress-consistent candidate within ~25 m of the global winner beats it, or one noisy fix at a crossing teleports progress to the wrong pass and silently retires future callouts.
- alongToStep < -25 m retires all tiers silently (turn is behind along the road).

**Why:** crow-flies math was right on highways but wrong on any bent city approach (turn 400 m by road ≈ 120 m through a building) — the root of John's "amateur on streets" complaint. Architect review caught the folded-route wrong-pass hazard.

**How to apply:** any new consumer of "distance to X on the route" goes through routeProgress; reset lastAlongRef whenever the route object changes (progressForRoute does this). Sim path untouched.
