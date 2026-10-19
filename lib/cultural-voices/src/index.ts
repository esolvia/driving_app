/**
 * Cultural voice keys — single source of truth for the mobile wizard's
 * CulturalVoice union AND the api-server's voice-sync checks.
 *
 * The mobile app re-exports this from lib/culturalVoices.ts (and derives its
 * CulturalVoice type from it); the api-server voice-sync test imports the
 * const directly. Adding or renaming a voice here fails the server sync test
 * loudly instead of slipping past a source-text regex.
 *
 * Keep this package dependency-free: both Metro (mobile) and Vitest/tsc
 * (api-server) consume the TypeScript source directly.
 */
export const CULTURAL_VOICES = [
  'american',
  'african_american',
  'latino',
  'southern',
  'new_york',
  'british',
  'southern_baptist',
] as const;

export type CulturalVoice = (typeof CULTURAL_VOICES)[number];
