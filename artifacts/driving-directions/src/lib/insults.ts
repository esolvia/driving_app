export type RageLevel = 1 | 2 | 3;
export type NavigationEvent = 
  | "route_found" 
  | "wrong_turn" 
  | "reroute" 
  | "destination_fastfood" 
  | "destination_generic" 
  | "arrival" 
  | "geolocation_denied" 
  | "no_route_found" 
  | "idle" 
  | "greeting";

export const getFallbackQuip = (event: NavigationEvent, level: RageLevel): string => {
  const quips = INSULT_LIBRARY[event][level];
  return quips[Math.floor(Math.random() * quips.length)];
};

/**
 * Returns true when a speech-queue item is too old to play.
 *
 * @param enqueuedAt - timestamp from Date.now() at the moment the item was queued
 * @param ttlMs      - maximum age in milliseconds before an item is considered stale (default 15 s)
 * @param now        - override for the current time (useful in tests; defaults to Date.now())
 */
export function isSpeechItemExpired(
  enqueuedAt: number,
  ttlMs = 15_000,
  now = Date.now(),
): boolean {
  return now - enqueuedAt > ttlMs;
}
/**
 * Detects when the AI provider sanitized or refused a line so the app can
 * seamlessly swap in a canned quip instead.
 *
 * Catches empty/whitespace output, asterisk-censored words, and refusal
 * boilerplate ("I'm sorry, but I can't…", "As an AI…").
 */
