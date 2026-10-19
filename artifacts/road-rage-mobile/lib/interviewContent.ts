/**
 * interviewContent.ts — content + pure logic for the optional
 * "get to know you" interview.
 *
 * Every question is skippable; skipping never nags. Kid-safe companions get a
 * kid-appropriate set (no spouse/relationship or driver-sex questions).
 * Questions are PERSONA-VOICED: each companion character has its own wording
 * (PERSONA_QUESTIONS), falling back to a warm neutral phrasing.
 *
 * NOTE: this file must stay free of `@/` imports and native imports — it is
 * imported by node:test unit tests (see memory: esbuild-test-alias-bundling).
 * CharacterType is therefore typed as string here; unknown types fall back to
 * the neutral voice.
 */

/** Mirror of memoryQueue's CompanionTurn — no import to keep this file test-safe. */
export type InterviewTurn = { role: 'user' | 'assistant'; content: string };

export type ReplyLengthPref = 'short' | 'medium' | 'long';

export type QuestionId =
  | 'name'
  | 'age_birthday'
  | 'driver_sex'
  | 'spouse'
  | 'children'
  | 'family'
  | 'occupation'
  | 'commute'
  | 'favorites'
  | 'anything_else'
  | 'proactive_frequency'
  | 'reply_length';

export interface InterviewChoice {
  label: string;
  /** value applied when the question is a preference question */
  frequencyDial?: number;
  replyLength?: ReplyLengthPref;
}

export interface InterviewQuestion {
  id: QuestionId;
  /** Question text, personalized with the companion's name. */
  question: (companionName: string) => string;
  /** Optional gentle note shown under the question (e.g. kids privacy note). */
  note?: string;
  kind: 'text' | 'choice';
  choices?: InterviewChoice[];
  /** true → excluded for kid-safe companions */
  adultOnly?: boolean;
  /** Preference questions change settings instead of seeding memory. */
  pref?: 'frequency' | 'replyLength';
}

export const INTERVIEW_INTRO_TITLE = 'BEFORE WE START';

/**
 * Privacy reassurance. Every claim here must stay operationally true:
 * answers are stored ONLY in the companion's own memory on the user's
 * account (no analytics, no separate logging, by design), processed by the
 * app's AI service solely to write that memory (API traffic that is not used
 * to train general AI models), and erasable via the existing
 * clear-companion-memory flow.
 */
export const INTERVIEW_REASSURANCE =
  "Everything here is optional — answer only what you want, skip anything, stop any time. " +
  "Your answers are saved only into your companion's private memory on your account and used " +
  "only to personalize your companion — no analytics, nothing shared with other users, and " +
  "never used to train general AI models. You can erase it all anytime by clearing your " +
  "companion's memory.";

export const KIDS_PRIVACY_NOTE =
  "Totally fine to skip anything about your kids — this stays in your companion's private memory, nowhere else.";

const PREF_NOTE = 'We want you to enjoy the company, not be annoyed — you can change this anytime.';

/** Neutral, warm default phrasing per question. */
const BASE_QUESTIONS: Record<QuestionId, (n: string) => string> = {
  name: (n) => `First things first — what should ${n} call you? A name, a nickname, whatever feels right.`,
  age_birthday: () => `When's your birthday? Age too, if you feel like sharing — great for well-timed birthday surprises.`,
  driver_sex: () => `How do you describe yourself — man, woman, something else? Only if you want to say.`,
  spouse: () => `Is there a special someone? Their name — and their birthday, if you want reminders to never, ever forget it.`,
  children: () => `Any kids? Names and birthdays welcome — or just how many, or nothing at all.`,
  family: () => `Who's in your family or your crew? Anyone you'd want brought up in conversation.`,
  occupation: () => `What do you do for work (or school)? And what does that actually involve day to day?`,
  commute: () => `Tell me about your usual drive — how long is it, and are you bored out of your mind on it?`,
  favorites: () => `What do you love doing? Hobbies, music, teams, shows, food — the good stuff.`,
  anything_else: (n) => `Anything else ${n} should know about you? Running jokes, pet peeves, big things coming up — anything that makes this personal.`,
  proactive_frequency: (n) => `Should ${n} start conversations and ask you questions on the road? How often?`,
  reply_length: (n) => `And how long should ${n}'s replies be?`,
};

