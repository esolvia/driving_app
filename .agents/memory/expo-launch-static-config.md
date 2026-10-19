---
name: Expo Launch requires static app.json
description: No app.config.js/ts allowed; Android Google Maps key lives statically in app.json
---
Rule: the mobile app must use a static `app.json` only. Never create `app.config.js`/`app.config.ts` — dynamic config breaks Replit's Expo Launch publish flow.

**Why:** A dynamic app.config.js was originally added to inject the Android Google Maps key from env (fixing the installed-Android launch crash). Expo Launch cannot build with dynamic config, so the key was migrated to a literal value at `expo.android.config.googleMaps.apiKey` in app.json (Android maps keys ship in the APK anyway; this is standard).

**How to apply:** If the maps key rotates, edit the value in app.json directly (inject via shell from `GOOGLE_MAPS_API_KEY`, don't print it). Guard tests: `tests/androidMapsKey.test.ts` asserts no app.config.* exists and the key is present; `tests/iosMapsConfig.test.ts` asserts iOS stays keyless (Apple Maps).
