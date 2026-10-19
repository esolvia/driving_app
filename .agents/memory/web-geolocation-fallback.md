---
name: Web geolocation fallback
description: Web GPS must be set immediately to a fallback position on mount, not only on error, to avoid a timing race where destination is picked before GPS resolves.
---

## Rule
On web (`Platform.OS === 'web'`), `navigator.geolocation.getCurrentPosition` is async and can take several seconds. If a user picks a destination before it resolves, `origin` is still null and `pickDestination` returns early — no route appears.

**Fix applied:** `artifacts/road-rage-mobile/app/map.tsx` geolocation `useEffect` sets origin to NYC midtown (40.7589, -73.9851) **immediately on mount**, then overrides it if/when real GPS arrives.

**Why:** Without an immediate fallback, the route sheet silently fails to appear in any browser environment where geolocation is slow or unavailable (including all headless test environments).

**How to apply:** Any platform-specific geolocation init on web should always set a fallback synchronously first, then update asynchronously.
