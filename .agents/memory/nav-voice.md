---
name: Deterministic nav voice
description: Required navigation speech (start greeting, turn callouts) must be deterministic speak() calls, never AI-quip-dependent.
---

Required navigation speech must never depend on the AI quip endpoint — it can fail silently and the driver hears nothing (the original "I had to switch to Google Maps to hear directions" complaint).

**Rules:**
- Trip-start greeting is deterministic: `buildStartGreeting()` (lib/startGreeting.ts) → passed as `opts.openingLine` to fireEvent, which speaks it verbatim via `speak(text,'nav')`. openingLine is spoken deterministically EVEN when a mood-note context exists — the note becomes optional AI commentary explicitly told not to re-greet (no retry, no fallback). Never let a context param route the required greeting through AI.
- Greeting accepts an optional deterministic `weatherLine` (rain/snow only, built client-side from cached destination weather). Weather is decorative everywhere else — badge + null-on-failure fetch.
- GPS mode has three callout tiers like sim mode: far (600–1000m), near (>80–250m), and the `${idx}:action` <60m callout that speaks the actual turn. Sim uses a local `stepIdxFired` Set for action; GPS uses `${idx}:action` keys in stepPreviewFiredRef.
- Starting navigation with voice muted shows a visible "Voice is muted" alert (only in the actually-executing start path — web GPS delegates to sim, don't alert twice).
- Reroute intentionally does NOT clear fired callout keys (product design, tests enforce) — same-index steps on a new route stay suppressed; accepted tradeoff.

**Why:** server TTS was healthy when the user reported total silence; the gaps were client-side (AI-dependent greeting + missing GPS action callout).

**Nav tuning (Aug 2026, #late-reroute/#late-callouts):** off-route corridor 60m base + accuracy capped at 30m (lib/offRoute.ts, dup consts in map.tsx); reroute speaks deterministic "Whoops — off route. Recalculating." via the protected 'verdict' slot (the AI 'reroute' fireEvent was removed; wrong_turn quip kept). Callout windows: far 600-1000m, near >=90&&<=250 (inclusive lower = action boundary, no dead zone), action <90m — both sim+GPS. speechText.ts expands compass prefixes case-insensitively but only when a street suffix is within the next 3 words (lowercased callouts still expand); 'pl'→Place added. Idle jab cadence: 100→1-2, 75→1.5-3, 50→2.5-5, 25→5-9, else 8-15 min.

**Stale-origin fix (#stale-origin):** preview route origin comes from an idle Balanced watcher (25m update gate) and was never refreshed at Go. startGpsDrive now grabs a fresh High-accuracy fix (4s bounded race, single-flight goStartPendingRef), aborts with "you're already at X" when driving + within 50m + fix accuracy <=50m + no stops, refetches the route (with stops, stopsGen-guarded) when fresh fix is >75m from route.coords[0], and departure snapshot prefers the fresh fix. Brittle windows widened in tests/parking.test.ts; routeTabSpinner expects exactly 7 fetchRouteAlternatives sites, each wrapped in setLoadingAlternatives + gen-guarded finally.
