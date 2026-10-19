---
name: Mic-warning invalidation
description: Concurrency rule for wake-word warning requests and toast timers.
---

Treat every delayed mic-warning permission result and auto-dismiss timer as versioned work. A successful transcription or disabling mic warnings must invalidate both pending permission checks and existing toast timers before clearing the warning.

**Why:** A permission check can resolve after the driver has already been heard and re-show a stale warning; an already-queued timer from a replaced toast can also clear the newer toast.

**How to apply:** Any new async path that may show or dismiss a mic warning must capture the current warning generation and verify it before changing visible state.