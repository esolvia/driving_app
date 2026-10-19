---
name: Expo package.json dedupe
description: Duplicate expo/react/react-native entries across dependencies+devDependencies caused native-crash risk in installed APKs
---
Rule: in the mobile app, every runtime/native module (expo-*, react-native-*) must live in `dependencies` only; never list the same package in both sections.
**Why:** the app once had `expo` listed twice with conflicting versions (~54.0.27 dev vs ~54.0.36 dep) plus react/react-native duplicated and expo-av (mic) in devDependencies — a JS/native version mismatch is a classic instant "app has a bug" crash on installed Android builds.
**How to apply:** when adding mobile packages, put them in `dependencies`; keep only build tooling and @types in devDependencies; run `expo install --check` after dependency changes (it caught @expo/config-plugins needing ~54.0.4).
