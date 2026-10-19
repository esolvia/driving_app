---
name: Picture-in-picture nav
description: Android PiP for the nav map — scope, lazy require, compact UI policy
---
- Nav PiP uses expo-pip (plugin in static app.json — never app.config.js). Android-only; iOS forbids app PiP (video/calls only) — Google Maps has no iPhone PiP either. Auto-enter works on Android 12+ only; pre-12 devices are accepted as out of scope.
- The module must stay lazily required behind a Platform check (web bundle + old installed builds without the native module).
- **PiP UI policy:** while miniature, render map + one compact next-turn/ETA strip only; hide HUD, bottom sheet, pills, MapControls, edge glow. Taps in the PiP window go to the OS (expand/close), not the app — interactive chrome is pure clutter there.
- Guard tests grep exact structural strings (e.g. `{driveMode !== 'none' && (` before <NavigationHUD); extend guards with nested ternaries that preserve the substring, not by inserting new conditions inside it.
