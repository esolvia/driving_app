---
name: Google Maps Android key source of truth
description: Single source of truth + build-gate rationale for the Android maps key
---
The Android Google Maps key lives ONLY in app.json (android.config.googleMaps.apiKey). The legacy EAS secret GOOGLE_MAPS_API_KEY was deleted from all EAS environments — do not re-add it, and don't inject the key from any secret vault.

**Why:** With two sources of truth, a rebuild silently swapped a working key for a Google-rejected one and shipped a blank Android map with no warning.

**How to apply:** Android/production EAS builds are gated on a preflight probe of the baked key. Durable probe lesson: no public REST endpoint can prove "Maps SDK for Android" is enabled for an Android-restricted key without the app's signing SHA-1 — so restriction-only denials must be a warned conditional pass, while every other non-OK outcome (invalid key, billing, quota, unknown) fails closed.
