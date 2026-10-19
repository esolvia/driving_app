---
name: Mapbox swap reverted
description: Native map went react-native-maps → Mapbox 3D → back to react-native-maps (user choice)
---
The native map was swapped to @rnmapbox/maps for 3D, then REVERTED at the user's request — Google's business-dense basemap mattered more than 3D buildings.
**Why:** user called Mapbox tiles "a downgrade" (sparse business labels, ALPR layer complaints).
**How to apply:** native map is react-native-maps behind components/AppMap.tsx (adapter still accepts and ignores `mapDisplayType`); web stays Leaflet. Don't re-add @rnmapbox/maps without asking the user. scripts/eas-pre-install.js (Mapbox netrc hook) is left in place but is a no-op need-wise; Google Android maps key lives in app.json and is gated by check-maps-key.js (currently passing).
