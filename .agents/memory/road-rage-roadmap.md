---
name: Road Rage roadmap complete
description: Status of all features shipped across two sessions
---

All features from the big roadmap (#37–#49) plus the full quality/polish batch (#5, #7, #8, #9, #11, #15, #18, #24, #25, #36, #50, #51, #52) are now in the main branch.

## Original roadmap (#37–#49)
- #37 Premium navigation UI (NavigationHUD, RouteBottomSheet, MapControls)
- #38 Saved places (Home/Work/recents via lib/savedPlaces.ts + SavedPlacesBar)
- #39 Multiple route alternatives (RouteAlternativesPicker)
- #40 Speed limit + shame (Google Roads API, polls 30s, +10 rage when 10+ mph over)
- #41 Lane guidance (maneuver string → amber strip in NavigationHUD)
- #42 ETA sharing (Share sheet in driving strip)
- #43 Speed cameras & hazards (/maps/hazards backend, HazardReportModal, map pins)
- #44 Rage-O-Meter (animated 0–100 score bar)
- #45 Trip Report Card (modal after arrival: grade + stats + Rager's verdict)
- #46 Rager Remembers (RagerRemembersCard shows past trip mistakes on mount)
- #47 Daily Mood (deterministic from date, 20 moods, chip on gate screen)
- #48 Jerk Report ('jerk' hazard kind, first in HazardReportModal)
- #49 Easter Egg (tap avatar 5× in 3s → unhinged rant)

## Quality/polish batch (#5, #7, #8, #9, #11, #15, #18, #24, #25, #36, #50, #51, #52)
- #5/#11 Speak queue: navSpeakBusyRef + navPendingRef — latest nav line plays after current finishes, voice turn always owns channel
- #7 Insult retry: one 1.5s retry before falling back to canned line
- #8 Advance turn warnings: "Heads up — in 180 feet, turn left" when 80–220m from step
- #9 GPS drift: OFF_ROUTE_METERS=100 + OFF_ROUTE_CONSECUTIVE=3 before accusing wrong turn
- #15 Avatar resilience: startAvatar retries with DEFAULT_AVATAR_ID if chosen character fails
- #18 Mic free on time: PcmCollector.play() now resolves when audio actually finishes (via playback status event), not a guessed timer
- #24 Stop billing on drop: stopAvatarSession(deadId) called immediately on reconnect, before new session starts
- #25 Voice pairing: each avatar character has defaultVoice; pickAvatarCharacter auto-switches voice
- #36 Frame-rate throttle tests: 11 tests in adaptiveQuality.test.ts cover tier stepping, recovery, bounce-prevention
- #50 Tests: savedPlaces.test.ts (8 tests) + tripHistory.test.ts (16 tests) — 56 total, all pass
- #51 Trip min duration: report only shown on arrival + elapsed >= 60s; driveStartTimeRef tracks real elapsed
- #52 Driver name: driverName field in RageContext + optional name input on gate + injected into fireEvent context

## Key files touched
- lib/audio.ts — PcmCollector.play() returns Promise<void> resolving on audio finish
- lib/avatars.ts — defaultVoice added to each AvatarCharacter
- contexts/RageContext.tsx — driverName field + setDriverName
- app/gate.tsx — name input (TextInput, optional, 32 chars)
- app/map.tsx — all the above wired together
- tests/savedPlaces.test.ts, tests/tripHistory.test.ts, tests/adaptiveQuality.test.ts
