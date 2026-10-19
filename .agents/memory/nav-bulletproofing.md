---
name: Nav bulletproofing invariants
description: GPS-loss coasting, fix-accuracy gates, trip resume, fetch retries — constraints new nav work must respect
---

- **Null GPS accuracy is POOR, not perfect.** Fixes without accuracy (or >35 m) must never end a trip, advance steps/callouts, or testify off-route; they may still move the puck. Arrival also requires speed ≤ ~22 mph (drive-past guard).
- **GPS-loss coasting veto:** while `gpsLostRef` is set, dead-reckoning slides the puck along the route (pointAtAlong, capped ~20 s); any async position refinement (Roads snap) resolving during coasting must be discarded or it yanks the puck back to the pre-tunnel fix.
- **Web Leaflet marker creation effect must NOT depend on coordinate** — recreating the DOM element per fix breaks the car puck's CSS glide. Position goes through setLatLng only.
- **Native puck animation:** AnimatedPuckMarker (AnimatedRegion, ~900 ms) in AppMap wrapper; don't revert to plain Marker coordinate updates.
- **Speed-scaled callout windows are GPS-path only**; sim path keeps historic fixed formulas, and guard tests assert both forms separately. Far phrase must state the real distance when the window stretches past half a mile.
- **Active-trip resume** (lib/activeTrip): auto snapshot, 30-min staleness, cleared in stopDrive; resume defers to it before the road-trip snapshot. Snapshot loads reject future-dated savedAt (clock skew).
- **fetchWithRetry:** one bounded retry on network/timeout/429/5xx only; caller-supplied AbortSignal is never retried; reroute's tight-budget calls keep plain fetch. Server-side googleFetch mirrors this.
- **Heading hold hysteresis** (<1.0 m/s hold, ≥1.8 m/s resume) stops red-light camera spin; displacement-bearing fallback needs ≥5 m movement.
