/**
 * fallbackVoice.ts
 *
 * Device-TTS (expo-speech) voice parameters for the offline fallback path.
 *
 * When Murf TTS streaming is unavailable, map.tsx falls back to
 * Speech.speak(). Historically that fallback used a hardcoded pitch of 1.1 —
 * Karen's female-ish register — for every companion, so a male companion
 * (e.g. reverend:male) would briefly speak in a female voice whenever the
 * fallback fired before the server profile resolved after a restart.
 *
 * The companion's sex is now cached in AsyncStorage alongside the character
 * type (COMPANION_SEX_KEY in map.tsx), and every Speech.speak fallback call
 * site derives its pitch/rate from that cached sex via this helper, so the
 * pre-profile fallback voice matches the companion.
 *
 * NOTE: this file must stay free of `@/` imports — it is imported by node
 * tests, and any `@/` alias in its import chain flips esbuild into bundle
 * mode and crashes on react-native Flow syntax.
 */

export interface FallbackSpeechParams {
  rate: number;
  pitch: number;
}

/** Karen's classic register — also the female default. */
const FEMALE_PARAMS: FallbackSpeechParams = { rate: 0.88, pitch: 1.1 };
/** Lower register for male companions. */
const MALE_PARAMS: FallbackSpeechParams = { rate: 0.88, pitch: 0.85 };
/** Neutral register for nonbinary companions and unknown sex pre-cache. */
const NEUTRAL_PARAMS: FallbackSpeechParams = { rate: 0.88, pitch: 1.0 };

/**
 * Resolve device-TTS rate/pitch for the companion's sex.
 * `sex` is the cached/profile value: 'male' | 'female' | 'nonbinary' | null.
 *
 * IMPORTANT: unknown/unresolved values return the NEUTRAL register, never the
 * female one — if a quip fires before the cache/profile hydrates, a prior
 * male companion must not briefly get Karen's female register.
 */
export function fallbackSpeechParams(sex: string | null | undefined): FallbackSpeechParams {
  if (sex === 'male') return MALE_PARAMS;
  if (sex === 'female') return FEMALE_PARAMS;
  return NEUTRAL_PARAMS;
}
