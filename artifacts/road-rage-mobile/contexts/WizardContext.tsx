/**
 * WizardContext — shared state for the 7-step companion creation wizard.
 */
import React, { createContext, useContext, useState, useCallback } from 'react';

// Single source of truth lives in @workspace/character-types (a runtime const
// the api-server character-sync test imports directly), re-exported via
// lib/characterTypes.ts. Re-exported here so existing imports keep working.
import type { CharacterType } from '../lib/characterTypes';
import { NO_SPICE_CHARACTERS } from '../lib/characterTypes';
export type { CharacterType } from '../lib/characterTypes';
export {
  CHARACTER_TYPES,
  KID_SAFE_CHARACTERS,
  NO_SPICE_CHARACTERS,
} from '../lib/characterTypes';

/** True when the profanity + sexual-content wizard pages should be skipped. */
export function hidesSpicePages(c: CharacterType | null): boolean {
  if (!c) return false;
  return NO_SPICE_CHARACTERS.includes(c);
}

// Single source of truth lives in @workspace/cultural-voices (a runtime const
// the api-server voice-sync test imports directly), re-exported via
// lib/culturalVoices.ts. Re-exported here so existing imports keep working.
import type { CulturalVoice } from '../lib/culturalVoices';
export type { CulturalVoice } from '../lib/culturalVoices';
export { CULTURAL_VOICES } from '../lib/culturalVoices';

export type Sex = 'female' | 'male' | 'nonbinary';
export type Ethnicity =
  | 'black'
  | 'white'
  | 'east_asian'
  | 'south_asian'
  | 'latino'
  | 'middle_eastern'
  | 'native_american';
export type AgeBracket = 'young' | 'middle' | 'senior';
export type ProfanityLevel = 'none' | 'mild' | 'medium' | 'heavy' | 'unhinged';
export type SexualContentLevel = 'none' | 'mild' | 'medium' | 'explicit';
export type SpeakLanguage =
  | 'en' | 'es' | 'fr' | 'de' | 'it' | 'pt'
  | 'zh' | 'ja' | 'ko' | 'ar' | 'hi' | 'nl';

export interface WizardSettings {
  /** null until the user explicitly picks a companion — never preselect Karen. */
  characterType: CharacterType | null;
  culturalVoice: CulturalVoice;
  sex: Sex;
  /** Appearance/ethnicity — selects which portrait to show on the profile card. */
  ethnicity: Ethnicity;
  ageBracket: AgeBracket;
  /** 0 = Argumentative, 100 = Agreeable */
  personalityDial: number;
  /** 0 = Serious, 100 = Funny */
  toneDial: number;
  profanityLevel: ProfanityLevel;
  sexualContentLevel: SexualContentLevel;
  /** 0 = Quiet (nav only), 100 = Never Stops */
  frequencyDial: number;
  companionName: string;
  /** BCP-47 language code — what language the companion speaks in. */
  speakLanguage: SpeakLanguage;
}

export const DEFAULT_SETTINGS: WizardSettings = {
  characterType: null,
  culturalVoice: 'american',
  sex: 'female',
  ethnicity: 'white',
  ageBracket: 'middle',
  personalityDial: 50,
  toneDial: 50,
  profanityLevel: 'medium',
  sexualContentLevel: 'none',
  frequencyDial: 75,
  companionName: '',
  speakLanguage: 'en',
};

interface WizardContextValue {
  settings: WizardSettings;
  updateSettings: (patch: Partial<WizardSettings>) => void;
  resetSettings: () => void;
  /** True when opened from map settings (editing existing companion). */
  isEditing: boolean;
  setIsEditing: (v: boolean) => void;
  /** Name of the previous companion (for memory transfer prompt). */
  previousCompanionName: string | null;
  setPreviousCompanionName: (name: string | null) => void;
  /** Names available for the summary step, fetched from server. */
  nameOptions: string[];
  setNameOptions: (names: string[]) => void;
  /** AI-generated sample quote for the summary step. */
  sampleQuote: string | null;
  setSampleQuote: (quote: string | null) => void;
}

const WizardContext = createContext<WizardContextValue | null>(null);

export function WizardProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<WizardSettings>(DEFAULT_SETTINGS);
  const [isEditing, setIsEditing] = useState(false);
  const [previousCompanionName, setPreviousCompanionName] = useState<string | null>(null);
  const [nameOptions, setNameOptions] = useState<string[]>([]);
  const [sampleQuote, setSampleQuote] = useState<string | null>(null);

  const updateSettings = useCallback((patch: Partial<WizardSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
    setSampleQuote(null);
    setNameOptions([]);
  }, []);

  return (
    <WizardContext.Provider
      value={{
        settings,
        updateSettings,
        resetSettings,
        isEditing,
        setIsEditing,
        previousCompanionName,
        setPreviousCompanionName,
        nameOptions,
        setNameOptions,
        sampleQuote,
        setSampleQuote,
      }}
    >
      {children}
    </WizardContext.Provider>
  );
}

export function useWizard() {
  const ctx = useContext(WizardContext);
  if (!ctx) throw new Error('useWizard must be used within WizardProvider');
  return ctx;
}
