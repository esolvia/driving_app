---
name: Turn-callout tiers
description: Design rules for the far/near/action turn-callout logic in GPS navigation.
---

The GPS callout loop delegates tier choice to a pure decision function (lib/calloutTiers.ts) instead of window-membership checks.

**Rules:**
- One tier speaks per fix; skipped outer tiers (far/near) retire silently so a single maneuver never stacks near-identical announcements.
- Near/action fire on "at or below boundary", never "inside band" — 1s GPS fixes skip whole bands at street speed.
- Passed turns (closest approach ≤ nearMax, then distance climbs > slack) retire silently — but ONLY for the active/behind step (`allowPassedRetire: idx <= nextStepIdx`).

**Why:** window-membership caused city callouts to fire late or not at all, and triple-speak on short blocks. Unconditional passed-retirement muted future turns on folded/U-shaped routes where a future maneuver point comes geographically close early.

- Only the ACTIVE step may speak (`activeCalloutIdx`): first non-depart/non-arrive step at/after the live next index. Un-gated per-step loops interleaved instructions for different turns ("half a mile to Park" then instantly "turn right on Elmer").
- Step advancement on route waits until the maneuver is BEHIND (along-dist < 0); advancing early moves the gate past a turn whose action call hasn't spoken. The 80 m proximity fallback is off-route only.
- nextStepIdx starts at 0 = 'depart' and resets to 0 on reroute — never gate speech on it directly (silences the whole trip); the GPS watcher closure's nextStepIdx is STALE (not in effect deps), the advancement loop re-derives it each tick.

**How to apply:** any new callout tier or reroute path must go through decideCalloutTier; the closest-approach map (stepMinDistRef) is keyed by step index and must be cleared on trip start/reset AND reroute. Sim path still uses the old window checks (guard tests in tests/stepPreviewThresholds.test.ts expect that split).
