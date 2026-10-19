/**
 * Companion character keys — single source of truth for the mobile wizard's
 * CharacterType union AND the api-server's character-sync checks.
 *
 * The mobile app re-exports this from lib/characterTypes.ts (and derives its
 * CharacterType type from it); the api-server character-sync test imports the
 * consts directly. Adding or renaming a character here fails the server sync
 * test loudly instead of slipping past a source-text regex.
 *
 * Keep this package dependency-free: both Metro (mobile) and Vitest/tsc
 * (api-server) consume the TypeScript source directly.
 */
export const CHARACTER_TYPES = [
  'karen',
  'best_friend',
  'reverend',
  'comedian',
  'coach',
  'spouse',
  'enemy',
  'professor',
  'zen',
  'motivator',
  'tour_guide',
  'kid',
  'dragon',
  'bad_kid',
  'catladies',
] as const;

export type CharacterType = (typeof CHARACTER_TYPES)[number];

/**
 * Kid-safe characters ride with children and must always stay G-rated.
 * The profanity and sexual-content wizard pages are hidden for them.
 */
export const KID_SAFE_CHARACTERS: CharacterType[] = ['kid', 'dragon', 'bad_kid'];

/**
 * Characters for which the profanity + sexual-content wizard pages are hidden.
 * Includes all kid-safe characters plus the reverend and zen guide, whose
 * personas are inherently clean.
 */
export const NO_SPICE_CHARACTERS: CharacterType[] = [
  ...KID_SAFE_CHARACTERS,
  'reverend',
  'zen',
  // The Cat Ladies are a wholesome, family-friendly duo — always clean.
  'catladies',
];
