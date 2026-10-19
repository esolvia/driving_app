/**
 * Deterministic trip-start greeting (#voice-nav).
 *
 * Spoken VERBATIM through the nav speech channel the moment navigation
 * starts — it must never depend on the AI quip endpoint, so the driver
 * always hears a proper "here's your trip" opening even when the server
 * is unreachable (device TTS fallback still reads this exact text).
 *
 * Shape (per user spec):
 *   "Ok John, I see you're heading to McDonald's. If all goes well, this
 *    drive should take about 25 minutes. Put your seat belt on, and let's
 *    get started. Head northwest on Main Street."
 *
 * NOTE: keep this file free of any `@/` imports — an alias anywhere in a
 * test-reachable import chain flips esbuild into bundle mode and crashes
 * on react-native Flow syntax.
 */

export type GreetingTravelMode = 'driving' | 'walking' | 'bicycling' | 'transit';

/** "about 25 minutes" / "about 1 hour 10 minutes" / "about a minute". */
export function formatSpokenDuration(durationSeconds: number): string {
  const mins = Math.round(durationSeconds / 60);
  if (mins <= 1) return 'about a minute';
  if (mins < 60) return `about ${mins} minutes`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const hours = h === 1 ? '1 hour' : `${h} hours`;
  if (m === 0) return `about ${hours}`;
  return `about ${hours} ${m} ${m === 1 ? 'minute' : 'minutes'}`;
}

const MODE_VERB: Record<GreetingTravelMode, string> = {
  driving: 'drive',
  walking: 'walk',
  bicycling: 'ride',
  transit: 'trip',
};

const MODE_BUCKLE: Record<GreetingTravelMode, string> = {
  driving: 'Put your seat belt on, and',
  walking: 'Watch your step, and',
  bicycling: 'Helmet on, and',
  transit: 'Hold on tight, and',
};

export function buildStartGreeting(opts: {
  name?: string;
  destinationName?: string;
  durationSeconds?: number;
  firstInstruction?: string;
  travelMode: GreetingTravelMode;
  /** Deterministic weather sentence (#power-features), e.g. "Heads up — it's
   *  raining at your destination." Pre-built by the caller from cached data;
   *  this stays a verbatim, never-AI speech path. */
  weatherLine?: string;
}): string {
  const { name, destinationName, durationSeconds, firstInstruction, travelMode, weatherLine } = opts;
  const who = name ? `Ok ${name}` : 'Ok';
  const heading = destinationName
    ? `, I see you're heading to ${destinationName}.`
    : ", let's hit the road.";
  const eta =
    durationSeconds && durationSeconds > 0
      ? ` If all goes well, this ${MODE_VERB[travelMode]} should take ${formatSpokenDuration(durationSeconds)}.`
      : '';
  const weather = weatherLine ? ` ${sentenceCase(weatherLine)}` : '';
  const kickoff = ` ${MODE_BUCKLE[travelMode]} let's get started.`;
  const first = firstInstruction ? ` ${sentenceCase(firstInstruction)}` : '';
  return `${who}${heading}${eta}${weather}${kickoff}${first}`;
}

/** 0°=north compass bearing → spoken cardinal ("north", "southeast", ...). */
export function compassName(bearingDeg: number): string {
  const COMPASS = ['north', 'northeast', 'east', 'southeast', 'south', 'southwest', 'west', 'northwest'];
  const norm = ((bearingDeg % 360) + 360) % 360;
  return COMPASS[Math.round(norm / 45) % 8];
}

/**
 * Parking-lot departure lead-in (#lot-guidance).
 *
 * Routes snap to the nearest road, so a driver starting deep inside a big
 * parking lot gets a first instruction that only makes sense once they're
 * already out on the street. When the trip starts more than ~130 ft from the
 * route's first point, synthesize a "head northeast for about 400 feet to
 * reach the road" lead-in. Returns null when the driver is basically on the
 * route already.
 */
export function buildDepartureLeadIn(opts: {
  bearingDeg: number;
  distanceMeters: number;
}): string | null {
  const { bearingDeg, distanceMeters } = opts;
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 40) return null;
  const dPhrase = distanceMeters < 480
    ? `${Math.max(100, Math.round(distanceMeters * 3.281 / 100) * 100)} feet`
    : `${(distanceMeters / 1609.344).toFixed(1)} miles`;
  return `First, head ${compassName(bearingDeg)} for about ${dPhrase} to reach the road`;
}

/** Ensure the first instruction reads as its own sentence with a period. */
function sentenceCase(instruction: string): string {
  const t = instruction.trim();
  if (!t) return '';
  const capped = t.charAt(0).toUpperCase() + t.slice(1);
  return /[.!?]$/.test(capped) ? capped : `${capped}.`;
}
