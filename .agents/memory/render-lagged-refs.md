---
name: Render-lagged ref mirrors
description: Refs mirrored from state at render time lag behind interval/watch callbacks — sync the ref in the tick when other handlers compare against it.
---

Refs like `carPosRef.current = carPos` assigned during render only update after React re-renders. Interval ticks and GPS watch callbacks that `setState(pos)` and continue synchronously leave the ref stale for anything that fires before the next render (e.g. map region-change handlers comparing "did the view settle near the car?").

**Why:** the follow-camera pan detector misread the camera's own animation as a manual pan because the sim car moved >250m between renders while the ref still held the pre-tick position.

**How to apply:** whenever a tick/callback produces a new value that other event handlers compare against, also assign the ref synchronously in that tick (before triggering the side effect that fires those handlers), not just via the render-time mirror.
