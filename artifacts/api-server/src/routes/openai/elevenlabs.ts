/**
 * ElevenLabs TTS helper for Road Rage.
 *
 * Streams pcm_24000 audio from ElevenLabs, calling onChunk with each raw
 * Buffer so the caller can base64-encode and forward over SSE.
 *
 * Voice settings are tuned for maximum expressiveness / anger:
 *   stability low    → unpredictable, dramatic delivery
 *   style high       → exaggerated character
 *   speaker_boost on → more presence / intensity
 */

const BASE_URL = "https://api.elevenlabs.io/v1";

/**
 * Maps our internal voice labels to ElevenLabs premade voice IDs.
 * These are stable, always-available voices on every ElevenLabs plan.
 *
 * ── Original Karen voices ─────────────────────────────────────────────────────
 *  coral   → Rachel  — authoritative, mature American female (BITCH BETTY)
 *  shimmer → Domi    — strong, confident American female (ASSHOLE ASHLEY)
 *  sage    → Elli    — younger, energetic American female (SAVAGE SAGE)
 *  alloy   → Bella   — clear, expressive American female (KAREN)
 *
 * ── New companion voices ──────────────────────────────────────────────────────
 *  matilda    → Matilda   — warm, natural American female
 *  jessica    → Jessica   — expressive, vibrant American female
 *  dorothy    → Dorothy   — measured, authoritative British female
 *  alice      → Alice     — adaptable, warm British female
 *  charlotte  → Charlotte — poised, versatile British female
 *  grace      → Grace     — refined, articulate American female
 *  sarah      → Sarah     — warm, conversational American female
 *  antoni     → Antoni    — warm, friendly American male
 *  josh       → Josh      — casual, laid-back American male
 *  arnold     → Arnold    — powerful, energetic American male
 *  adam       → Adam      — deep, authoritative American male
 *  liam       → Liam      — calm, measured American male
 *  bill       → Bill      — gruff, direct American male
 *  daniel     → Daniel    — measured, articulate British male
 *  callum     → Callum    — distinctive, expressive Transatlantic male
 *  patrick    → Patrick   — strong, assertive American male
 */
const VOICE_ID_MAP: Record<string, string> = {
  // ── Existing Karen voices (keep labels stable for backward compat) ──────────
  coral:     "21m00Tcm4TlvDq8ikWAM", // Rachel  — authoritative American female
  shimmer:   "AZnzlk1XvdvUeBnXmlld", // Domi    — strong American female
  sage:      "MF3mGyEYCl7XYWbV9V6O", // Elli    — energetic American female
  alloy:     "EXAVITQu4vr4xnSDxMaL", // Bella   — expressive American female (Karen)

  // ── New female voices ───────────────────────────────────────────────────────
  matilda:   "XrExE9yKIg1WjnnlVkGX", // Matilda  — warm, natural American female
  jessica:   "cgSgspJ2msm6clMCkdW9", // Jessica  — expressive, vibrant American female
  dorothy:   "ThT5KcBeYPX3keUQqHPh", // Dorothy  — measured, authoritative British female
  alice:     "Xb7hH8MSUJpSbSDYk0k2", // Alice    — adaptable, warm British female
  charlotte: "XB0fDUnXU5powFXDhCwa", // Charlotte — poised, versatile British female
  grace:     "oWAxZDx7w5VEj9dCyTzz", // Grace    — refined, articulate American female
  sarah:     "EXAVITQu4vr4xnSDxMaL", // Sarah    — (maps to Bella; warm American female)

  // ── New male voices ─────────────────────────────────────────────────────────
  antoni:    "ErXwobaYiN019PkySvjV", // Antoni   — warm, friendly American male
  josh:      "TxGEqnHWrfWFTfGW9XjX", // Josh     — casual, laid-back American male
  arnold:    "VR6AewLTigWG4xSOukaG", // Arnold   — powerful, energetic American male
  adam:      "pNInz6obpgDQGcFmaJgB", // Adam     — deep, authoritative American male
  liam:      "TX3LPaxmHKxFdv7VOQHJ", // Liam     — calm, measured American male
  bill:      "pqHfZKP75CvOlQylNhV4", // Bill     — gruff, direct American male
  daniel:    "onwK4e9ZLuTAKqWW03F9", // Daniel   — measured, articulate British male
  callum:    "N2lVS1w4EtoT3dr4eOWO", // Callum   — distinctive Transatlantic male

  // ── Character / kid voices ──────────────────────────────────────────────────
  gigi:      "jBpfuIE2acCO8z3wKNLl", // Gigi     — childlike, animated (kid characters)
  mimi:      "zrHiDhphv9ZnVXBqCLjz", // Mimi     — childish, playful (kid characters)
  patrick:   "ODq5zmih8GrVes37Dy39", // Patrick  — strong, assertive American male
};

