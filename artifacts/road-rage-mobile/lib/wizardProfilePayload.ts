import type { WizardSettings } from '../contexts/WizardContext';
import type { CompanionProfile } from './companionApi';
import { KID_SAFE_CHARACTERS } from './characterTypes';

export type WizardProfilePayload = Pick<
  CompanionProfile,
  | 'character_type'
  | 'cultural_voice'
  | 'sex'
  | 'age_bracket'
  | 'personality_dial'
  | 'tone_dial'
  | 'profanity_level'
  | 'sexual_content_level'
  | 'frequency_dial'
  | 'companion_name'
  | 'speak_language'
  | 'ethnicity'
>;

export type WizardSavePayload = WizardProfilePayload &
  Pick<CompanionProfile, 'wizard_completed'> &
  Partial<Pick<CompanionProfile, 'portrait_url'>>;

export interface WizardSaveOptions {
  portraitUrl?: string | null;
  preserveExistingPortrait?: boolean;
}

/**
 * Converts the final wizard state into the API's profile field names.
 * Keeping this mapping in a pure function lets tests exercise the exact
 * payload used by both the preview and final save paths.
 */
export function buildWizardProfilePayload(
  settings: WizardSettings,
  companionName: string,
): WizardProfilePayload {
  if (settings.characterType === null) {
    throw new Error('A companion character must be selected before saving');
  }

  const kidSafe = KID_SAFE_CHARACTERS.includes(settings.characterType);
  return {
    character_type: settings.characterType,
    cultural_voice: settings.culturalVoice,
    sex: settings.sex,
    age_bracket: settings.ageBracket,
    personality_dial: settings.personalityDial,
    tone_dial: settings.toneDial,
    profanity_level: kidSafe ? 'none' : settings.profanityLevel,
    sexual_content_level: kidSafe ? 'none' : settings.sexualContentLevel,
    frequency_dial: settings.frequencyDial,
    companion_name: companionName,
    speak_language: settings.speakLanguage,
    ethnicity: settings.ethnicity,
  };
}

export function buildWizardSavePayload(
  settings: WizardSettings,
  companionName: string,
  options: WizardSaveOptions = {},
): WizardSavePayload {
  return {
    ...buildWizardProfilePayload(settings, companionName),
    ...(options.preserveExistingPortrait
      ? {}
      : { portrait_url: options.portraitUrl ?? null }),
    wizard_completed: true,
  };
}