---
name: Web map Leaflet implementation
description: AppMap.web.tsx uses Leaflet instead of a placeholder for real OSM tiles in web/E2E.
---

## Rule
`artifacts/road-rage-mobile/components/AppMap.web.tsx` is a full Leaflet implementation (NOT a placeholder). Metro picks it over `AppMap.tsx` on web.

**Key implementation details:**
- Leaflet CSS loaded from `https://unpkg.com/leaflet@1.9.4/dist/leaflet.css` injected into `document.head` at runtime (once)
- `leaflet` package must be installed in `@workspace/road-rage-mobile` (not just the monorepo root — Metro needs it local)
- Map instance shared with children via `LeafletContext` (React context, not just a ref)
- `Marker` renders as `L.circleMarker` (red, no custom icon images needed)
- `Polyline` renders as `L.polyline` with red stroke
- `animateCamera` → `map.setView([lat, lon], zoom)`
- `fitToCoordinates` → `map.fitBounds(latlngs, { padding })`

**Why:** The old stub showed "The map renders on your phone" which blocked all navigation E2E testing.

**How to apply:** If Leaflet styling looks wrong, check that the CSS link tag `id="leaflet-css"` is being injected. If map tiles don't load, check network access to tile.openstreetmap.org.