const DEFAULT_VOICE_ID = VOICE_ID_MAP.coral!;

/**
 * Maps character_type + sex → voice label.
 * The label must exist in VOICE_ID_MAP.
 *
 * Convention: `${characterType}:${sex}` → label
 * Nonbinary uses the same voice as female by default (can be overridden).
 */
export const CHARACTER_VOICE_MAP: Record<string, string> = {
  // ── Karen ────────────────────────────────────────────────────────────────────
  "karen:female":    "alloy",      // Bella   — Karen's classic voice
  "karen:male":      "arnold",     // Arnold  — big energy, no patience
  "karen:nonbinary": "callum",     // Callum  — distinct, expressive

  // ── Best Friend ──────────────────────────────────────────────────────────────
  "best_friend:female":    "matilda",   // Matilda — warm, natural, approachable
  "best_friend:male":      "antoni",    // Antoni  — friendly, easy warmth
  "best_friend:nonbinary": "jessica",   // Jessica — vibrant, expressive

  // ── Reverend ─────────────────────────────────────────────────────────────────
  "reverend:female":    "dorothy",    // Dorothy   — measured authority, gravitas
  "reverend:male":      "adam",       // Adam      — deep, resonant, commanding
  "reverend:nonbinary": "charlotte",  // Charlotte — poised, spiritual weight

  // ── Comedian ─────────────────────────────────────────────────────────────────
  "comedian:female":    "sage",       // Elli    — quick, energetic, sharp timing
  "comedian:male":      "josh",       // Josh    — casual delivery, great comedic rhythm
  "comedian:nonbinary": "callum",     // Callum  — distinctive enough to be a character

  // ── Coach ─────────────────────────────────────────────────────────────────────
  "coach:female":    "shimmer",     // Domi    — strong, confident, commands attention
  "coach:male":      "patrick",     // Patrick — assertive, driven energy
  "coach:nonbinary": "liam",        // Liam    — steady intensity, focused

  // ── Spouse / Partner ──────────────────────────────────────────────────────────
  "spouse:female":    "alice",       // Alice   — warm range, capable of passive-aggressive
  "spouse:male":      "liam",        // Liam    — measured tone, great for loaded silences
  "spouse:nonbinary": "grace",       // Grace   — warm but with quiet steel

  // ── Enemy ─────────────────────────────────────────────────────────────────────
  "enemy:female":    "coral",        // Rachel  — authoritative, sharp, intimidating
  "enemy:male":      "bill",         // Bill    — gruff, direct, doesn't suffer fools
  "enemy:nonbinary": "daniel",       // Daniel  — articulate contempt, dry precision

  // ── Professor ─────────────────────────────────────────────────────────────────
  "professor:female":    "charlotte", // Charlotte — poised, precise, British gravitas
  "professor:male":      "daniel",    // Daniel    — measured British academic energy
  "professor:nonbinary": "callum",    // Callum    — intellectual edge, transatlantic

  // ── Zen Guide ─────────────────────────────────────────────────────────────────
  "zen:female":    "grace",     // Grace  — refined, calm, soothing
  "zen:male":      "liam",      // Liam   — calm, measured, meditative
  "zen:nonbinary": "alice",     // Alice  — warm, gentle, adaptable

  // ── Motivator ─────────────────────────────────────────────────────────────────
  "motivator:female":    "shimmer",  // Domi    — strong, confident, commanding
  "motivator:male":      "arnold",   // Arnold  — powerful, energetic, arena-filling
  "motivator:nonbinary": "patrick",  // Patrick — strong, assertive drive

  // ── Tour Guide ────────────────────────────────────────────────────────────────
  "tour_guide:female":    "jessica",  // Jessica — expressive, vibrant storyteller
  "tour_guide:male":      "antoni",   // Antoni  — warm, friendly, engaging
  "tour_guide:nonbinary": "josh",     // Josh    — casual, laid-back narrator

  // ── Kid ("Road Buddy") ────────────────────────────────────────────────────────
  "kid:female":    "gigi",      // Gigi    — genuine childlike voice
  "kid:male":      "gigi",      // Gigi    — genuine childlike voice
  "kid:nonbinary": "mimi",      // Mimi    — childish, playful

  // ── Dragon ("Blaze") ──────────────────────────────────────────────────────────
  "dragon:female":    "matilda",  // Matilda — warm, playful, big-hearted
  "dragon:male":      "arnold",   // Arnold  — deep but warm, big dramatic energy
  "dragon:nonbinary": "bill",     // Bill    — deep, warm, gentle-giant presence

  // ── Bad Kid ("The Prankster") ─────────────────────────────────────────────────
  "bad_kid:female":    "mimi",    // Mimi    — childish, mischievous
  "bad_kid:male":      "gigi",    // Gigi    — childlike, playful energy
  "bad_kid:nonbinary": "mimi",    // Mimi    — childish, lively
};

