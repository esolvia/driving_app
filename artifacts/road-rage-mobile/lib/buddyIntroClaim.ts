/**
 * Atomic claim of the one-shot buddy intro flag (#917).
 *
 * step7's doSave writes `rr_buddy_intro_pending`; the map screen consumes it
 * on first mount to play the intro greeting exactly once. Two hazards:
 *
 *  1. Double mount race — if the map mounts twice in quick succession (fast
 *     navigation stack pops), two greeting effects could both getItem() the
 *     flag before either removeItem()s it, playing the intro twice.
 *  2. Crash replay — if the flag were only cleared *after* the profile fetch
 *     and playback, a crash between those steps would replay the intro on the
 *     next open.
 *
 * `claimBuddyIntro` fixes both: it removes the flag from storage *immediately*
 * after reading it (before any profile fetch or speak() call), and a
 * module-level single-flight lock guarantees that concurrent callers on the
 * same JS runtime cannot interleave getItem/removeItem — only the first
 * claimant receives the raw payload; everyone else gets null.
 *
 * Recoverable failures (profile fetch error, TTS stream failure, unmount
 * before playback) should call `restoreBuddyIntro` to deliberately put the
 * flag back so the *next* mount retries. This is an explicit write, not a
 * stale leftover, so the crash-replay guarantee still holds.
 *
 * NOTE: keep this file free of `@/` imports — it is imported by tests, and any
 * `@/` alias in a test's import chain switches the runner into esbuild bundle
 * mode, which chokes on react-native Flow syntax.
 */

export const BUDDY_INTRO_PENDING_KEY = 'rr_buddy_intro_pending';

/** Minimal AsyncStorage surface, injectable for tests. */
export interface IntroFlagStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** True while a claim's getItem→removeItem sequence is in flight. */
let claimInFlight = false;

/**
 * Atomically read-and-clear the buddy intro flag.
 * Returns the raw stored payload for the single winning claimant, or null when
 * the flag is absent or another claim is already in flight.
 */
export async function claimBuddyIntro(storage: IntroFlagStorage): Promise<string | null> {
  if (claimInFlight) return null; // another mount already owns the claim
  claimInFlight = true;
  try {
    const raw = await storage.getItem(BUDDY_INTRO_PENDING_KEY);
    if (raw !== null) {
      // Clear BEFORE any profile fetch or speak() so a crash from here on
      // can never replay the intro. Failures must restore explicitly.
      await storage.removeItem(BUDDY_INTRO_PENDING_KEY);
    }
    return raw;
  } finally {
    claimInFlight = false;
  }
}

/**
 * Deliberately re-queue the intro after a recoverable failure so the next
 * mount retries. Fire-and-forget safe: swallows storage errors.
 */
export function restoreBuddyIntro(storage: IntroFlagStorage, raw: string): void {
  storage.setItem(BUDDY_INTRO_PENDING_KEY, raw).catch(() => {});
}

/** Test-only: reset the single-flight lock between test cases. */
export function _resetBuddyIntroClaimForTest(): void {
  claimInFlight = false;
}