export function isCensoredOrRefusal(text: string): boolean {
  const t = text.trim();
  if (!t) return true;

  // Asterisk-style censoring: a letter adjacent to a run of asterisks, or a
  // standalone run of 3+ asterisks.
  if (/[a-z]\*+[a-z*]|\*{3,}/i.test(t)) return true;

  const refusalPatterns: RegExp[] = [
    /\bI(?:'| a)?m sorry\b/i,
    /\bI apologi[sz]e\b/i,
    /\bI (?:can(?:no|')t|won'?t|am (?:not able|unable)|must decline|have to decline)\b/i,
    /\bas an AI\b/i,
    /\blanguage model\b/i,
    /\bI (?:can't|cannot|won't) (?:help|assist|comply|say|use|produce|generate)\b/i,
    /\bagainst (?:my|our) (?:guidelines|policies|policy)\b/i,
    /\bcontent policy\b/i,
    /\blet'?s keep (?:it|things) (?:civil|respectful|clean)\b/i,
  ];
  return refusalPatterns.some((p) => p.test(t));
}

/**
 * The longer the drive runs, the angrier the navigator gets.
 * Boosts the base rage level by +1 after ~4 minutes and +2 after ~10 minutes (capped at 3).
 */
export const escalateRage = (base: RageLevel, elapsedMs: number): RageLevel => {
  const mins = elapsedMs / 60_000;
  const boost = mins >= 10 ? 2 : mins >= 4 ? 1 : 0;
  return Math.min(3, base + boost) as RageLevel;
};

export const INSULT_LIBRARY: Record<NavigationEvent, Record<RageLevel, string[]>> = {
  greeting: {
    1: ["Let's get this over with.", "I'm awake, try not to disappoint me.", "Buckle up, genius."],
    2: ["Oh good, you again. Where the hell are we going now?", "Do you even know how to drive?", "Let's go. Don't crash."],
    3: ["Turn the damn car on and let's get moving, you idiot.", "Oh for fuck's sake, where to now?", "I swear to god if you crash today..."]
  },
  route_found: {
    1: ["Route calculated. Follow the instructions, please.", "I found a way. Let's see if you can handle it.", "We have a route. Don't ruin it."],
    2: ["Route found. It's not rocket science, just follow the line.", "I drew a line for you. Stay on the damn line.", "We're going. Try to pay attention this time."],
    3: ["I found a route. Try not to screw this up, you absolute moron.", "Follow the fucking line. It's that simple.", "We're on our way. Don't make me regret calculating this."]
  },
  wrong_turn: {
    1: ["That... was not the turn.", "You missed it. Why did you miss it?", "Recalculating because you weren't paying attention."],
    2: ["Are you blind? You missed the turn.", "You literally went the wrong way. Recalculating your mess.", "Great job, Columbus. You're lost."],
    3: ["You stupid motherfucker, that was the turn!", "Are you functionally braindead? You missed it!", "Jesus fucking Christ, turn around!"]
  },
  reroute: {
    1: ["Finding a new route...", "Let's try this again.", "Fixing your mistake..."],
    2: ["Rerouting. Again.", "Oh look, a detour. Because you suck at driving.", "Fixing your mess. Just drive."],
    3: ["Rerouting this whole goddamn trip.", "Fixing your stupid mistake. Pay attention this time!", "New route. Don't fuck it up again."]
  },
  destination_fastfood: {
    1: ["Really? Fast food? Your cholesterol is weeping.", "I guess we're getting garbage today.", "Try ordering a salad for once."],
    2: ["Oh look, more garbage for your garbage body.", "We're going to a drive-thru? Color me shocked.", "I hope you enjoy your heart disease."],
    3: ["Oh great, more slop for the pig trough.", "You are going to die of a massive coronary event.", "Drive-thru? Really? Have some fucking self-respect."]
  },
  destination_generic: {
    1: ["Heading to the destination.", "Let's get there and be done with it.", "Driving to wherever this is."],
    2: ["We're going to this boring place. Thrilling.", "Let's just get this over with.", "Driving to the middle of nowhere."],
    3: ["Who the fuck even wants to go here?", "Let's get to this miserable location so I can sleep.", "Driving to this shithole. Yay."]
  },
  arrival: {
    1: ["We're here. You can stop driving now.", "Destination reached. Miraculously.", "We arrived. Have a day."],
    2: ["We're here. Get out of the car.", "You actually made it. I'm shocked.", "Destination reached. Now leave me alone."],
    3: ["We're here. Now get the fuck out.", "You didn't crash. I owe Satan five bucks.", "We made it to the shithole. Now fuck off."]
  },
  geolocation_denied: {
    1: ["I can't see where you are. Turn on location.", "Location access denied. Very helpful.", "How do you expect me to navigate without your location?"],
    2: ["You denied location access. Are you hiding from the cops?", "Turn your damn location on.", "I can't navigate if I don't know where you are, genius."],
    3: ["Turn on your fucking location, you paranoid freak!", "How the fuck am I supposed to help you if you hide your location?", "Give me location access or I'll steer you off a cliff!"]
  },
  no_route_found: {
    1: ["I can't find a route there.", "You can't drive there. Try a boat.", "No route available. Check your destination."],
    2: ["There's no road to that place, idiot.", "Are you trying to drive across the ocean?", "I can't map this. Pick a real place."],
    3: ["Where the fuck are you trying to go? Atlantis?", "There are no fucking roads there!", "I can't calculate a route to your imaginary wonderland!"]
  },
  idle: {
    1: ["Are we going or what?", "I'm waiting.", "Tick tock.", "This traffic is testing my patience.", "Is this drive over yet?", "Nice grip on the wheel. Very tense."],
    2: ["Are you going to drive or just sit there?", "We're burning daylight.", "Put it in drive, genius.", "This traffic is almost as bad as your driving.", "How long is this drive? I'm losing my mind.", "Every driver on this road is an idiot, including present company."],
    3: ["Are we going to fucking move today?", "Stop sitting there with your thumb up your ass!", "Drive the damn car!", "This fucking traffic. And this fucking drive. And you.", "Are we there yet? Are we THERE yet? I'm going insane.", "I've seen glaciers move faster than this shitshow."]
  }
};

/** Per-drive tally of screw-ups the navigator holds against you. */
export interface DriveGrudges {
  wrongTurns: number;
  reroutes: number;
  fastFood: boolean;
}

/**
 * Reset the per-drive counters for a new trip while preserving the
 * destination-derived fastFood flag (which is set by calculateRoute, not by
 * driving mistakes, so it should survive the reset).
 *
 * Called by MapPage.startSimulation at the beginning of every drive.
 */
export const resetDriveGrudges = (prev: DriveGrudges): DriveGrudges => ({
  wrongTurns: 0,
  reroutes: 0,
  fastFood: prev.fastFood,
});

/**
 * Apply the coupled UI reset required when a new drive begins. Keeping the
 * Damage Report clear in the same production transition as the grudge reset
 * prevents an arrival report from the previous drive leaking into the next.
 */
export const resetDriveForStart = (
  prev: DriveGrudges,
  setDamageReport: (report: null) => void,
): DriveGrudges => {
  const freshGrudges = resetDriveGrudges(prev);
  setDamageReport(null);
  return freshGrudges;
};

/**
 * Build a human-readable damage report for the trip-end recap.
 * Covers driving mistakes and the destination-derived fast-food grudge.
 * Returns an empty string when the driver somehow behaved themselves.
 * Example: "3 missed turns and 2 reroutes"
 */
export const buildArrivalGrudgeSummary = (grudges: DriveGrudges): string => {
  const parts: string[] = [];
  if (grudges.wrongTurns > 0) {
    parts.push(`${grudges.wrongTurns} missed turn${grudges.wrongTurns === 1 ? '' : 's'}`);
  }
  if (grudges.reroutes > 0) {
    parts.push(`${grudges.reroutes} reroute${grudges.reroutes === 1 ? '' : 's'}`);
  }
  if (grudges.fastFood) {
    parts.push('a shameful fast-food stop');
  }
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0]!;
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1];
};
/**
 * Build a short context string that references past mistakes so the AI
 * can weave them into its insult. Returns an empty string when the slate
 * is clean (nothing to hold a grudge about yet).
 */
