import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { RageLevel } from './insults';

interface AppState {
  agreedToTerms: boolean;
  setAgreedToTerms: (agreed: boolean) => void;
  rageLevel: RageLevel;
  setRageLevel: (level: RageLevel) => void;
  voice: string;
  setVoice: (voice: string) => void;
  voiceEnabled: boolean;
  setVoiceEnabled: (enabled: boolean) => void;
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      agreedToTerms: false,
      setAgreedToTerms: (agreed) => set({ agreedToTerms: agreed }),
      rageLevel: 2,
      setRageLevel: (level) => set({ rageLevel: level }),
      voice: 'alloy',
      setVoice: (voice) => set({ voice }),
      voiceEnabled: true,
      setVoiceEnabled: (enabled) => set({ voiceEnabled: enabled }),
    }),
    {
      name: 'road-rage-storage',
    }
  )
);
