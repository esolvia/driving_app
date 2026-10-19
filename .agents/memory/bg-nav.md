---
name: Locked-phone background nav
description: How locked-screen navigation stays alive, and the Android AppState trap
---
- Locked-phone nav = OS background location task + background audio flag; the task's fixes funnel into the same GPS fix handler as the foreground watcher.
- **Android trap:** locking the screen does NOT change AppState — it stays 'active'. Any "only when AppState === 'background'" gate on the background feed silently drops every locked-phone fix on Android and nav goes mute.
- **Rule:** admit background-task fixes platform-aware — iOS only when truly 'background' (its 'inactive' lock transition still delivers foreground fixes → double-count risk); Android unconditionally. Dedupe both sources with a shared short time-gate (~700ms), reset at drive start.
- Start/stop is generation-guarded; background playback flag must be set for TTS to keep speaking while locked.
