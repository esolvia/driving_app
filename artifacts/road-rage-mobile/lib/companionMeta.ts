/**
 * Companion display metadata — human-readable labels, taglines, and default
 * names for every character type. Mirrors the copy shown in the signup wizard
 * (see app/(wizard)/step1.tsx and step7.tsx) so the "See My Buddy" card on the
 * map can render the same friendly details anywhere in the app.
 */
import type { CharacterType, Sex } from '../contexts/WizardContext';

/** Friendly display name for each character type (matches wizard step7). */
export const CHARACTER_LABELS: Record<CharacterType, string> = {
  karen: 'Karen',
  best_friend: 'Best Friend',
  reverend: 'The Reverend',
  comedian: 'The Comedian',
  coach: 'The Coach',
  spouse: 'Spouse / Partner',
  enemy: 'The Enemy',
  professor: 'The Professor',
  zen: 'The Zen Guide',
  motivator: 'The Motivator',
  tour_guide: 'The Tour Guide',
  kid: 'The Kid',
  dragon: 'Blaze the Dragon',
  bad_kid: 'The Prankster',
  catladies: 'Two Crazy Cat Ladies',
};

/** In-character tagline for each character type (matches wizard step1). */
export const CHARACTER_TAGLINES: Record<CharacterType, string> = {
  karen: '"I will absolutely be speaking to a manager about this traffic"',
  best_friend: '"Girl / Man, I\'ve been waiting all day for this drive"',
  reverend: '"The Lord did not intend for this merge lane"',
  comedian: '"I\'ve got a bit about this exact exit ramp"',
  coach: '"This traffic is a gift. Here\'s why."',
  spouse: '"I\'m not saying anything. I\'m just noting the speed limit."',
  enemy: '"You made that turn the wrong way. Again."',
  professor: '"Fascinating. Did you know this interchange was built in 1967?"',
  zen: '"Breathe in... the traffic is not in your way. It is the way."',
  motivator: '"You were BORN for this meeting. Now DRIVE like it!"',
  tour_guide: '"Ohh, you\'re gonna love this — that bridge? 1892. Survived three floods."',
  kid: '"Ooooh look a doggie! Wanna play I-Spy? I spy something GREEN!"',
  dragon: '"RAAAWR! Wanna hear an epic dragon tale? Also — got any snacks?"',
  bad_kid: '"Heheh, betcha can\'t spot 5 red cars before the next light — GO!"',
  catladies: '"Turn left ahead — ooh, and did you know cats have 32 muscles in each ear?"',
};

/** Emoji shown as the fallback avatar when no portrait is available. */
export const CHARACTER_EMOJIS: Record<CharacterType, string> = {
  karen: '😤',
  best_friend: '😊',
  reverend: '✝️',
  comedian: '🎤',
  coach: '🏋️',
  spouse: '💍',
  enemy: '😈',
  professor: '🎓',
  zen: '🧘',
  motivator: '🔥',
  tour_guide: '🗺️',
  kid: '🧒',
  dragon: '🐉',
  bad_kid: '😜',
  catladies: '🐱',
};

/** Default names by sex for each character type (matches wizard step7). */
export const NAME_DEFAULTS: Record<CharacterType, { female: string; male: string }> = {
  karen: { female: 'Karen', male: 'Kevin' },
  best_friend: { female: 'Jamie', male: 'Jake' },
  reverend: { female: 'Sister Mary', male: 'Reverend Ray' },
  comedian: { female: 'Nikki', male: 'Dave' },
  coach: { female: 'Coach Taylor', male: 'Coach Mike' },
  spouse: { female: 'Diane', male: 'Dan' },
  enemy: { female: 'Debra', male: 'Doug' },
  professor: { female: 'Dr. Evans', male: 'Dr. Evans' },
  zen: { female: 'Willow', male: 'Bodhi' },
  motivator: { female: 'Alexis', male: 'Tony' },
  tour_guide: { female: 'Rosie', male: 'Gus' },
  kid: { female: 'Sunny', male: 'Sunny' },
  dragon: { female: 'Blaze', male: 'Blaze' },
  bad_kid: { female: 'Max', male: 'Max' },
  // Short display name by request — "Two Crazy Cat Ladies" / "Jae & Adrienne"
  // don't fit the portrait circle; "Cat Ladies" is also the wake word.
  catladies: { female: 'Cat Ladies', male: 'Cat Ladies' },
};

/** Default names that older builds/profiles may have saved but that are no
 *  longer the current default for their character. */
const LEGACY_DEFAULT_NAMES = new Set(['jae & adrienne']);

/**
 * Drop a stored companion name that is really another character's DEFAULT
 * name left behind by a character switch (#stale-companion-name): the wizard
 * used to keep the old name when editing, so a driver who moved from Karen to
 * the Cat Ladies still saw "Karen" everywhere. A name matching the CURRENT
 * character's default (or any unrecognized custom name) is kept; a name
 * matching a DIFFERENT character's default (or a retired legacy default) is
 * treated as stale and dropped so the character's own default applies.
 * Tradeoff: a deliberate custom name that exactly equals another character's
 * default (naming your Best Friend "Karen") is also dropped — rare, and far
 * less harmful than every switched driver keeping the old name.
 */
export function sanitizeCompanionName(
  characterType: CharacterType,
  name: string | null | undefined,
): string | null {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (LEGACY_DEFAULT_NAMES.has(lower)) return null;
  const own = NAME_DEFAULTS[characterType];
  if (lower === own.female.toLowerCase() || lower === own.male.toLowerCase()) return trimmed;
  for (const [ct, d] of Object.entries(NAME_DEFAULTS)) {
    if (ct === characterType) continue;
    if (lower === d.female.toLowerCase() || lower === d.male.toLowerCase()) return null;
  }
  return trimmed;
}

/** True when the given string is a known character type. */
export function isCharacterType(value: string | null | undefined): value is CharacterType {
  return value != null && value in CHARACTER_LABELS;
}

/**
 * Resolve the buddy's display name: prefer the user's custom name, otherwise
 * fall back to the sex-appropriate default for the character type.
 */
export function resolveCompanionName(
  characterType: CharacterType,
  sex: Sex,
  customName: string | null | undefined,
): string {
  const trimmed = (customName ?? '').trim();
  if (trimmed) return trimmed;
  const defaults = NAME_DEFAULTS[characterType];
  return sex === 'male' ? defaults.male : defaults.female;
}
