---
name: Faster-route refresh baseline
description: How the mid-trip faster-route check must measure the driver's current route
---
A mid-trip single-route refetch returns Google's traffic-optimal route — after a demotion that IS the new fastest route, not the driver's current one, so it must never serve as the "current route" baseline.

**Why:** comparing the best alternative against that duration finds no saving and the faster-route switch silently never fires. Also: any refreshed-alternatives install must clamp selectedRouteIdx alongside identity-based selection, or a shrinking list leaves a stale out-of-range tab.

**How to apply:** measure the active route's fresh duration by locating it (by identity/summary) inside the refreshed alternatives; use the single-route duration only as a fallback. FASTEST-tab drivers may be auto-switched (decided from the selection as it stood before the refresh mutated it, and the tab selection must be reconciled to the installed route); deliberate constraint choices (no tolls / hwy free) always get a consent prompt.
