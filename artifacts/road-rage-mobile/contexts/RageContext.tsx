import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Alert } from 'react-native';
import { Audio } from 'expo-av';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { scheduleBadDayTimers, type BadDayTimerHandle } from '@/lib/badDayTimer';
import { DEFAULT_AVATAR_ID, RANDOM_AVATAR, resolveAvatarId } from '@/lib/avatars';
import { GRUDGE_KEY, parseGrudgeRaw, clampGrudgeLevel } from '@/lib/grudge';
import { applyDriverNamePreference } from '@/lib/driverNamePreference';
// Import runtime constants for local use within this file.
import {
  BAD_DAY_DURATION_MS,
  BAD_DAY_ACTIVATION_COOLDOWN_MS,
} from '@/lib/rageConstants';
import type { RageLevel } from '@/lib/rageConstants';

// Re-export so the whole app can import from either location.
export type { RageLevel } from '@/lib/rageConstants';
export {
  BAD_DAY_DURATION_MS,
  BAD_DAY_ACTIVATION_COOLDOWN_MS,
} from '@/lib/rageConstants';

interface RageSettings {
  consented: boolean;
  rageLevel: RageLevel;
  voiceOn: boolean;
  wakeOn: boolean;
  /** Whether wake-word microphone warnings are shown. */
  micWarnings: boolean;
  /** Driver's first name — Rager uses it to make insults personal (#52). */
  driverName: string;
  /**
   * Whether the driver has explicitly chosen their name preference. This makes
   * an intentionally blank name distinct from the initial, unconfigured state.
   */
  hasDriverNamePreference: boolean;
  /**
   * Selected avatar character id (or 'random').
   * Stored here so the whole app knows who is active without reading AsyncStorage.
   */
  avatarCharacter: string;
}

interface RageContextValue extends RageSettings {
  hydrated: boolean;
  /**
   * Concrete avatar id for this session. Always a real character id — never
   * 'random'. Resolved once at hydration (or when the user picks 'random') so
   * every consumer sees the same face for the entire session.
   */
  resolvedAvatarId: string;
  setConsented: (v: boolean) => void;
  setRageLevel: (v: RageLevel) => void;
  setVoiceOn: (v: boolean) => void;
  /** Returns true if wake was enabled successfully (permission granted), false otherwise. */
  setWakeOn: (v: boolean) => Promise<boolean>;
  setMicWarnings: (v: boolean) => void;
  setDriverName: (v: string) => void;
  /**
   * Pick an avatar character by id (or 'random').
   */
  setAvatarCharacter: (id: string) => void;
  /** True while "I'm Having a Bad Day" kiss-ass mode is active. */
  badDayMode: boolean;
  /** Minutes remaining in bad day mode (0 when inactive). */
  badDayMinutesLeft: number;
  /**
   * Activates Bad Day mode for 1 hour.
   * @param onWarn  Called ~5 minutes before expiry (natural timer only).
   * @param onExpire Called when the 1-hour timer fires naturally (NOT on manual deactivation).
   */
  activateBadDayMode: (onWarn?: () => void, onExpire?: () => void) => void;
  deactivateBadDayMode: () => void;
  /** Persistent grudge level 0–5 computed from trip history. */
  grudgeLevel: number;
  setGrudgeLevel: (v: number) => void;
  /**
   * Reset all in-memory session state to defaults.
   * Called on sign-out so that a subsequently signed-in user on the same device
   * starts with a clean slate — no leaked driverName, rageLevel, grudgeLevel,
   * voiceOn, or bad-day state.
   */
  resetRageSession: () => void;
}

const DEFAULTS: RageSettings = {
  consented: false,
  rageLevel: 2,
  voiceOn: true,
  wakeOn: true,
  micWarnings: true,
  driverName: '',
  hasDriverNamePreference: false,
  avatarCharacter: DEFAULT_AVATAR_ID,
};

const STORAGE_KEY = 'roadrage.settings.v1';

const RageContext = createContext<RageContextValue | null>(null);