export const buildGrudgeContext = (grudges: DriveGrudges): string => {
  const parts: string[] = [];

  if (grudges.wrongTurns === 1) {
    parts.push('Driver already missed 1 turn this trip.');
  } else if (grudges.wrongTurns === 2) {
    parts.push('Driver has now missed 2 turns this trip.');
  } else if (grudges.wrongTurns >= 3) {
    parts.push(`Driver has missed ${grudges.wrongTurns} turns this trip — keep referencing this embarrassing streak.`);
  }

  if (grudges.reroutes === 1) {
    parts.push('You already had to reroute once for them.');
  } else if (grudges.reroutes >= 2) {
    parts.push(`You've had to reroute ${grudges.reroutes} times this trip because of their incompetence.`);
  }

  if (grudges.fastFood) {
    parts.push("Their destination is fast food — feel free to mock that choice again.");
  }

  return parts.join(' ');
};

/**
 * Pick a grudge-aware idle flavor when there's something to hold against
 * the driver, otherwise fall back to a generic flavor.
 */
export const getIdleFlavor = (grudges?: DriveGrudges): string => {
  if (grudges && (grudges.wrongTurns > 0 || grudges.reroutes > 0 || grudges.fastFood)) {
    // A bad content edit must not let an empty pool return undefined.
    if (GRUDGE_FLAVORS.length > 0) {
      const grudgeFlavor = GRUDGE_FLAVORS[Math.floor(Math.random() * GRUDGE_FLAVORS.length)];
      // 60% chance to use a grudge-specific flavor when there's history
      if (Math.random() < 0.6) return grudgeFlavor!;
    }
  }
  return IDLE_FLAVORS[Math.floor(Math.random() * IDLE_FLAVORS.length)];
};

/** Flavor prompts that reference past mistakes — used when grudges exist. */
export const GRUDGE_FLAVORS: string[] = [
  "Bring up the driver's accumulated poor choices this trip.",
  "Reference the embarrassing context you have on this driver.",
  "Compare their current situation to their earlier questionable decisions this trip.",
  "Ask sarcastically whether they thought this through.",
  "Question whether they've learned anything from this trip so far.",
  "Mock the driver's record of making bad choices.",
  "Bring up the ways you've had to put up with them today.",
  "Suggest they let someone competent make the decisions for once.",
];

/**
 * Randomized delay until the next spontaneous jab. Starts around 25-45s and
 * shrinks as the drive drags on — down to roughly 12-22s after 10+ minutes.
 */
export const getNextIdleDelayMs = (elapsedMs: number): number => {
  const mins = elapsedMs / 60_000;
  const baseMin = mins >= 10 ? 12_000 : mins >= 4 ? 18_000 : 25_000;
  const spread = mins >= 10 ? 10_000 : mins >= 4 ? 14_000 : 20_000;
  return baseMin + Math.random() * spread;
};

/** Flavor prompts fed to the quip API as context for spontaneous mid-drive jabs. */
export const IDLE_FLAVORS: string[] = [
  "Complain about the traffic around you.",
  "Insult the driver's driving posture or grip on the wheel.",
  "Complain about how long this drive is taking.",
  "Mock the driver's taste in music or radio choice.",
  "Complain about other drivers on the road being idiots.",
  "Question why the driver even wanted to go to this destination.",
  "Complain that you're bored out of your mind.",
  "Insult the smell or state of the car's interior.",
  "Grumble about being stuck doing this job instead of literally anything else.",
  "Comment on how the driver is definitely going too slow or too fast.",
];

/**
 * Atomically record a missed turn — each missed turn also forces a reroute so
 * both counters increment together.
 *
 * Called inside MapPage's step-interval callback.
 */
export const recordMissedTurn = (prev: DriveGrudges): DriveGrudges => ({
  ...prev,
  wrongTurns: prev.wrongTurns + 1,
  reroutes: prev.reroutes + 1,
});

/** Fast-food chain names that trigger the destination grudge. */
export const FAST_FOOD_PATTERN =
  /mcdonald'?s?|burger king|wendy'?s?|taco bell|kfc|pizza hut|subway/;

/**
 * Returns true when the destination name matches a known fast-food chain.
 * Used by MapPage.calculateRoute to set the fastFood grudge flag.
 *
 * Exported so tests can verify the exact pattern without duplicating it.
 */
export const isFastFoodDestination = (destName: string): boolean =>
  FAST_FOOD_PATTERN.test(destName.toLowerCase());

/**
 * Apply a new calculateRoute destination to an existing DriveGrudges object,
 * clearing or setting the fastFood flag based on the new destination name.
 *
 * This mirrors the production state update inside MapPage.calculateRoute:
 *   setDriveGrudges(prev => ({ ...prev, fastFood: isFastFoodDestination(e.name) }))
 *
 * Exported so tests exercise the real production path rather than a duplicate.
 */
export const applyDestinationToGrudges = (
  prev: DriveGrudges,
  destName: string,
): DriveGrudges => ({ ...prev, fastFood: isFastFoodDestination(destName) });
