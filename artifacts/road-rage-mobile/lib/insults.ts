import type { RageLevel } from './rageConstants';

export type NavigationEvent =
  | 'route_found'
  | 'wrong_turn'
  | 'reroute'
  | 'destination_fastfood'
  | 'destination_generic'
  | 'arrival'
  | 'geolocation_denied'
  | 'no_route_found'
  | 'idle'
  | 'speeding'
  | 'greeting'
  | 'rage_threshold'
  | 'destination_revisit'
  | 'clean_run'
  | 'lane_guidance'
  | 'jerk_reported'
  | 'jerk_cluster'
  | 'eta_share'
  | 'walking_greeting'
  | 'walking_arrival'
  | 'walking_pace'
  | 'lane_guidance_repeat'
  | 'travel_mode_switch'
  | 'hazard_proximity'
  | 'road_rage_tap'
  | 'road_rage_traffic'
  | 'poke_karen_tap'
  | 'friend_poke'
  | 'cut_off'
  | 'reroute_failed';

export const getFallbackQuip = (
  event: NavigationEvent,
  level: RageLevel,
): string => {
  const quips = INSULT_LIBRARY[event][level];

  if (quips && quips.length > 0) {
    return quips[Math.floor(Math.random() * quips.length)];
  }

  // Pool is empty — warn and try adjacent rage levels as fallback
  const isDev =
    typeof __DEV__ !== 'undefined'
      ? __DEV__
      : process.env.NODE_ENV === 'development';

  if (isDev) {
    throw new Error(
      `[getFallbackQuip] INSULT_LIBRARY["${event}"][${level}] is empty — the pool has been wiped.`,
    );
  } else {
    console.error(
      `[getFallbackQuip] INSULT_LIBRARY["${event}"][${level}] is empty — falling back to adjacent level.`,
    );
  }

  const RAGE_LEVELS: RageLevel[] = [1, 2, 3];
  const candidates = RAGE_LEVELS.filter((l) => l !== level).sort(
    (a, b) => Math.abs(a - level) - Math.abs(b - level),
  );

  for (const fallbackLevel of candidates) {
    const fallbackPool = INSULT_LIBRARY[event][fallbackLevel];
    if (fallbackPool && fallbackPool.length > 0) {
      return fallbackPool[Math.floor(Math.random() * fallbackPool.length)];
    }
  }

  // Every level is empty — nothing left to return
  console.error(
    `[getFallbackQuip] All pools for INSULT_LIBRARY["${event}"] are empty — returning blank string.`,
  );
  return '';
};

/**
 * Return the correct drive-start event for the given travel mode.
 * Walking trips must open with 'walking_greeting' so users hear
 * walking-specific quips instead of driving ones.
 */
export const selectStartEvent = (
  travelMode: 'driving' | 'walking' | 'bicycling' | 'transit',
): NavigationEvent => (travelMode === 'walking' ? 'walking_greeting' : 'greeting');

/**
 * Replaces the `{name}` placeholder in a quip with the driver's name.
 * When `name` is empty the placeholder (and any surrounding whitespace) is
 * stripped so the sentence still reads naturally.
 */
export const interpolateName = (quip: string, name: string): string => {
  if (name) return quip.replace(/\{name\}/g, name);
  // Remove "{name}, " or ", {name}" or just "{name}" gracefully
  return quip.replace(/,?\s*\{name\}[\s,]*/g, ' ').replace(/\s{2,}/g, ' ').trim();
};

/** Detect a sanitized/refused AI reply so we can swap in a canned line. */
export const looksCensored = (text: string, level: RageLevel): boolean => {
  if (!text.trim()) return true;
  if (/\w\*{2,}/.test(text)) return true;
  return (
    level >= 2 &&
    /i (can'?t|won'?t|cannot) (help|assist|do that)|as an ai/i.test(text)
  );
};

export const INSULT_LIBRARY: Record<
  NavigationEvent,
  Record<RageLevel, string[]>
