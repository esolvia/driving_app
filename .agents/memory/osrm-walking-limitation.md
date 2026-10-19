---
name: OSRM walking limitation
description: OSRM public server only runs the car engine; foot/walking profile silently returns car routing. Walking duration is recalculated server-side.
---

## Rule
The OSRM public demo server (`router.project-osrm.org`) only operates the `car` profile. Sending `/route/v1/foot/...` returns identical results to `/route/v1/car/...` — same duration, same distance.

**Fix applied:** `artifacts/api-server/src/routes/maps/google.ts` always fetches with the car profile for accurate road geometry, then overrides `durationSeconds` to `Math.round(distance / 1.4)` (1.4 m/s = 5 km/h walking pace) when `mode === "walking"`.

**Why:** OSRM's public server is car-only. A dedicated foot-routing service (OpenRouteService, GraphHopper) would give better pedestrian paths, but requires an API key. The override is a practical fallback that shows meaningfully different ETAs to the user.

**How to apply:** If walking routes are ever switched to a real pedestrian router, remove the duration override and let the API response duration through directly.