/** Resolve our voice label to an ElevenLabs voice id. */
export function resolveVoiceId(voice: string | undefined): string {
  return VOICE_ID_MAP[voice ?? "coral"] ?? DEFAULT_VOICE_ID;
}

/**
 * Resolve the best ElevenLabs voice for a given character type and sex.
 * Returns the resolved ElevenLabs voice ID (not the label).
 *
 * Falls back to the neutral default voice (coral) if the combination is
 * unknown — never Karen's voice.
 */
export function resolveCharacterVoiceId(
  characterType: string,
  sex: string,
): string {
  const key = `${characterType}:${sex}`;
  const label = CHARACTER_VOICE_MAP[key] ?? CHARACTER_VOICE_MAP[`${characterType}:female`] ?? "coral";
  return VOICE_ID_MAP[label] ?? DEFAULT_VOICE_ID;
}

/**
 * Return the voice label (key in VOICE_ID_MAP) for a character+sex combo.
 * Useful when the caller needs to store the label rather than the raw ID.
 */
export function resolveCharacterVoiceLabel(
  characterType: string,
  sex: string,
): string {
  const key = `${characterType}:${sex}`;
  return CHARACTER_VOICE_MAP[key] ?? CHARACTER_VOICE_MAP[`${characterType}:female`] ?? "coral";
}

/**
 * Stream ElevenLabs TTS as raw PCM16 @ 24 kHz.
 * Calls onChunk with each Buffer chunk as it arrives from the API.
 * Throws on non-2xx responses or missing body.
 */
export async function streamTTS(
  text: string,
  voiceId: string,
  onChunk: (chunk: Buffer) => void,
  languageCode?: string,
): Promise<void> {
  const apiKey = process.env.ELEVENLABS_API_KEY;
  if (!apiKey) throw new Error("ELEVENLABS_API_KEY is not set");

  // output_format must be a URL query parameter — ElevenLabs ignores it in the body
  const url = `${BASE_URL}/text-to-speech/${voiceId}/stream?output_format=pcm_24000`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "xi-api-key": apiKey,
      "Content-Type": "application/json",
      Accept: "audio/pcm",
    },
    body: JSON.stringify({
      text,
      model_id: "eleven_flash_v2_5",   // fastest model — ~75ms latency, multilingual
      // Pass language_code when a non-English language is requested so ElevenLabs
      // optimises pronunciation and phoneme handling for that language.
      ...(languageCode && languageCode !== "en" ? { language_code: languageCode } : {}),
      voice_settings: {
        stability: 0.25,               // low = more dramatic, variable delivery
        similarity_boost: 0.75,
        style: 0.80,                   // high style exaggeration = sounds angrier
        use_speaker_boost: true,       // more presence / intensity
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`ElevenLabs TTS error ${res.status}: ${body}`);
  }

  if (!res.body) throw new Error("ElevenLabs returned empty body");

  // Guard: ElevenLabs must honour our ?output_format=pcm_24000 request.
  // If it returns audio/mpeg (e.g. format param ignored or API change),
  // wrapping MP3 bytes in a WAV header produces static — throw here so
  // streamTTSWithFallback can retry via OpenAI TTS instead.
  const contentType = res.headers.get("content-type") ?? "";
  if (contentType.includes("mpeg") || contentType.includes("mp3")) {
    throw new Error(
      `ElevenLabs returned Content-Type: ${contentType} — expected audio/pcm. ` +
      `The output_format=pcm_24000 query parameter may have been ignored.`,
    );
  }

  const reader = res.body.getReader();
  let firstChunk = true;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value?.length) continue;

    // Magic-byte guard on the first chunk: ID3 header (0x49 0x44 0x33)
    // means ElevenLabs silently sent MP3 despite pcm_24000 being requested.
    if (firstChunk) {
      firstChunk = false;
      if (value[0] === 0x49 && value[1] === 0x44 && value[2] === 0x33) {
        throw new Error(
          "ElevenLabs first chunk starts with ID3 magic bytes — " +
          "received MP3 instead of the requested PCM audio.",
        );
      }
    }

    onChunk(Buffer.from(value));
  }
}