export function RageProvider({ children }: { children: React.ReactNode }) {
  const [settings, setSettings] = useState<RageSettings>(DEFAULTS);
  const [hydrated, setHydrated] = useState<boolean>(false);
  // Session-scoped resolved avatar id — concrete character, never 'random', not persisted.
  // Resolved once at hydration (or when the user picks 'random') so every consumer
  // uses the same face for the entire session without re-rolling.
  const [resolvedAvatarId, setResolvedAvatarId] = useState<string>(DEFAULT_AVATAR_ID);
  // Bad Day mode — runtime only, not persisted
  const [badDayUntil, setBadDayUntil] = useState<number | null>(null);
  // Grudge level — persisted separately from user settings
  const [grudgeLevel, setGrudgeLevelState] = useState<number>(0);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (raw) {
          try {
            const parsed = JSON.parse(raw) as Partial<RageSettings> & { voice?: unknown };
            const hadLegacyVoice = Object.prototype.hasOwnProperty.call(parsed, 'voice');
            delete parsed.voice;
            const merged: RageSettings = { ...DEFAULTS, ...parsed };
            // Resolve once per session. A stored `random` sentinel intentionally
            // rolls a fresh face on each launch; concrete ids stay stable.
            setResolvedAvatarId(resolveAvatarId(merged.avatarCharacter));
            setSettings(merged);
            // Rewrite old settings blobs so the retired wire-only voice label
            // is removed permanently rather than surviving until another edit.
            if (hadLegacyVoice) {
              AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(merged)).catch(() => {});
            }
          } catch {
            // corrupted storage — keep defaults
          }
        }
      })
      .finally(() => setHydrated(true));
    // Load persisted grudge level
    AsyncStorage.getItem(GRUDGE_KEY)
      .then((raw) => {
        setGrudgeLevelState(parseGrudgeRaw(raw));
      })
      .catch(() => {});
  }, []);

  const persist = useCallback((next: RageSettings) => {
    setSettings(next);
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
  }, []);

  const setGrudgeLevel = useCallback((level: number) => {
    const clamped = clampGrudgeLevel(level);
    setGrudgeLevelState(clamped);
    AsyncStorage.setItem(GRUDGE_KEY, String(clamped)).catch(() => {});
  }, []);

  const setAvatarCharacter = useCallback((id: string) => {
    // Resolve 'random' to a concrete id for this session.
    const concreteId = id === RANDOM_AVATAR ? resolveAvatarId(RANDOM_AVATAR) : id;
    setResolvedAvatarId(concreteId);
    setSettings((prev) => {
      const next: RageSettings = {
        ...prev,
        avatarCharacter: id,
      };
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(next)).catch(() => {});
      return next;
    });
  }, []);

  const badDayHandleRef = useRef<import('@/lib/badDayTimer').BadDayTimerHandle | null>(null);
  /** Timestamp (ms) of the most recent successful activation — 0 means never. */
  const lastActivationRef = useRef<number>(0);

  /**
   * Minute-ticker: forces a re-render every 60 s while Bad Day mode is active
   * so that the derived `badDayMinutesLeft` value stays current.
   * The interval is cleared automatically when `badDayUntil` changes to null
   * (manual deactivation or natural expiry) and on unmount.
   */
  const [, setBadDayTick] = useState(0);
  useEffect(() => {
    if (badDayUntil === null) return;
    const id = setInterval(() => setBadDayTick((t) => t + 1), 60_000);
    return () => clearInterval(id);
  }, [badDayUntil]);

  const activateBadDayMode = useCallback(
    (onWarn?: () => void, onExpire?: () => void) => {
      // Cooldown guard: ignore rapid re-taps within BAD_DAY_ACTIVATION_COOLDOWN_MS.
      // This prevents the driver from accidentally resetting the 1-hour timer by
      // spam-tapping the Bad Day button. Deactivation is unaffected.
      const now = Date.now();
      if (now - lastActivationRef.current < BAD_DAY_ACTIVATION_COOLDOWN_MS) {
        return;
      }
      lastActivationRef.current = now;
      // Cancel any in-flight timers from a previous activation
      badDayHandleRef.current?.cancel();
      const until = now + BAD_DAY_DURATION_MS;
      setBadDayUntil(until);
      // Delegate scheduling to the pure lib — onWarn/onExpire only fire on natural expiry
      badDayHandleRef.current = scheduleBadDayTimers(
        BAD_DAY_DURATION_MS,
        onWarn,
        () => {
          badDayHandleRef.current = null;
          onExpire?.();
          setBadDayUntil(null);
        },
      );
    },
    [],
  );

  const deactivateBadDayMode = useCallback(() => {
    // Manual deactivation — cancel() prevents both onWarn and onExpire from firing.
    badDayHandleRef.current?.cancel();
    badDayHandleRef.current = null;
    setBadDayUntil(null);
  }, []);

  /**
   * Reset ALL in-memory session state to defaults.
   * Called immediately on sign-out so that a subsequent user logging in on the
   * same device — without the app being restarted — sees a clean slate.
   * Does NOT touch AsyncStorage (clearSessionStorage() handles that separately).
   */
  const resetRageSession = useCallback(() => {
    // Cancel any running bad-day timer before wiping state.
    badDayHandleRef.current?.cancel();
    badDayHandleRef.current = null;
    setBadDayUntil(null);
    setGrudgeLevelState(0);
    setResolvedAvatarId(DEFAULT_AVATAR_ID);
    setSettings(DEFAULTS);
  }, []);

  const badDayMode = badDayUntil !== null && badDayUntil > Date.now();
  const badDayMinutesLeft = badDayMode
    ? Math.ceil((badDayUntil! - Date.now()) / 60_000)
    : 0;

  /**
   * Toggle wake word on/off.
   * When turning ON: request mic permission first. If denied, keep wakeOn=false
   * and show an explanatory alert. Permission is only requested at the moment the
   * user actively tries to enable wake word — not on every map load.
   */
  const setWakeOn = useCallback(
    async (v: boolean): Promise<boolean> => {
      if (!v) {
        // Turning off — no permission check needed.
        persist({ ...settings, wakeOn: false });
        return false;
      }
      // Turning on — check/request mic permission.
      try {
        const { status } = await Audio.requestPermissionsAsync();
        if (status !== 'granted') {
          Alert.alert(
            'Microphone access needed',
            'Voice wake-up needs your mic to listen for your companion\'s name. Enable microphone access for this app in Settings, then try again.',
            [{ text: 'OK' }],
          );
          // Keep wakeOn off — do not persist true.
          return false;
        }
      } catch {
        // Unexpected error querying permission — fail safe (keep off).
        return false;
      }
      persist({ ...settings, wakeOn: true });
      return true;
    },
    [settings, persist],
  );

  const value = useMemo<RageContextValue>(
    () => ({
      ...settings,
      hydrated,
      resolvedAvatarId,
      setConsented: (v) => persist({ ...settings, consented: v }),
      setRageLevel: (v) => persist({ ...settings, rageLevel: v }),
      setVoiceOn: (v) => persist({ ...settings, voiceOn: v }),
      setWakeOn,
      setMicWarnings: (v) => persist({ ...settings, micWarnings: v }),
      setAvatarCharacter,
      // An empty string is an intentional anonymous preference, not a signal
      // to re-seed the signup name on the next render.
      setDriverName: (v) => persist(applyDriverNamePreference(settings, v)),
      badDayMode,
      badDayMinutesLeft,
      activateBadDayMode,
      deactivateBadDayMode,
      grudgeLevel,
      setGrudgeLevel,
      resetRageSession,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [settings, hydrated, resolvedAvatarId, persist, setWakeOn, setAvatarCharacter, badDayMode, badDayMinutesLeft, activateBadDayMode, deactivateBadDayMode, grudgeLevel, setGrudgeLevel, resetRageSession],
  );

  return <RageContext.Provider value={value}>{children}</RageContext.Provider>;
}

export function useRage(): RageContextValue {
  const ctx = useContext(RageContext);
  if (!ctx) throw new Error('useRage must be used within RageProvider');
  return ctx;
}
