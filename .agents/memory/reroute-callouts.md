---
name: Reroute + callout cadence
description: Why turn callouts were sparse/late on Android and how reroute state must be handled
---
- Android throttles GPS delivery to the watcher's time floor — active driving nav needs a ~1 s cadence there. iOS is distance-only; don't lower its distance interval (camera/callout churn).
- **Why:** a multi-second cadence at highway speed skips the near-callout window entirely; the driver hears almost no instructions.
- The GPS fix handler is assigned once at drive start, so reroutes must use fresh destination and stop state and discard results when the destination changes mid-fetch.
- Per-index fired callout keys are meaningless after a reroute because steps reindex. Preserve heard turns by maneuver-location identity rather than blanket-keeping or blanket-clearing them.
- Proactive check-ins must never silently downgrade to a one-way quip — fall back to a canned neutral question and re-arm the slot on busy/failure.

**Divergence fast path:** off-route confirmation may use two readings only when divergence is clearly growing or far outside the corridor — never on the first reading; jitter still needs three.

**Live ETA refresh:** route identity is authoritative. Explicit route fetches take precedence, and a passive refresh must keep the selection, HUD ETA, and active route aligned; its traffic-optimal result may not be the route the driver is on.