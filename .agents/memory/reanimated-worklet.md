---
name: Reanimated worklet rule
description: Functions called inside useAnimatedStyle/useAnimatedReaction must be worklets — without 'worklet' directive they resolve as Objects on the UI thread and crash.
---

Any function imported from another module and called inside a Reanimated `useAnimatedStyle` or `useAnimatedReaction` callback must have `'worklet';` as its first statement.

**Why:** Reanimated runs these callbacks on the UI thread via JSI. Imported functions without the directive get serialized as Object representations — calling them throws `TypeError: X is not a function (it is Object)`. The Babel plugin auto-workletizes the callback itself but does NOT auto-workletize imported dependencies.

**How to apply:** Add `'worklet';` as the first line of any pure function that is called from inside a Reanimated animated callback. String/number constants in the same module are captured fine — only the function itself needs the directive. Example fixed in `lib/rageOMeterColor.ts` → `rageColor`.

**Symptom:** The crash only surfaced after a prior syntax error (GrudgeBar apostrophes) was fixed — the bundle was failing before the app could reach the component that used the worklet.
