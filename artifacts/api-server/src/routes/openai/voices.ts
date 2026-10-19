/**
 * Voice casting for Road Rage — Murf Falcon 2 voices only.
 *
 * Casting rule (per product spec):
 *   Every character gets its own quartet of Murf voices —
 *   white male, white female, Black male, Black female — so characters
 *   sound distinct from one another.
 *
 *   The quartet slot is picked from the profile:
 *     • cultural voice `african_american` → the Black pair
 *     • every other cultural voice        → the white pair
 *     • sex male → male voice, female → female voice, nonbinary → female voice
 *
 * Character personality is differentiated primarily through prompts and
 * cultural voice modifiers; audio voices give each character its own timbre.
 *
 * All voice IDs are Murf Falcon 2 en-US voices (raw PCM16 @ 24 kHz stream).
 * Murf's Black-coded en-US roster is small (Imani, Amara, Ezekiel, Zion,
 * Miles), so the Black pair repeats across some characters — the white pairs
 * carry most of the character-to-character contrast.
 */

export type VoiceQuartet = {
  whiteMale: string;
  whiteFemale: string;
  blackMale: string;
  blackFemale: string;
};

/** Per-character Murf Falcon 2 voice quartets. */
export const CHARACTER_VOICE_QUARTETS: Record<string, VoiceQuartet> = {
  // Sharp, entitled, theatrical — the classic.
  karen:       { whiteMale: "Maverick",  whiteFemale: "Natalie",  blackMale: "Zion",    blackFemale: "Imani" },
  // Warm, casual, ride-or-die energy.
  best_friend: { whiteMale: "Tyler",     whiteFemale: "Josie",    blackMale: "Miles",   blackFemale: "Amara" },
  // Measured gravitas, pulpit cadence.
  reverend:    { whiteMale: "Gordon",    whiteFemale: "Judith",   blackMale: "Ezekiel", blackFemale: "Imani" },
  // Quick, playful timing.
  comedian:    { whiteMale: "Caleb",     whiteFemale: "Daisy",    blackMale: "Zion",    blackFemale: "Amara" },
  // Driven, commanding energy.
  coach:       { whiteMale: "Grant",     whiteFemale: "Madison",  blackMale: "Miles",   blackFemale: "Imani" },
  // Familiar warmth with an edge.
  spouse:      { whiteMale: "Luke",      whiteFemale: "Olivia",   blackMale: "Ezekiel", blackFemale: "Amara" },
  // Cold, cutting precision.
  enemy:       { whiteMale: "Edmund",    whiteFemale: "Angela",   blackMale: "Zion",    blackFemale: "Imani" },
  // Articulate academic poise.
  professor:   { whiteMale: "Sebastian", whiteFemale: "Lillian",  blackMale: "Ezekiel", blackFemale: "Amara" },
  // Calm, soothing, meditative.
  zen:         { whiteMale: "Will",      whiteFemale: "Phoebe",   blackMale: "Miles",   blackFemale: "Imani" },
  // Arena-filling drive.
  motivator:   { whiteMale: "Matthew",   whiteFemale: "Samantha", blackMale: "Zion",    blackFemale: "Amara" },
  // Engaged, storytelling narrator.
  tour_guide:  { whiteMale: "Miles",     whiteFemale: "Julia",    blackMale: "Ezekiel", blackFemale: "Imani" },
  // Youthful, bright energy (Road Buddy).
  kid:         { whiteMale: "Caleb",     whiteFemale: "Ariana",   blackMale: "Zion",    blackFemale: "Amara" },
  // Big, deep, dramatic presence (Blaze).
  dragon:      { whiteMale: "Edmund",    whiteFemale: "Vivian",   blackMale: "Miles",   blackFemale: "Imani" },
  // Mischievous, lively (The Prankster).
  bad_kid:     { whiteMale: "Maverick",  whiteFemale: "Daisy",    blackMale: "Zion",    blackFemale: "Amara" },
  // Warm duo hosts (Two Crazy Cat Ladies) — single-voice paths use Jae's voice;
  // duo dialogue is voiced per-speaker via CATLADIES_DUO_VOICES below.
  catladies:   { whiteMale: "Will",      whiteFemale: "Lillian",  blackMale: "Miles",   blackFemale: "Imani" },
  // Plain, competent navigator — the neutral default persona.
  buddy:       { whiteMale: "Will",      whiteFemale: "Judith",   blackMale: "Miles",   blackFemale: "Amara" },
};

/**
 * The Two Crazy Cat Ladies duo — each speaker gets her own Murf voice.
 * THE voice-swap point: when Jae & Adrienne record their real cloned voices,
 * replace these two IDs and the whole app switches over.
 */
export const CATLADIES_DUO_VOICES = {
  /** JAE — measured, knowledgeable register. */
  jae: "Lillian",
  /** ADRIENNE — bright, bubbly register. */
  adrienne: "Josie",
} as const;

// ─── Native (non-English) voice pairs ────────────────────────────────────────

export type NativeVoicePair = { male: string; female: string };

/**
 * Murf Falcon 2 native voice pairs by app speak language (2-letter code).
 * Verified against Murf's live voice catalog (GET /v1/speech/voices) — every
 * id below is a real Falcon-capable voice in its locale. Languages absent
 * here (e.g. "ar") have no Murf native coverage and keep the best-effort
 * en-US behavior in tts.ts.
 *
 * Character quartets are en-US only, so for non-English speech every
 * character shares the language's pair; only the male/female register from
 * the profile carries through.
 */
