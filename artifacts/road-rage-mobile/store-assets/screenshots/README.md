# Shotgun Navigator store screenshots

These PNG assets are store-ready exports of the running Expo app with deterministic demo data. The development-only `/store-preview` route composes the app’s actual Navigation HUD, Rage-O-Meter, Trip Report Card, character picker, and Rager Remembers components over a local snapshot of the same CARTO basemap used by the web preview.

## iPhone 6.5-inch set (1242 × 2688 px)

Upload these in this order to App Store Connect:

1. `iphone-6.5-01-navigation.png` — turn-by-turn map/navigation
2. `iphone-6.5-02-rage-o-meter.png` — Rage-O-Meter event breakdown
3. `iphone-6.5-03-trip-report-card.png` — end-of-trip report card
4. `iphone-6.5-04-character-picker.png` — companion picker
5. `iphone-6.5-05-rager-remembers.png` — Rager Remembers and saved places

## Android phone set (1080 × 1920 px)

Upload these in this order to Google Play Console:

1. `android-01-navigation.png` — turn-by-turn map/navigation
2. `android-02-rage-o-meter.png` — Rage-O-Meter event breakdown
3. `android-03-trip-report-card.png` — end-of-trip report card

The Android set intentionally mirrors the first three iPhone screenshots in the same order. It uses a 9:16 crop of the same verified component captures, with top, center, or bottom framing chosen to keep the key screen content visible. These images use no device frames, promotional overlays, or platform branding.

## Regenerating

Run the mobile workflow and capture these development routes at 414 × 896 points. The preview route redirects home in production builds.

| Order | Screen | Capture route |
| --- | --- | --- |
| 1 | Navigation | `/store-preview?screen=navigation` |
| 2 | Rage-O-Meter | `/store-preview?screen=rage` |
| 3 | Trip Report Card | `/store-preview?screen=report` |
| 4 | Character picker | `/store-preview?screen=characters` |
| 5 | Rager Remembers | `/store-preview?screen=remembers` |

Save the five verified source captures in `../source-captures/`, then run:

```sh
node artifacts/road-rage-mobile/store-assets/export-store-screenshots.mjs
```

The exporter creates the iPhone set at 1242 × 2688 px and reframes the first three screens to 1080 × 1920 px for Android.