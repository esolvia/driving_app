---
name: Native-only modules break Expo web bundling
description: react-native-maps (and similar native modules) crash the Metro web bundle; platform-split with .web.tsx stubs
---
Rule: never import native-only modules (react-native-maps, etc.) directly in shared screens of an Expo app — Metro's web bundle fails with "Importing native-only module ... on web" and the whole web preview 500s.

**Why:** react-native-maps imports react-native internals (codegenNativeCommands) unavailable in react-native-web; hit this building the Road Rage mobile map screen.

**How to apply:** wrap the module in a component pair — `Component.tsx` (real native impl, also what tsc typechecks) and `Component.web.tsx` (stub with the same props/imperative API, e.g. no-op animateCamera/fitToCoordinates). Metro picks `.web.tsx` on web automatically.