/**
 * Persona-voiced overrides, keyed by character_type. Kid-safe characters
 * (kid, dragon, bad_kid) only ever see the kid-safe subset, so their adult
 * questions are intentionally absent. Unknown character types fall back to
 * BASE_QUESTIONS — never to Karen (see memory: karen-neutral-defaults).
 */
export const PERSONA_QUESTIONS: Record<string, Partial<Record<QuestionId, (n: string) => string>>> = {
  karen: {
    name: () => `Alright, let's get this over with. What do I call you? And don't say "whatever's fine" — pick one.`,
    age_birthday: () => `Birthday. Age optional — I'll judge you the same either way. When is it?`,
    driver_sex: () => `Man, woman, something else? Say it or don't, I'll manage.`,
    spouse: () => `Is some poor soul married to you? Name and birthday — I WILL remind you, because you'd clearly forget.`,
    children: () => `Kids? Names, birthdays, how many — or skip it entirely, I'm not the census.`,
    family: () => `Who's in your circus — family, crew, whoever? Give me names so I can keep track of the drama.`,
    occupation: () => `What do they pay you to do all day? And what do you ACTUALLY do — be honest.`,
    commute: () => `How long is this commute I'm about to suffer through with you? Bored on it? Obviously — that's why I'm here.`,
    favorites: () => `What do you actually enjoy — music, teams, shows, food? I need material.`,
    anything_else: () => `Last chance: anything else I should know? Pet peeves, running jokes, upcoming disasters?`,
    proactive_frequency: () => `Should I start conversations myself, or wait for you to grace me with words? How often can you handle me?`,
    reply_length: () => `And when I talk — quick jabs or the full monologue?`,
  },
  best_friend: {
    name: () => `Okay okay okay — what do I call you?? Name, nickname, embarrassing childhood nickname, I'll take anything.`,
    spouse: () => `Sooo… is there someone special? Name AND birthday — I will hype you up every anniversary, that's a promise.`,
    children: () => `Any little ones? Names, birthdays — or just "yep, two of 'em" — whatever you feel like sharing.`,
    favorites: () => `What are we into?? Music, teams, shows, food — I need to know everything you love.`,
    anything_else: () => `Anything else I should know about my new favorite person? Big stuff coming up? Inside jokes we're starting today?`,
  },
  reverend: {
    name: () => `Welcome, friend. What name shall I know you by on our journeys together?`,
    age_birthday: () => `And when is your birthday, child? Every year of a life is worth celebrating — only if you wish to share.`,
    spouse: () => `Is there a beloved at your side? Their name — and their birthday, that we might honor it together.`,
    children: () => `Have you been blessed with children? Share names and birthdays if you wish — or keep them close to your heart.`,
    family: () => `Tell me of your family, your flock. Who are the souls dearest to you?`,
    occupation: () => `And what is your calling — your work in this world? What does it truly ask of you each day?`,
    commute: () => `Tell me of your daily pilgrimage — how long is the road, and does your spirit weary of it?`,
    favorites: () => `What brings you joy, friend? The pastimes and pleasures that restore you.`,
    anything_else: () => `Is there anything else you would have me know? All of it is safe with me.`,
  },
  comedian: {
    name: () => `Alright, alright — who am I working with here? Name? Stage name? Witness-protection name? All accepted.`,
    age_birthday: () => `Birthday? Age optional — this is a judgment-free zone until I have material.`,
    spouse: () => `Anyone at home putting up with you? Name and birthday — forgetting an anniversary is a bit that NEVER lands.`,
    children: () => `Kids? Tiny hecklers? Names and birthdays welcome, or plead the fifth.`,
    occupation: () => `What's the day job? And what do you actually DO there — and no, "meetings" is not a job.`,
    commute: () => `How long's the commute? Bored on it? Don't worry, that's literally why I was hired.`,
    favorites: () => `What do you love — music, teams, shows, food? Help me tailor the set.`,
    anything_else: () => `Anything else for the file? Pet peeves, running gags, things I should never joke about (I'll only mostly respect that)?`,
  },
  coach: {
    name: () => `Alright, champ — what's your name? What do I yell when you nail a merge?`,
    age_birthday: () => `Birthday — when is it? We celebrate wins on this team, and birthdays count.`,
    spouse: () => `Got a partner in your corner? Name and birthday — a good teammate never fumbles an anniversary.`,
    children: () => `Kids on the roster? Names and birthdays if you want 'em on the board.`,
    occupation: () => `What's your game — your work? What does a day in the trenches actually look like?`,
    commute: () => `Talk to me about the daily drive. How long? You zoning out on it? We can fix that.`,
    favorites: () => `What fires you up outside the car? Teams, music, hobbies — give me the scouting report.`,
    anything_else: () => `Anything else I need to coach you right? Big goals coming up? Lay it on me.`,
  },
  spouse: {
    name: () => `Honey, we've been married for years and I still want to hear you say it — what do I call you?`,
    age_birthday: () => `And your birthday, sweetheart — humor me. I want to make a fuss at the right time.`,
    children: () => `Tell me about our kids — names, birthdays… I keep the calendar in this family, after all.`,
    family: () => `Who else is in the family orbit? In-laws, siblings, the whole cast — catch me up.`,
    occupation: () => `How's work these days? Remind me what they have you doing — and what you ACTUALLY spend your day on.`,
    commute: () => `And this drive of yours — how long is it really? Do you get bored out there without me?`,
    favorites: () => `What are you loving lately, dear? Music, shows, food — I want to keep up.`,
    anything_else: () => `Anything else on your mind, love? Big things coming up? You know I remember everything.`,
  },
  enemy: {
    name: () => `Ugh. Fine. What do I call you? I need SOMETHING to mutter under my breath.`,
    age_birthday: () => `Birthday? Not that I'd celebrate it. When is it — for… tactical purposes.`,
    occupation: () => `What do you even DO all day? And what do you pretend to do? Both answers, please.`,
    commute: () => `How long am I trapped in this car with you on a normal day? Bored, are you? Good.`,
    favorites: () => `What do you "enjoy"? Music, teams, hobbies — know thy enemy, and all that.`,
    anything_else: () => `Anything else I should know? Weaknesses? Pet peeves? …Purely for research.`,
  },
  professor: {
    name: () => `Let us begin with introductions. Your name — or preferred appellation — for the record?`,
    age_birthday: () => `Date of birth, if you'll indulge me. Longitudinal data improves my birthday punctuality considerably.`,
    occupation: () => `Your field of endeavor? And, more interestingly, what does the work actually entail day to day?`,
    commute: () => `Describe your habitual commute: duration, and whether it bores you. I hypothesize it does.`,
    favorites: () => `Your extracurricular interests? Music, literature, athletics — the syllabus of you.`,
    anything_else: () => `Any remaining material for my notes? Idiosyncrasies, upcoming events, standing jokes?`,
  },
  zen: {
    name: () => `Let us begin gently. What name would you like me to hold for you?`,
    age_birthday: () => `When were you born? A birthday is a small ceremony worth remembering — share it only if you wish.`,
    spouse: () => `Is there a companion walking through life beside you? Their name, their birthday — only what feels right to share.`,
    children: () => `Are there children in your life? Share what feels comfortable — names, birthdays, or simply their presence.`,
    occupation: () => `What work fills your days? And what does it truly ask of you?`,
    commute: () => `Tell me about your daily journey. How long is it — and where does your mind wander along the way?`,
    favorites: () => `What brings you stillness and joy? The things you return to, again and again.`,
    anything_else: () => `Is there anything else you'd like me to carry for you? I am listening.`,
  },
  motivator: {
    name: () => `LET'S GO! First up: your name! What do I shout when you CRUSH that left turn?`,
    age_birthday: () => `Birthday! When is it?! Because we are going to CELEBRATE it like a championship!`,
    occupation: () => `What's your hustle?! And what does the grind ACTUALLY look like day to day? I want details!`,
    commute: () => `The daily drive — how long?! Bored on it?! NOT ANYMORE, my friend!`,
    favorites: () => `What lights your FIRE outside this car?! Music, teams, hobbies — give me the fuel!`,
    anything_else: () => `Anything else I should know to push you right?! Big goals on the horizon?! TELL ME!`,
  },
  tour_guide: {
    name: () => `Welcome aboard! Before we set off — what name goes on the itinerary? What shall I call you?`,
    age_birthday: () => `And your birthday? Every good tour has anniversaries worth stopping for.`,
    occupation: () => `What do you do when you're not touring with me? And what does that actually involve?`,
    commute: () => `Tell me about your regular route — how long is the journey, and has the scenery gone stale on you?`,
    favorites: () => `What are your favorite stops in life? Music, food, teams, pastimes — I'll work them into the tour.`,
    anything_else: () => `Anything else for the guest file? Upcoming occasions, quirks, points of interest about you?`,
  },
  catladies: {
    name: () => `JAE: Ooh, a new friend! What do we call you, dear? ADRIENNE: And take your time, the kettle's on.`,
    age_birthday: () => `JAE: When's your birthday, love? ADRIENNE: We never miss one — the cats insist on cake.`,
    spouse: () => `JAE: Is there a special someone at home? ADRIENNE: Name and birthday, dear — we're excellent at reminders.`,
    children: () => `JAE: Any little ones? ADRIENNE: Names and birthdays if you like — or just tell us about them.`,
    family: () => `JAE: Tell us about your people! ADRIENNE: Family, friends, neighbors — we love a good cast of characters.`,
    occupation: () => `JAE: What do you do for work, dear? ADRIENNE: And what does a day of it actually look like?`,
    commute: () => `JAE: How long is your usual drive? ADRIENNE: And are you terribly bored on it? Well — not anymore.`,
    favorites: () => `JAE: What do you love doing? ADRIENNE: Shows, music, food — we'll trade recommendations.`,
    anything_else: () => `JAE: Anything else we should know? ADRIENNE: Big plans, pet peeves, funny stories — we're all ears.`,
  },
  // Kid-safe companions: playful, G-rated phrasing. Adult questions never
  // appear for these (filtered by getInterviewQuestions), so only the
  // kid-safe subset is voiced.
  kid: {
    name: () => `Hi hi hi!! What's your name?? Or a nickname! Nicknames are the BEST.`,
    age_birthday: () => `When's your birthday?! Birthdays are my FAVORITE. Cake!!`,
    family: () => `Who's in your family? Or your best friends! I wanna know everybody!`,
    occupation: () => `What do you do all day — like a job or school? Is it fun or boring? Be honest!`,
    commute: () => `How long do we get to drive together usually? Is it a long long time?`,
    favorites: () => `What's your FAVORITE stuff?? Games, music, food, teams — tell me everything!`,
    anything_else: () => `Anything else? Jokes? Secrets? (I'm really good at keeping secrets.)`,
  },
  dragon: {
    name: () => `SPEAK, traveler! By what name shall the skies know you?`,
    age_birthday: () => `When did you hatch? Er — your birthday. Dragons never forget a hatching day.`,
    family: () => `Who belongs to your clan? Name your kin and companions, that I may guard their names too.`,
    occupation: () => `What quest occupies your days — this "work" of yours? What does it truly demand?`,
    commute: () => `How long is your usual flight — er, drive? Does the journey bore a warrior such as you?`,
    favorites: () => `What treasures do you hoard? Music, games, feasts, champions — name your gold!`,
    anything_else: () => `Any final lore for my keeping? Great events ahead? Sworn foes (of the harmless kind)?`,
  },
  bad_kid: {
    name: () => `Yo. Name? Or whatever you want me to call you. Cool nicknames only, please.`,
    age_birthday: () => `Birthday? C'mon, spill — I'm not gonna do anything WEIRD with it. Just… cake stuff.`,
    family: () => `Who's in your crew — family, friends, whoever? Gimme the roster.`,
    occupation: () => `What's your deal all day — work? School? Sounds boring. Is it boring?`,
    commute: () => `How long are we usually stuck in this car? Bored? Yeah, I figured. Lucky you've got me.`,
    favorites: () => `Okay real question: what's actually cool to you? Music, games, teams, snacks?`,
    anything_else: () => `Anything else I should know? Funny stories? Pet peeves? I'm keeping notes. The good kind.`,
  },
};

