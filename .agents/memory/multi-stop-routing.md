---
name: Multi-stop routing (waypoints)
description: Constraints for the Add Stops feature on /maps/directions and the mobile route overview
---

- Google Routes `computeAlternativeRoutes` is incompatible with `intermediates`. The server force-suppresses alternatives whenever `waypoints` are present, so a request with both returns a single route object (not `{ routes: [...] }`).
- **How to apply:** any client path that re-fetches a route (mode switch, reroute, voice) must pass the current stops AND skip the alternatives fetch when stops exist; when stops are emptied, restore the alternatives tabs.
- Client body field is `waypoints: [{ lat, lon }]` (lon, not lng), max 5, validated manually server-side (no zod in route files).
- Every route mutation in map.tsx must be generation-guarded (see `stopsRouteGenRef` pattern): check gen + destinationRef + driveModeRef after await, including delayed camera-fit callbacks — stale responses otherwise overwrite the newest route.
