---
name: Nav speech cancellation at trip end
description: How End Trip silences the nav voice; rules for any new speech path
---
- `stopDrive` must silence the voice itself: sync `driveModeRef` immediately (it's render-lagged), bump `navSpeakGenRef`, stop the active player + `Speech.stop()`, and clear pending/interrupted line refs. Clearing timers alone never stops in-flight ticks or deferred fallbacks.
- **Why:** driver pressed End Trip but directions kept speaking — in-flight GPS callbacks, sim ticks, queued lines, and the deferred device-TTS fallback (which `Speech.stop()` can't stop before it starts) all outlived the timer cleanup.
- **How to apply:** any new delayed/async speech path in map.tsx must check `speakGen === navSpeakGenRef.current` (captured at speak start) before speaking; GPS/sim tick callbacks need `driveModeRef.current === 'none'` entry guards. Arrival/verdict quips intentionally fire AFTER stopDrive and are exempt from the flush.
- Stopping the active player is NOT enough: the global serial audio queue holds jobs waiting BEHIND it. `stopDrive` calls `bumpPlaybackEpoch()` (lib/audio) — jobs enqueued before the bump skip playback when their turn comes. Audio created after the bump (arrival quips) plays normally.
- Server quip requests in flight at End Trip must be dropped: `fireEvent` stamps `genAtFire = navSpeakGenRef.current` and all its speak paths (onSuccess, onError fallback, 1.5s retry, guaranteed mutateAsync) go through a `speakGuarded` that re-checks the stamp. Arrival events fire after the bump so they capture the fresh gen and still speak. `speak()`'s release() also drops replay/verdict/pending slots when the gen moved.
- Several structural tests grep fireEvent internals (`speak(fallback)`, retry payload); they now expect `speakGuarded(fallback)` and `quipBody` reuse — keep names in sync.
- First-syllable stutter fix: native StreamingPcmPlayer prepends 150ms PCM silence to the FIRST segment only — audio-session ramp clips the opening syllable otherwise. Don't remove the pad.
- Wake word is the bare companion name ("Buddy" alone, anything before it OK); words after the name run immediately as the first turn (same-breath, no ack pause). "bud" still needs "hey". stopDrive char-window tests (6000 chars from `const stopDrive`) are brittle — keep insertions near the top of stopDrive tiny.

Web streaming playback schedules segments on the AudioContext timeline — a stop/cancel path must halt already-scheduled sources too, not just clear buffered data, or the current segment plays out after End Trip. Any new playback path needs an explicit "halt what's already scheduled" hook.
