---
name: Crash report durability
description: Ordering rule for preserving crash telemetry when a fatal handler may terminate the JS runtime.
---

Persist fatal crash reports to a bounded synchronous journal before delegation, mirror the same bounded snapshot to AsyncStorage, and begin network delivery only after at least one persistence path succeeds. Only remove confirmed successful report IDs; retain network and HTTP failures.

**Why:** A fatal error handler can lose its JS runtime while a fire-and-forget request or AsyncStorage read-modify-write is pending. Async-only persistence can silently lose the first offline cold-start crash, while blind fixed slots can overwrite a partially filled prior queue.

**How to apply:** Keep startup hydration asynchronous and fire-and-forget. If a fatal report beats hydration, recover the journal synchronously only in that already-crashing path, cap every merge/write at ten, and swallow every storage/network failure.