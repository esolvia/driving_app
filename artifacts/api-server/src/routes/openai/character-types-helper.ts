/**
 * Test helper: derives the companion character list from its single source
 * of truth — the runtime CHARACTER_TYPES const in @workspace/character-types,
 * which the mobile CharacterType union is itself derived from.
 *
 * This replaces the old regex-over-source-text parsing of WizardContext.tsx:
 * importing the consts directly means a renamed or reformatted character
 * can't slip past quietly — the import either resolves to the real list or
 * fails loudly.
 *
 * Server validation and kid-safe lists are derived from these same exports.
 * The character-sync test uses this helper to ensure every shared character
 * still has its hand-maintained persona builder in persona.ts.
 *
 * Same pattern as cultural-voices-helper.ts.
 */
import {
  CHARACTER_TYPES,
  KID_SAFE_CHARACTERS,
  NO_SPICE_CHARACTERS,
} from '@workspace/character-types';

/** The mobile character keys, straight from the shared runtime const. */
export function loadMobileCharacterTypes(): string[] {
  return [...CHARACTER_TYPES];
}

/** The mobile KID_SAFE_CHARACTERS list, from the shared runtime const. */
export function loadMobileKidSafeCharacters(): string[] {
  return [...KID_SAFE_CHARACTERS];
}

/** The mobile NO_SPICE_CHARACTERS list, from the shared runtime const. */
export function loadMobileNoSpiceCharacters(): string[] {
  return [...NO_SPICE_CHARACTERS];
}