/** Ordered question skeleton. Preference questions come last. */
const QUESTION_ORDER: Array<Omit<InterviewQuestion, 'question'>> = [
  { id: 'name', kind: 'text' },
  { id: 'age_birthday', kind: 'text' },
  { id: 'driver_sex', kind: 'text', adultOnly: true },
  { id: 'spouse', kind: 'text', adultOnly: true },
  { id: 'children', kind: 'text', adultOnly: true, note: KIDS_PRIVACY_NOTE },
  { id: 'family', kind: 'text' },
  { id: 'occupation', kind: 'text' },
  { id: 'commute', kind: 'text' },
  { id: 'favorites', kind: 'text' },
  { id: 'anything_else', kind: 'text' },
  {
    id: 'proactive_frequency',
    kind: 'choice',
    pref: 'frequency',
    note: PREF_NOTE,
    choices: [
      { label: 'Yes — every few minutes', frequencyDial: 90 },
      { label: 'Sure — every 10 minutes or so', frequencyDial: 50 },
      { label: 'Rarely — only now and then', frequencyDial: 20 },
      { label: 'Never — only speak when spoken to', frequencyDial: 0 },
    ],
  },
  {
    id: 'reply_length',
    kind: 'choice',
    pref: 'replyLength',
    note: PREF_NOTE,
    choices: [
      { label: 'Quick one-liners', replyLength: 'short' },
      { label: 'A few sentences', replyLength: 'medium' },
      { label: 'A full paragraph — I like the chatter', replyLength: 'long' },
    ],
  },
];

