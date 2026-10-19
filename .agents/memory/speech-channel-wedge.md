---
name: Speech channel wedge protection
description: Why the companion went silent for a whole drive, and the invariants that prevent it
---
- Field bug: first direction spoke, then TOTAL silence for the drive. Root cause class: the single nav-speech busy flag was held forever by one line whose completion never fired (Android Speech.speak can fire neither onDone nor onError; a hung SSE stream never settles its promise chain). Everything downstream (callouts, quips, check-ins) gates on that flag and skipped silently.
- **Invariants now enforced:** (1) device-TTS fallback settlement is idempotent (settle-once helper), capped by a text-length-based timeout (max 30s) that also hard-stops Speech so a queued line can't overlap; (2) a 90s wedge watchdog force-releases the channel (release() is guarded to run once); (3) `interruptedLineRef` is only cleared while it still equals the line that set it — late callbacks must never erase a successor's replay marker.
- **How to apply:** any new speech path that sets a busy flag must have a bounded exit on EVERY branch — never trust a native callback or network stream to fire. Guard tests in audioInterruption.test.ts grep these patterns.
