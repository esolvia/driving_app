# Cross-platform visual verification — premium map overhaul

Code-level audit of the platform-conditional map rendering, plus the structured
on-device screenshot checklist. Real-device screenshots (Android APK +
TestFlight) require physical devices and cannot be captured from the workspace;
this doc records what the code guarantees per platform, what was fixed, and
exactly what to eyeball on each phone.

## Platform matrix (as wired in `app/map.tsx`)

| Surface | Android (Google provider) | iOS (Apple Maps) |
| --- | --- | --- |
| Basemap style | `SHOTGUN_MAP_STYLE` (light blue-tinted Google style) via `customMapStyle` when `mapType === 'standard'` | `userInterfaceStyle="light"` — MapKit light style; JSON customisation ignored by MapKit |
| Satellite mode | `mapType="hybrid"`, `customMapStyle` **explicitly off** (`mapType !== 'standard'` guard) | `mapType="hybrid"` — identical |
| Driving mode | `SHOTGUN_MAP_STYLE` + `showsTraffic` | light standard + `showsTraffic` |
| Route tube z-order | Explicit ascending `zIndex` 1–4 (alts → outline 11px → core 6px → traversed dim) because equal-z order is arbitrary on Google renderers | Same explicit zIndex; MapKit honors it |
| Traversed dimming | `routeTraversed` rgba overlay at zIndex 4, sliced by bounded look-ahead index | identical code path |
| Car puck | 56px halo + 34px core, `anchor {0.5,0.5}`, `flat`, `rotation` from heading; `elevation: 8` gives the drop shadow | same geometry; `shadow*` props give the drop shadow (elevation is a no-op) |
| Nav camera | `zoom: 17` honored | zoom ignored by MapKit — `altitude: 400` carried in `NAV_CAMERA` specifically for iOS |
| 3D buildings | `showsBuildings` + `pitchEnabled` (Google renders extruded blocks) | `showsBuildings` (MapKit shows buildings at supported zooms; look differs) |
| HUD shadow | `elevation` via `colors.shadow` on outer container | shadow on outer container, `overflow: hidden` on inner `clip` view — avoids iOS clipping shadows |
| Long street names | `numberOfLines={2}` on street name; then-chip `numberOfLines={1}` with `flex: 1` — both platforms truncate identically | |
| Parked-car callout | Marker keyed by distance label (Android callouts don't re-render while open) | stable key (iOS re-renders open callouts) |

## Audit findings

1. **`DARK_MAP_STYLE` is a dead export.** `constants/mapStyle.ts` exports
   `DARK_MAP_STYLE` (near-black land, ember highways), but it is never imported
   in `app/map.tsx` or anywhere else. The user explicitly rejected a dark map
   twice; the active basemap is `SHOTGUN_MAP_STYLE` (light blue-tinted Google
   style), defined inline in `app/map.tsx`. The dead export in `mapStyle.ts`
   should be removed to prevent future confusion (tracked separately as task #1122
   overlap). `SHOTGUN_DARK_MAP_STYLE` (a previous duplicate of the dark style) had
   already been removed in an earlier clean-up pass.
2. No other code-level deviations found. Satellite correctly disables the
   custom style; z-ordering is explicit; puck shadows are covered per-platform
   (`elevation` + `shadow*`); the iOS shadow-clip and camera-altitude pitfalls
   are already handled with comments in place.
3. Known intentional difference: iOS basemap follows MapKit's native light
   style; Android uses `SHOTGUN_MAP_STYLE`. Building extrusion and label
   typography differ between Google and MapKit renderers — do NOT "fix" these.

## On-device screenshot checklist (Android APK + TestFlight)

Capture side-by-side, same destination/route, for each:

- [ ] Idle map, Explore mode — Android light blue-tinted basemap vs iOS native light
- [ ] Active nav — route tube: outline under core, no z-flicker, alternatives grey and underneath
- [ ] Traversed portion dims behind the car while driving
- [ ] Car puck: centered on route line, rotates with heading, halo not clipped
- [ ] 3D buildings visible at pitch 50 / street zoom
- [ ] HUD with a long street name ("N Martin Luther King Jr Blvd") — 2-line wrap, no overflow; then-chip single line
- [ ] HUD drop shadow visible on both (not clipped on iOS)
- [ ] Choose Map sheet: Explore / Driving / Satellite all switch live
- [ ] Driving mode shows traffic overlay
- [ ] Satellite: aerial imagery + labels, custom style OFF (no blue tint) on Android

## Notes from initial capture pass (2026-08-21, Bangkok, Android — stationary)

Three screenshots captured from the Android APK while stationary in a Bangkok diner:

1. **Place card** (`attached_assets/0_1000022781_1787299370926.jpg`) —
   Suvarnabhumi Airport destination selected. Dark-themed UI elements (search
   bar, place card, Drive/Walk/Bike/Transit mode chips) rendering correctly.
   Satellite basemap visible behind card.

2. **Route overview** (`attached_assets/1_1000022783_1787299370948.jpg`) —
   Three alternatives (Fastest, No Tolls +5 min, Hwy Free +6 min) render
   in the dark-themed bottom sheet. Map behind shows `SHOTGUN_MAP_STYLE`
   light blue basemap; transit lines, road colours, and the drawn route are
   clearly distinct and readable. ✅

3. **Active navigation** (`attached_assets/2_1000022785_1787299370955.jpg`) —
   HUD renders with `SHOTGUN_MAP_STYLE` basemap. Thai multi-word street name
   fills two HUD lines correctly; THEN chip truncates to single line. Drop
   shadow on the HUD container is visible. Route line and map controls visible.
   ✅ HUD two-line wrap | ✅ THEN chip single line | ✅ HUD drop shadow (Android)

**GPS oscillation** (observed during this session): "GPS lost / GPS online"
toast cycled repeatedly indoors. This is expected — the 8 s watchdog
(`GPS_LOST_AFTER_MS`) fires correctly when satellite lock is marginal inside a
building. **Not a bug.** Rapid-cycling toast UX is tracked for debouncing in
a follow-up task.

**Navigation instruction accuracy**: Turn-by-turn directions are real Google
Directions API data (Thai-language step strings matched actual Bangkok streets).
The AI companion generates attitude and quips only — it does not generate
routing instructions.

**Remaining checklist items — all require physical devices on a real drive:**
- All iOS / TestFlight items (device not available during initial pass)
- Motion-dependent items: traversed dimming, puck rotation, 3D buildings
- Map-mode switching (Satellite, Driving traffic), Choose Map sheet
