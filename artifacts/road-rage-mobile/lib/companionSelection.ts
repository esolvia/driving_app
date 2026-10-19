import type { CharacterType } from './characterTypes';
import { isCharacterType } from './companionMeta';

interface CompanionSelectionState {
  wizard_completed: boolean;
}

/** Authenticated profiles stay in onboarding until a deliberate choice is saved. */
export function needsCompanionSelection(
  profile: CompanionSelectionState | null,
): boolean {
  return profile !== null && profile.wizard_completed === false;
}

/**
 * The neutral Buddy profile is a safe placeholder, not a selectable persona.
 * Unknown/server-fallback values must therefore leave the wizard picker empty.
 */
export function resolveWizardCharacterType(
  value: string | null | undefined,
): CharacterType | null {
  return isCharacterType(value) ? value : null;
}