> = {
  greeting: {
    1: [
      "Let's get this over with.",
      "I'm awake, try not to disappoint me.",
      'Buckle up, genius.',
      "Alright, {name}. Let's get this over with.",
      "Ready to embarrass yourself, {name}? Let's go.",
    ],
    2: [
      'Oh good, you again. Where the hell are we going now?',
      'Do you even know how to drive?',
      "Let's go. Don't crash.",
      'Oh good, {name}. Where the hell are we going now?',
      '{name}, do you even know how to drive? Let\'s find out.',
    ],
    3: [
      "Turn the damn car on and let's get moving, you idiot.",
      "Oh for fuck's sake, where to now?",
      'I swear to god if you crash today...',
      "Listen up, {name} — turn the damn car on and let's move, you idiot.",
      "Oh for fuck's sake, {name}. Where to now?",
    ],
  },
  route_found: {
    1: [
      'Route calculated. Follow the instructions, please.',
      "I found a way. Let's see if you can handle it.",
      "We have a route. Don't ruin it.",
    ],
    2: [
      "Route found. It's not rocket science, just follow the line.",
      'I drew a line for you. Stay on the damn line.',
      "We're going. Try to pay attention this time.",
    ],
    3: [
      'I found a route. Try not to screw this up, you absolute moron.',
      "Follow the fucking line. It's that simple.",
      "We're on our way. Don't make me regret calculating this.",
    ],
  },
  wrong_turn: {
    1: [
      'That... was not the turn.',
      'You missed it. Why did you miss it?',
      "Recalculating because you weren't paying attention.",
      'Seriously, {name}? A wrong turn already?',
    ],
    2: [
      'Are you blind? You missed the turn.',
      'You literally went the wrong way. Recalculating your mess.',
      "Great job, Columbus. You're lost.",
      '{name}, that was NOT the turn. Unbelievable.',
    ],
    3: [
      'You stupid motherfucker, that was the turn!',
      'Are you functionally braindead? You missed it!',
      'Jesus fucking Christ, turn around!',
      '{name}! THAT WAS THE TURN! What is WRONG WITH YOU?!',
    ],
  },
  reroute: {
    1: ['Finding a new route...', "Let's try this again.", 'Fixing your mistake...', 'Rerouting, {name}. Again.'],
    2: [
      'Rerouting. Again.',
      'Oh look, a detour. Because you suck at driving.',
      'Fixing your mess. Just drive.',
      '{name}, I am rerouting your mess. Pay attention this time.',
    ],
    3: [
      'Rerouting this whole goddamn trip.',
      'Fixing your stupid mistake. Pay attention this time!',
      "New route. Don't fuck it up again.",
      '{name}, you absolute disaster — rerouting AGAIN.',
    ],
  },
  reroute_failed: {
    1: [
      "The network gave up. You're on your own with the old route. Good luck.",
      "Reroute failed. The internet quit on you. Seems about right.",
      "I tried to fix your mess and the server hung up on me. Stay on the old route.",
    ],
    2: [
      "I tried to reroute you and the network blew it. Old route is all you've got. Moron.",
      "Reroute failed — the server is as useless as you are. Try to remember the old route.",
      "Network error. Brilliant. You went off-route AND now you're stuck with the stale map. Well done.",
    ],
    3: [
      "I tried to reroute you and the network blew it. Good luck. You're going to need it.",
      "Reroute FAILED. The internet decided to die at the worst possible moment — perfect timing for a disaster like you.",
      "Oh GREAT. Network failure. You're lost, the server's lost, everyone is lost. I hope you have a paper map.",
    ],
  },
  destination_fastfood: {
    1: [
      'Really? Fast food? Your cholesterol is weeping.',
      "I guess we're getting garbage today.",
      'Try ordering a salad for once.',
    ],
    2: [
      'Oh look, more garbage for your garbage body.',
      "We're going to a drive-thru? Color me shocked.",
      'I hope you enjoy your heart disease.',
    ],
    3: [
      'Oh great, more slop for the pig trough.',
      'You are going to die of a massive coronary event.',
      'Drive-thru? Really? Have some fucking self-respect.',
    ],
  },
  destination_generic: {
    1: [
      'Heading to the destination.',
      "Let's get there and be done with it.",
      'Driving to wherever this is.',
    ],
    2: [
      "We're going to this boring place. Thrilling.",
      "Let's just get this over with.",
      'Driving to the middle of nowhere.',
    ],
    3: [
      'Who the fuck even wants to go here?',
      "Let's get to this miserable location so I can sleep.",
      'Driving to this shithole. Yay.',
    ],
  },
  arrival: {
    1: [
      "We're here. You can stop driving now.",
      'Destination reached. Miraculously.',
      'We arrived. Have a day.',
      "We're here, {name}. You can stop driving now.",
      'Destination reached, {name}. Miraculously.',
    ],
    2: [
      "We're here. Get out of the car.",
      "You actually made it. I'm shocked.",
      'Destination reached. Now leave me alone.',
      "We're here, {name}. Get out of the car.",
      "You actually made it, {name}. I'm genuinely shocked.",
    ],
    3: [
      "We're here. Now get the fuck out.",
      "You didn't crash. I owe Satan five bucks.",
      'We made it to the shithole. Now fuck off.',
      "We're here, {name}. Now get the fuck out.",
      "You didn't crash, {name}. I owe Satan five bucks.",
    ],
  },
  geolocation_denied: {
    1: [
      "I can't see where you are. Turn on location.",
      'Location access denied. Very helpful.',
      'How do you expect me to navigate without your location?',
    ],
    2: [
      'You denied location access. Are you hiding from the cops?',
      'Turn your damn location on.',
      "I can't navigate if I don't know where you are, genius.",
    ],
    3: [
      'Turn on your fucking location, you paranoid freak!',
      'How the fuck am I supposed to help you if you hide your location?',
      "Give me location access or I'll steer you off a cliff!",
    ],
  },
  no_route_found: {
    1: [
      "I can't find a route there.",
      "You can't drive there. Try a boat.",
      'No route available. Check your destination.',
    ],
    2: [
      "There's no road to that place, idiot.",
      'Are you trying to drive across the ocean?',
      "I can't map this. Pick a real place.",
    ],
    3: [
      'Where the fuck are you trying to go? Atlantis?',
      'There are no fucking roads there!',
      "I can't calculate a route to your imaginary wonderland!",
    ],
  },
  speeding: {
    1: ["Slow down, leadfoot. The limit is there for a reason.", "You're speeding. Idiot.", "Congratulations — you're going to get a ticket.", "{name}, ease off the gas. This is not a race."],
    2: ["You absolute maniac. Slow the hell down.", "The speed limit exists, moron. USE IT.", "Are you trying to get pulled over? Back off the gas!", "{name}, SLOW DOWN. The speed limit is not a suggestion."],
    3: ["SLOW THE FUCK DOWN, you goddamn lunatic!", "You're going to kill someone, you reckless idiot!", "I SAID SLOW DOWN! Jesus Christ, are you insane?!", "{name}! SLOW THE FUCK DOWN before you kill us both!"],
  },
  idle: {
    1: ['Are we going or what?', "I'm waiting.", 'Tick tock.'],
    2: [
      'Are you going to drive or just sit there?',
      "We're burning daylight.",
      'Put it in drive, genius.',
    ],
    3: [
      'Are we going to fucking move today?',
      'Stop sitting there with your thumb up your ass!',
      'Drive the damn car!',
    ],
  },
  rage_threshold: {
    1: [
      "You're actually getting worse. Impressive, in a sad way.",
      "I'm disappointed but not surprised.",
      "Have you considered taking the bus? Just a thought.",
      "I've seen better driving from a shopping cart.",
    ],
    2: [
      "You are ACTIVELY getting worse as this drive goes on.",
      "I cannot believe I'm stuck navigating for you.",
      "Is this a prank? Are you trying to be this bad?",
      "Your driving is a personal attack on me.",
    ],
    3: [
      "You are a MENACE. An actual, certified road MENACE.",
      "I have never — in my entire existence — suffered through driving this catastrophically bad.",
      "WHAT IS WRONG WITH YOU? Seriously. I want to know.",
      "You're getting WORSE. HOW is that even possible?!",
    ],
  },
  destination_revisit: {
    1: [
      "Back here again. Last time didn't teach you anything, apparently.",
      "You really liked it so much you came back. Or you just can't navigate anywhere new.",
      "I remember this place. I remember YOUR performance getting here last time.",
    ],
    2: [
      "Oh great. This place again. You know you screwed up the route last time, right?",
      "Return trip. Brave. Stupid, but brave.",
      "You're going BACK there? After what happened last time?",
    ],
    3: [
      "You're going back to this place. After the disaster last time. I am speechless.",
      "You know what? Fine. Let's see if you can fuck it up in new ways this time.",
      "Back again. I remember every wrong turn you made. Every. Single. One.",
    ],
  },
  clean_run: {
    1: [
      "Fine. You didn't completely humiliate yourself. Don't let it go to your head.",
      "I suppose that was... acceptable. Don't expect a parade.",
      "Well. No wrong turns. No speeding. I'm almost at a loss. Almost.",
    ],
    2: [
      "Fine. You didn't completely humiliate yourself. Don't let it go to your head.",
      "I cannot believe I'm saying this, but... that was a clean trip. I'm suspicious of you.",
      "No wrong turns. No speeding. What is happening. I don't like this.",
    ],
    3: [
      "Fine. You didn't completely humiliate yourself. Don't let it go to your head.",
      "What the... you actually drove like a normal person? I need a moment. Don't ruin it by talking.",
      "I hate this. I hate that I have nothing to yell at you about. This is the worst day of my life.",
    ],
  },
  lane_guidance: {
    1: [
      "Get in the correct lane before you screw this up.",
      "Check your lanes. This turn requires some coordination.",
      "Highlighted lane. Use it. Now.",
      "Multiple lanes ahead — the orange one is yours. Don't overthink it.",
    ],
    2: [
      "Get in the right lane, you lane-drifting disaster.",
      "Wrong lane again? The orange one is YOUR lane. Move.",
      "That lane. The highlighted one. Get in it before we miss the exit!",
      "It's a multi-lane road and you're already in the wrong one, aren't you.",
    ],
    3: [
      "GET IN THE FUCKING LANE! The orange one! Are you blind?!",
      "Move your ass to the correct lane RIGHT NOW, you lane-weaving idiot!",
      "THAT LANE! The one I highlighted! Jesus Christ, how hard is this?!",
      "Multiple lanes, ONE correct answer. You're still getting it wrong. Unbelievable.",
    ],
  },
  jerk_reported: {
    1: [
      "Reported. That idiot has been noted.",
      "Done. Justice, such as it is, has been served.",
      "Reported. They'll get what's coming to them.",
    ],
    2: [
      "Reported. That moron is officially on the record.",
      "Done. I hope karma finds them immediately.",
      "Logged. The universe owes you one.",
    ],
    3: [
      "Reported. They'll get what's coming. Enjoy the catharsis.",
      "DONE. That absolute menace is on the record. Feel better?",
      "Reported, you magnificent rage machine. Now focus on the road.",
    ],
  },
  jerk_cluster: {
    1: [
      "Heads up — multiple jerk reports ahead. Stay alert.",
      "Bad driver activity reported near here. Brace yourself.",
      "Several idiots have been flagged in this area. Watch out.",
    ],
    2: [
      "Three idiots reported at this exit today. You'll fit right in.",
      "Multiple morons flagged ahead. Keep your distance from everyone.",
      "This stretch has a jerk problem. Eyes up, genius.",
    ],
    3: [
      "Oh great — a certified idiot cluster ahead. These are YOUR people apparently.",
      "Multiple jerks reported near here. This road is a disaster zone.",
      "Three certified assholes flagged in this area. Welcome to hell.",
    ],
  },
  eta_share: {
    1: [
      "Sharing your ETA? They'll know you're late.",
      "Oh, warning people you're coming. Thoughtful. Unusual.",
      "ETA shared. Don't make a liar out of me.",
      "{name}, they'll know you're late the moment that notification lands.",
    ],
    2: [
      "Sharing your ETA? Bold move given how you've been driving.",
      "You're alerting people? They deserve the full warning.",
      "ETA sent. I'd add a disclaimer about your lane discipline, but fine.",
      "Bold of you, {name}. Warn them you're coming so they can brace themselves.",
    ],
    3: [
      "Sharing your ETA? They should pray you actually make it.",
      "Oh great, now MORE people know you're on the road. Fan-fucking-tastic.",
      "ETA shared. I'd have added 'if this idiot doesn't crash first' but sure.",
      "Congratulations, {name} — now everyone knows a menace is inbound.",
    ],
  },
  travel_mode_switch: {
    1: [
      "Switching to walking? Fine. Don't blame me when it takes forever.",
      "Back to driving, I see. Try not to hit anything.",
      "Mode changed. I'll pretend I'm not embarrassed for you.",
      "{name}, switching to walking? Fine. Don't blame me when it takes forever.",
      "Back to driving, {name}? Try not to hit anything.",
    ],
    2: [
      "Oh, now you're walking? Good luck with that mediocre decision.",
      "Switched to driving. Finally. I was dying of secondhand shame.",
      "You changed modes. Make up your mind before I lose the will to navigate.",
      "Oh, now you're walking, {name}? Good luck with that mediocre decision.",
      "{name}, you changed modes. Make up your mind before I lose the will to navigate.",
    ],
    3: [
      "Walking now? Unbelievable. You've hit a new low.",
      "Back to driving. About damn time. My GPS chip was weeping.",
      "You switched modes. Pick one and commit, you indecisive disaster.",
      "Walking now, {name}? Unbelievable. You've hit a new low.",
      "{name}, you switched modes. Pick one and commit, you indecisive disaster.",
    ],
  },
  walking_greeting: {
    1: [
      "Walking? Seriously? You called a navigator for this.",
      "You're on foot. I went to school for traffic algorithms. This is humiliating.",
      "Walking mode. Great. My GPS chip is weeping.",
      "{name}, you called a navigator to walk you somewhere. Really.",
      "On foot again, {name}? My algorithms weep for you.",
    ],
    2: [
      "Walking. You couldn't even bother to drive. Unbelievable.",
      "Oh wonderful, I'm a pedestrian navigator now. My life's work.",
      "On foot. Because apparently your car is too good for you.",
      "Walking again, {name}? I'm a GPS, not a trail guide.",
      "Oh wonderful, {name}. I'm your personal pedestrian navigator now. This is my legacy.",
    ],
    3: [
      "You're fucking walking? I do DRIVING directions. You shambling disaster.",
      "Walking mode. I can't believe this is my existence right now.",
      "Oh for god's sake, you're on foot. Every step is an insult to my engineering.",
      "You're fucking WALKING, {name}? I went to school for traffic algorithms, not foot traffic.",
      "Oh for god's sake, {name} — on foot. Every shambling step is an insult to my engineering.",
    ],
  },
  walking_arrival: {
    1: [
      "You made it. On foot. Somehow. I'm not impressed.",
      "Arrived. I've navigated faster grocery carts.",
      "You've reached your destination. Your knees must be thrilled.",
      "You made it, {name}. On foot. Somehow. I'm not impressed.",
      "Arrived, {name}. Your knees must be absolutely thrilled.",
    ],
    2: [
      "You shuffled your way here. Against all odds, you arrived.",
      "Destination reached. I've seen glaciers move with more urgency.",
      "You made it. I'd say great job but you literally just walked.",
      "You shuffled your way here, {name}. Against all odds, you arrived.",
      "{name}, I've seen glaciers cover ground faster. But sure, you made it.",
    ],
    3: [
      "Holy shit, you actually made it. Walking. Like a person from 1400.",
      "You reached your destination. I need a drink. You need a car.",
      "Arrived. Next time, maybe consider motorized transport, you absolute caveman.",
      "Holy shit, {name}, you actually made it. Walking. Like a peasant from 1400.",
      "You reached your destination, {name}. I need a drink. You need a car. Badly.",
    ],
  },
  walking_pace: {
    1: [
      "You walk like your knees filed for bankruptcy.",
      "Pick it up. A crosswalk signal is outrunning you.",
      "Your pace is medically concerning. Are you okay?",
      "{name}, you walk like your knees filed for bankruptcy.",
      "Pick it up, {name}. A crosswalk signal is outrunning you.",
    ],
    2: [
      "You walk like you're waiting for a bus that already left.",
      "Incredible. A snail just lapped you.",
      "I've seen continental drift move faster than this.",
      "{name}, you walk like you're waiting for a bus that already left.",
      "Incredible, {name}. A snail just lapped you.",
    ],
    3: [
      "You walk like your legs hate you personally.",
      "Are you actually moving? I genuinely cannot tell.",
      "Move your ass. A parking lot is aging faster than you're walking.",
      "{name}, you walk like your legs hate you personally.",
      "Move your ass, {name}. A parking lot is aging faster than you're walking.",
    ],
  },
  lane_guidance_repeat: {
    1: [
      "AGAIN?! You ignored ANOTHER lane warning. Are you doing this on purpose?",
      "That's the second lane warning you've blown past. I'm starting to think you enjoy being wrong.",
      "You missed the lane. Again. This is a pattern. A deeply concerning pattern.",
    ],
    2: [
      "AGAIN?! You ignored ANOTHER lane warning! Are you physically incapable of using the correct lane?",
      "That's twice now. TWICE you've ignored the lane I told you to use. Do you hate me?",
      "You did it AGAIN. You absolute lane-abandoning disaster. The highlighted lane! It's highlighted!",
    ],
    3: [
      "AGAIN?! Are you KIDDING ME?! You ignored ANOTHER lane warning! What is WRONG WITH YOU?!",
      "YOU DID IT AGAIN! That's the SECOND lane warning you've blown through like it doesn't exist! I HATE YOU!",
      "ANOTHER ONE?! How many times do I have to tell you?! THE HIGHLIGHTED LANE! USE THE HIGHLIGHTED LANE!",
    ],
  },
  hazard_proximity: {
    1: [
      "Heads up — something nasty reported ahead. Try to notice it this time.",
      "Hazard ahead. I know you won't slow down, but I said it.",
      "Watch it up here. Something was reported.",
    ],
    2: [
      "There's a hazard reported ahead. Brace yourself, genius.",
      "Something's been reported up ahead. Maybe pay attention for once?",
      "Hazard alert. Not that you care about warnings, but there it is.",
    ],
    3: [
      "HAZARD AHEAD! Wake up and look at the road for five goddamn seconds!",
      "Something nasty reported up ahead. Don't drive into it like an idiot!",
      "HEADS UP! Hazard reported! Can you just NOT crash for once?!",
    ],
  },

  // ── Road Rage tap: Karen defends the driver, fury directed outward ───────────
  // Speed-aware variant (#instant-rage): the car is stopped or crawling, so
  // the fury targets the JAM itself, not a passing driver.
  road_rage_traffic: {
    1: [
      "We're not driving, we're parked with extra steps. Somebody up front forgot how pedals work.",
      "This jam has a leader. Somewhere up there is one person braking for absolutely nothing.",
      "Traffic like this is just a parade where everyone forgot the floats.",
    ],
    2: [
      "We've moved four feet in five minutes. FOUR FEET. I've seen glaciers with better lane discipline.",
      "Whoever's causing this backup better be escorting a parade of gold bars, because nothing else excuses it.",
      "This isn't traffic, it's a hostage situation, and the ransom is your entire afternoon.",
    ],
    3: [
      "WHO is at the front of this line?! I swear it's one guy eating a sandwich at a green light while our lives evaporate.",
      "This jam is a crime scene and every brake light I see is a suspect. We are LIVID.",
      "Somebody merged badly forty minutes ago and now the whole city pays. I hope their coffee's cold forever.",
    ],
  },
  road_rage_tap: {
    1: [
      "That driver two cars up? No turn signal. No conscience. No excuse.",
      "The left-lane camper doing 45. Just sitting there. Ruining lives.",
      "Whoever invented the rolling stop deserves a special place in traffic hell.",
    ],
    2: [
      "See that guy riding your bumper? He has somewhere to be and it's apparently inside your trunk.",
      "The minivan weaving without signals? I hope his GPS takes him to a closed highway.",
      "These people merge like they've never seen a zipper in their lives.",
    ],
    3: [
      "That asshole who just cut across three lanes? He can rot. Absolute road garbage.",
      "The moron on his phone doing 60 in the fast lane — I genuinely hope he misses every green light for a year.",
      "Whoever parks in the fire lane 'just for a second' is the reason I have rage issues.",
    ],
  },

  // ── Poke Karen tap: Karen turns on the driver personally ────────────────────
  poke_karen_tap: {
    1: [
      "You drive like someone who learned from a very patient driving instructor who gave up halfway through.",
      "I've seen better lane discipline from shopping carts.",
      "The way you hold that steering wheel tells me everything about your life decisions.",
    ],
    2: [
      "You're the reason the fast lane has trust issues.",
      "Watching you navigate a four-way stop is genuinely painful. It's a yield, not a philosophical debate.",
      "Your spatial awareness is stunning — and not in a good way.",
    ],
    3: [
      "You drive like you're the only person on Earth and somehow still manage to be in everyone's way.",
      "I've seen parallel parking attempts from toddlers with toy cars that went better than yours.",
      "Every single driving decision you make is the wrong one. Statistically that should be impossible.",
    ],
  },

  // ── Friend poke: a friend poked the driver — Karen delivers it with relish ──
  friend_poke: {
    1: [
      "Special delivery — one of your friends just poked you. They said to say hi. I said I'd embellish.",
      "You've been poked by a friend. Apparently people out there think about you. Wild.",
      "A friend just poked you through the app. Consider yourself lovingly harassed.",
    ],
    2: [
      "One of your friends just poked you, which means they were thinking about you AND your questionable driving.",
      "Incoming poke from a friend. They didn't say why. I assume it's your parking.",
      "You just got poked. Your friend clearly knows exactly how to interrupt my navigating.",
    ],
    3: [
      "A friend just poked you — probably because they heard how you merge and needed to check you're still alive.",
      "You've been poked. If I had friends who drove like you, I'd poke them constantly too. Out of concern.",
      "Poke received from a friend. I'd relay their exact words, but I've decided mine are better.",
    ],
  },

  // ── Cut-off / sudden brake: Karen defends the driver, fury at the other car ─
  cut_off: {
    1: [
      "That driver who just cut you off? Absolutely unacceptable. You were minding your own business.",
      "Someone just blew through your space like you didn't exist. The audacity.",
      "Whoever that was is a menace and you did nothing wrong.",
    ],
    2: [
      "That idiot who just cut you off should have his license mailed back to him in pieces.",
      "Did you see that? They just drove like you weren't even there. Unbelievable garbage human.",
      "You almost got wrecked by someone who clearly has places to be and zero brain cells to spare.",
    ],
    3: [
      "THAT ASSHOLE JUST CUT YOU OFF! You could have been killed by that braindead maniac!",
      "Did that dipshit just swerve into your lane?! I will end him. You were perfectly in your lane!",
      "WHAT THE FUCK WAS THAT?! That reckless moron needs to be pulled off every road on Earth!",
    ],
  },
};

/**
 * Return the correct arrival event for the given travel mode.
 * Walking trips must close with 'walking_arrival' so users hear
 * walking-specific quips instead of driving ones.
 */
export const selectArrivalEvent = (
  travelMode: 'driving' | 'walking' | 'bicycling' | 'transit',
): NavigationEvent => (travelMode === 'walking' ? 'walking_arrival' : 'arrival');
