---
name: Maps API fallbacks
description: GOOGLE_MAPS_API_KEY doesn't cover Places or Directions — both switched to free OSM-based alternatives.
---

## Rule
Do NOT add back Google Places or Directions API calls. The key is restricted and returns REQUEST_DENIED for both.

**Places** → Nominatim (OpenStreetMap): `https://nominatim.openstreetmap.org/search?q=...&format=json`
**Directions** → OSRM: `https://router.project-osrm.org/route/v1/{car|foot}/{lon,lat};{lon,lat}?overview=full&geometries=polyline&steps=true`
**Speed limit** → returns `{ speedLimitMph: null }` gracefully (Google Roads API also invalid).

**Why:** The API key in GOOGLE_MAPS_API_KEY has no enabled APIs. Discovered during full E2E testing.

**How to apply:** Any new map-related endpoint that needs geocoding or routing should use Nominatim/OSRM by default, not Google.
