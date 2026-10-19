/**
 * Neutral, functional fallback lines spoken when the AI quip service can't be
 * reached AND the active companion is NOT Karen.
 *
 * Why this exists: the canned INSULT_LIBRARY pools are written in Karen's
 * voice. Speaking them while a zen guide / tour guide / motivator is active
 * breaks character. When we can't get a fresh AI line, non-Karen companions
 * fall back to these short, character-free functional lines instead — they
 * convey the information without impersonating anyone.
 *
 * Karen keeps her canned library (those lines are authentically hers).
 */

const NEUTRAL_FALLBACKS: Record<string, string> = {
  greeting: 'Ready when you are.',
  walking_greeting: 'Walking mode is on. Ready when you are.',
  route_found: 'Route is ready — details are on screen.',
  wrong_turn: 'Missed the turn — recalculating.',
  reroute: 'Recalculating the route.',
  reroute_failed: "Heads up — I couldn't build a new route, so we're still on the old one. The map may be stale.",
  destination_fastfood: 'Destination set — routing now.',
  destination_generic: 'Destination set — routing now.',
  arrival: "You've arrived.",
  walking_arrival: "You've arrived.",
  geolocation_denied: 'I need location access to navigate. You can enable it in settings.',
  no_route_found: "I couldn't find a route for that. Try a different destination.",
  idle: '',
  speeding: "You're over the speed limit.",
  rage_threshold: '',
  destination_revisit: 'Destination set — routing now.',
  clean_run: 'Trip complete — nice driving.',
  lane_guidance: 'Check the lane guidance on screen.',
  lane_guidance_repeat: 'Check the lane guidance on screen.',
  jerk_reported: 'Report sent.',
  jerk_cluster: 'Heads up — multiple reports in this area.',
  eta_share: 'Sharing your ETA.',
  walking_pace: '',
  travel_mode_switch: 'Travel mode switched.',
  hazard_proximity: 'Hazard reported ahead — stay alert.',
  // User-triggered taps must NEVER be silent — a tap with no reply reads as a
  // broken button (#road-rage-silent). These stay character-neutral so they
  // can't leak Karen attitude into a kid-safe or unresolved companion.
  road_rage_tap: "Deep breaths — the traffic can't hear us, but I'm on your side out here.",
  road_rage_traffic: "This jam is testing everyone's patience — deep breaths, we'll get moving soon. I'm right here with you.",
  friend_poke: 'One of your friends just poked you through the app. Consider yourself officially poked.',
  poke_karen_tap: "Careful — poke me again and I'm picking the music for the rest of this drive.",
  cut_off: "Wow. Some people drive like the road owes them money. You're doing fine.",
};

/**
 * Return a neutral functional line for an event. Events with an empty string
 * are pure flavor — with no AI available there is nothing worth saying, and
 * the caller's speak('') is a no-op.
 */
export function getNeutralFallback(event: string): string {
  return NEUTRAL_FALLBACKS[event] ?? '';
}
