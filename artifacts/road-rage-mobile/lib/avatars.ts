/**
 * Avatar character catalog — LiveAvatar public avatars the user can pick
 * as the angry face that yells at them. 'random' picks a different one
 * each session.
 */

export interface AvatarCharacter {
  /** LiveAvatar public avatar id */
  id: string;
  /** Short label shown on the chip */
  label: string;
  /** Thumbnail preview image */
  thumb: string;
}

/**
 * Curated to the female "... in Black Suit (Portrait)" LiveAvatar public
 * avatars: portrait crops shot on a pure black background, so the green-screen
 * keying blends cleanly into the app's dark UI (no bright-clothing halos, no
 * landscape crops). Labels follow the app's insulting voice-name style.
 */
export const AVATAR_CHARACTERS: AvatarCharacter[] = [
  {
    // Anastasia in Black Suit (Portrait) — the default face
    id: '649e4023-7e82-4a01-af90-4476d75df75d',
    label: 'NASTY ANASTASIA',
    thumb:
      'https://files2.heygen.ai/avatar/v3/fe78bf59639d4eb2ade0cde74cee984b_55790/preview_talk_1.webp',
  },
  {
    // Katya in Black Suit (Portrait)
    id: '260d706a-bf31-48fd-96d0-511553a9060e',
    label: 'CUTTHROAT KATYA',
    thumb:
      'https://files2.heygen.ai/avatar/v3/d52ffa1b447d4f2f8eb16917e7ec222a_55870/preview_talk_1.webp',
  },
  {
    // Amina in Black Suit (Portrait)
    id: '06bcaebf-feeb-4e7a-8ab8-16b9f9537a19',
    label: 'ANGRY AMINA',
    thumb:
      'https://files2.heygen.ai/avatar/v3/6705b79f647a4699b91f722b26424fc9_55770/preview_talk_1.webp',
  },
  {
    // Rika in Black Suit (Portrait)
    id: 'de16689a-234a-4334-b504-3b379d30daa1',
    label: 'RABID RIKA',
    thumb:
      'https://files2.heygen.ai/avatar/v3/02f0809d0617439786400f7b843d0b9e_55930/preview_target.webp',
  },
  {
    // Alessandra in Black Suit (Portrait)
    id: 'de82b2cc-7314-40a1-b41f-cc456c66601c',
    label: 'SPITEFUL ALESSANDRA',
    thumb:
      'https://files2.heygen.ai/avatar/v3/0d03b7be19ad472fac4144cd0d2e808d_55810/preview_target.webp',
  },
  {
    // Marianne in Black Suit (Portrait)
    id: 'f0953388-a391-4518-945b-f2db3b602e77',
    label: 'MOUTHY MARIANNE',
    thumb:
      'https://files2.heygen.ai/avatar/v3/2c3af0a2db924781a1dad7500778e218_55890/preview_talk_1.webp',
  },
];

/** Default character: Anastasia — matches the server's fallback AVATAR_ID. */
export const DEFAULT_AVATAR_ID = AVATAR_CHARACTERS[0]!.id;

/** Sentinel stored in settings meaning "surprise me each session". */
export const RANDOM_AVATAR = 'random';

/**
 * Resolve a stored character selection into a concrete avatar id.
 * For 'random' (or an unknown id), picks a random catalog character.
 */
export function resolveAvatarId(selection: string): string {
  const known = AVATAR_CHARACTERS.find((a) => a.id === selection);
  if (known) return known.id;
  const pick =
    AVATAR_CHARACTERS[Math.floor(Math.random() * AVATAR_CHARACTERS.length)]!;
  return pick.id;
}

/**
 * Resolve the avatar id to open a session with (map.tsx handleAvatarOpen).
 *
 * An explicit charId (from the picker/paywall) is a concrete id and is
 * resolved defensively (unknown → random fallback). With no charId, the
 * session-scoped resolvedAvatarId from RageContext is used as-is — NEVER
 * re-resolve the stored selection here: when it is 'random', re-resolving
 * would roll a NEW random character, showing a different face than the
 * rest of the session.
 */
export function resolveOpenAvatarId(
  charId: string | undefined,
  sessionResolvedId: string,
): string {
  return charId ? resolveAvatarId(charId) : sessionResolvedId;
}