export const NATIVE_VOICE_PAIRS_BY_LANGUAGE: Record<string, NativeVoicePair> = {
  es: { male: "es-MX-carlos",   female: "es-MX-valeria" },
  fr: { male: "fr-FR-maxime",   female: "fr-FR-justine" },
  de: { male: "de-DE-matthias", female: "de-DE-josephine" },
  it: { male: "it-IT-lorenzo",  female: "it-IT-giulia" },
  pt: { male: "pt-BR-heitor",   female: "pt-BR-isadora" },
  zh: { male: "zh-CN-tao",      female: "zh-CN-jiao" },
  ja: { male: "ja-JP-kenji",    female: "ja-JP-kimi" },
  ko: { male: "ko-KR-hwan",     female: "ko-KR-jangmi" },
  hi: { male: "hi-IN-kabir",    female: "hi-IN-shweta" },
  nl: { male: "nl-NL-dirk",     female: "nl-NL-famke" },
};

// ─── Accent voice pairs (accented English) ───────────────────────────────────

/**
 * Real accent voices for cultural voices that Murf Falcon 2 actually covers.
 * Verified live against the streaming API: en-UK and en-SCOTT voices stream
 * fine under falcon-2; en-AU, en-IN, and Spanish multi-native voices are
 * REJECTED by the model ("Invalid voice_id ... not supported for FALCON") —
 * do not add them without re-verifying. Cultural voices absent here (latino,
 * southern, new_york, southern_baptist) keep their en-US quartet voice and
 * express the culture through prompt text only.
 *
 * Like non-English speech, an accent pair is shared across all characters —
 * the accent replaces the per-character timbre.
 */
export const ACCENT_VOICE_PAIRS_BY_CULTURE: Record<string, NativeVoicePair> = {
  british: { male: "en-UK-theo", female: "en-UK-ruby" },
};

/** Every male en-US voice id across the character quartets. */
const MALE_EN_VOICE_IDS: ReadonlySet<string> = new Set([
  ...Object.values(CHARACTER_VOICE_QUARTETS).flatMap((q) => [
    q.whiteMale,
    q.blackMale,
  ]),
  // Accent males too — resolveNativeVoiceId must map a British male voice to
  // the male native voice when the driver also picked a non-English language.
  ...Object.values(ACCENT_VOICE_PAIRS_BY_CULTURE).map((p) => p.male),
]);

/**
 * Swap an already-resolved en-US voice id for the same-register native voice
 * of `language`. Returns undefined when the language has no native pair
 * (caller keeps the original voice). The register (male/female) is inferred
 * from which quartet slot the en-US voice occupies; legacy labels and unknown
 * ids are all female-register, matching resolveVoiceId's roster.
 */
export function resolveNativeVoiceId(
  language: string,
  enVoiceId: string,
): string | undefined {
  const pair = NATIVE_VOICE_PAIRS_BY_LANGUAGE[language];
  if (!pair) return undefined;
  return MALE_EN_VOICE_IDS.has(enVoiceId) ? pair.male : pair.female;
}

/**
 * Buddy (neutral) quartet is the fallback for unknown character types —
 * an unrecognized character must never silently sound like Karen.
 */
const DEFAULT_QUARTET: VoiceQuartet = CHARACTER_VOICE_QUARTETS.buddy!;
/**
 * Single default voice for unauthenticated / pre-profile calls.
 *
 * The old RageVoice picker labels (coral/shimmer/sage/alloy) are retired —
 * signed-in users always get profile-resolved quartet voices, so the only
 * remaining unauthenticated story is one fixed default register.
 * "Judith" keeps the previous default (the old `coral` mapping).
 */
export const DEFAULT_VOICE = "Judith"; // authoritative, mature female

/**
 * Resolve the voice for an unauthenticated / pre-profile call.
 *
 * The client-supplied label is intentionally ignored: the legacy RageVoice
 * labels no longer select different voices. The parameter is kept so callers
 * (and their request schemas) stay wire-compatible with old clients that
 * still send a `voice` field.
 */
export function resolveVoiceId(_voice?: string | undefined): string {
  return DEFAULT_VOICE;
}

/**
 * Resolve the Murf voice for a character, given the profile's sex and
 * cultural voice. Nonbinary uses the female voice; cultural voice
 * `african_american` selects the Black pair, everything else the white pair.
 */
export function resolveCharacterVoiceId(
  characterType: string,
  sex: string,
  culturalVoice?: string,
): string {
  const quartet = CHARACTER_VOICE_QUARTETS[characterType] ?? DEFAULT_QUARTET;
  const male = sex === "male";
  // Cultural voices with real Murf accent coverage get an accented English
  // voice — the accent IS the casting, replacing the per-character timbre.
  const accentPair = culturalVoice
    ? ACCENT_VOICE_PAIRS_BY_CULTURE[culturalVoice]
    : undefined;
  if (accentPair) return male ? accentPair.male : accentPair.female;
  const black = culturalVoice === "african_american";
  if (black) return male ? quartet.blackMale : quartet.blackFemale;
  return male ? quartet.whiteMale : quartet.whiteFemale;
}

/**
 * Murf locale for an accented-English voice id (e.g. "en-UK-theo" → "en-UK").
 * Returns undefined for plain en-US quartet voices (unprefixed names) — the
 * caller keeps its default locale.
 */
export function accentLocaleForVoiceId(voiceId: string): string | undefined {
  const m = /^(en-[A-Z]+)-/.exec(voiceId);
  return m && m[1] !== "en-US" ? m[1] : undefined;
}
