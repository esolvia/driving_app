---
name: Mood chip UI removed
description: The animated daily-mood emoji chip (MoodChip) was deleted with the gate screen; only tier logic remains.
---
The MoodChip component lived in the mobile app's gate screen, which was deleted on 2026-08-10 ("Remove wizard steps 8 and gate..."). The rage-forecast card/dots also lived only on the gate screen — no forecast UI exists anywhere now; `lib/rageForecast.ts` (incl. the `fetchForecast` helper with its onSeverity lockstep contract) and its tests remain as the only production layer, kept for a possible rebuild. Forecast-dot visual tasks are obsolete unless the card is rebuilt. No mood chip UI exists anywhere now — `getMoodOfDay()` is only used in `map.tsx` to pass `moodTone` to API calls; `lib/dailyMood.ts` tier logic and `tests/moodAnimationTier.test.ts` remain.

**Why:** Several backlog tasks (glow ring pulse, calm/peaceful glow-off, etc.) still reference the chip and are obsolete unless the chip is re-introduced.

**How to apply:** Before implementing any mood-chip animation/visual task, verify the chip exists; if not, close the task as obsolete or confirm with the user whether to rebuild it.
