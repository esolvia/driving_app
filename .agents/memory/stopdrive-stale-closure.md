---
name: stopDrive stale closure
description: stopDrive useCallback misses destination/route/rageLevel deps — fixed with refs.
---

## Rule
`stopDrive` in `artifacts/road-rage-mobile/app/map.tsx` is a `useCallback` with only `[deactivateBadDayMode]` in its deps (eslint-disable suppresses the warning). Any state variable read inside `stopDrive` will be stale unless accessed via a ref.

**Fix applied:** Three inline-synced refs alongside the existing `routeRef`:
```js
const destinationRef = useRef<GeoPlace | null>(null);
destinationRef.current = destination;
const rageLevelRef = useRef<1 | 2 | 3>(1);
rageLevelRef.current = rageLevel;
```
`stopDrive` reads `destinationRef.current`, `routeRef.current`, `rageLevelRef.current`.

**Why:** Without this, `TripReportCard` never showed — `destination` inside `stopDrive` was always `null` (its initial value), so `if (arrivedAt && destination && elapsed >= 60)` always failed.

**How to apply:** Any future logic added inside `stopDrive` that needs current state must use a ref, not the state variable directly.
