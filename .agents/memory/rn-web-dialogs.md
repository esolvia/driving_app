---
name: RN Alert is a no-op on web
description: Why confirm/alert flows must use lib/dialogs.ts in the mobile app
---

React Native's `Alert.alert` silently does nothing on react-native-web — buttons wired only through Alert appear to work natively but are dead on the web build (caught by e2e: clicks produced no dialog, no network call).

**Rule:** any new confirm/alert flow in `road-rage-mobile` must use `lib/dialogs.ts` (`showAlert`/`showConfirm`), which branches to `window.alert`/`window.confirm` on web.

**Also:** Leaflet marker tooltips/popups interpret content as HTML — user-supplied text (titles/descriptions) must stay escaped (see esc() in AppMap.web.tsx) or it's a stored-XSS path.
