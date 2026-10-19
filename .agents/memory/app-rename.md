---
name: App rename — Shotgun Navigator
description: The app was renamed from "Navigator from Hell" to "Shotgun Navigator". All user-visible strings updated; internal code feature names (Road Rage tab, rageApi, etc.) kept as-is.
---

## Rule
The app's display name is **Shotgun Navigator**. Use this in all user-facing strings, share text, App Store metadata, and replit.md.

**Why:** User chose "Shotgun Navigator" to avoid App Store confusion with weapons apps while keeping the passenger-seat companion concept. Reconfirmed Aug 2026: user explicitly chose to KEEP "Shotgun Navigator" everywhere even though the custom domain is navigationpal.com — do not rename to "Navigation Pal".

## How to apply
- `app.json` name: "Shotgun Navigator"
- UI text, share dialogs, accessibility titles: "Shotgun Navigator"
- Internal code (route files, feature names like "Road Rage tab", "rageApi"): keep as-is — these are feature names, not the app name
- Bundle ID `com.roadrage.navigator` and slug `road-rage-mobile` were NOT changed (EAS builds in flight; changing would require new App Store listing)

## Icons
- `assets/images/icon.png` — passenger character in shotgun seat, navigation arrow, amber/orange palette
- `assets/images/icon-foreground.png` — character only, transparent background (Android adaptive)
- Both regenerated; old versions backed up as `*.bak` and `*.bak2`