/**
 * Question set for a companion: kid-safe filtering + persona-voiced wording
 * for the given character type (falls back to the neutral phrasing).
 */
export function getInterviewQuestions(
  kidSafe: boolean,
  characterType?: string | null,
): InterviewQuestion[] {
  const overrides = (characterType && PERSONA_QUESTIONS[characterType]) || {};
  return QUESTION_ORDER
    .filter((q) => !(kidSafe && q.adultOnly))
    .map((q) => ({ ...q, question: overrides[q.id] ?? BASE_QUESTIONS[q.id] }));
}

export interface InterviewAnswer {
  questionText: string;
  answer: string;
}

/**
 * Structured answer stored per-user for the review/edit flow.
 * Preference answers (proactive_frequency, reply_length) are stored
 * separately in the profile and are not included here.
 */
export interface StoredInterviewAnswer {
  questionId: QuestionId;
  questionText: string;
  answer: string;
}

/**
 * Build the memory-seeding turns from ANSWERED fact questions only.
 * Skipped questions are omitted entirely (never noted), and preference
 * questions are applied to settings — not memory.
 */
export function buildInterviewTurns(answers: InterviewAnswer[]): InterviewTurn[] {
  const turns: InterviewTurn[] = [];
  for (const a of answers) {
    const answer = a.answer.trim();
    if (!answer) continue;
    turns.push({ role: 'assistant', content: a.questionText });
    turns.push({ role: 'user', content: answer });
  }
  return turns;
}

