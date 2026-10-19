---
name: Companion permanent memory
description: Long-term memory is a permanent promise — never let companions claim memory resets; memory flushes at every conversation close, not just trip end
---

The companion's long-term memory (rr_companion_memory summary) is a PERMANENT friendship promise made to the user ("they will never forget any conversation").

**Why:** the companion told the driver she had no memory and wouldn't remember a promotion a month out; the user was upset — the app's whole premise is building friendships.

**How to apply:**
- The system prompt unconditionally injects a "YOUR MEMORY" block with today's date; companions must never claim their memory is wiped. Don't remove it.
- Merge prompt rules: never delete ABOUT THEM facts; OPEN THREADS carry dated FUTURE CHECK-INS ("promotion around <date> — check in then"); future-dated threads are never dropped for age.
- Mobile flushes unsaved turns (unsavedMemoryTurnsRef) at every conversation-session close AND trip end — never regress to trip-end-only saving, or non-trip chats get lost.
- Server merge is serialized per user via pg advisory xact lock (dedicated client, BEGIN/COMMIT) — a plain pool.query rewrite reintroduces a lost-update race.
- A user-requested reset must advance a persistent per-user epoch outside the deletable memory row. Every queued write carries its captured owner+epoch; clients keep epochs owner-scoped and monotonic, and the server rejects stale work under the same advisory lock before model calls.
- Kid-safe characters get a memory-retelling clamp (wholesome phrasing) since memory may contain adult content from a prior profile.