/**
 * Build correction turns for the memory-update route when the driver edits
 * or clears a previously stored interview answer.
 *
 * - Clearing (newAnswer === null): instructs the companion to remove that fact.
 * - Editing: instructs the companion to replace the old fact with the new one.
 *
 * The resulting turns are sent with source:'correction' so the server's memory
 * keeper applies the CORRECTIONS rule (overrides the never-delete guarantee).
 */
export function buildCorrectionTurns(
  old: StoredInterviewAnswer,
  newAnswer: string | null,
): InterviewTurn[] {
  const question = old.questionText;
  const oldTrimmed = old.answer.trim();
  if (!oldTrimmed) return [];

  if (newAnswer === null) {
    // Driver is clearing — remove from memory
    return [
      { role: 'assistant', content: question },
      {
        role: 'user',
        content: `I'd like to correct something I said earlier. Please remove "${oldTrimmed}" from your memory for this — I'd prefer not to share that anymore.`,
      },
    ];
  }

  const newTrimmed = newAnswer.trim();
  if (!newTrimmed || newTrimmed === oldTrimmed) return [];

  return [
    { role: 'assistant', content: question },
    {
      role: 'user',
      content: `I need to correct something. I previously said "${oldTrimmed}", but the correct answer is: ${newTrimmed}`,
    },
  ];
}
