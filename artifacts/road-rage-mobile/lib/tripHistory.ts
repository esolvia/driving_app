/**
 * Trip history — persists completed trip summaries in AsyncStorage.
 * Used by Rager Remembers (#46) to call out past mistakes.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RageLevel } from '../contexts/RageConstants';

const KEY = 'road_rage_trip_history_v1';
const MAX_TRIPS = 20;

export interface TripSummary {
  id: string;
  date: string;           // ISO
  destinationName: string;
  distanceMeters: number;
  durationSeconds: number;
  rageScore: number;      // 0–100
  rageLevel: RageLevel;
  wrongTurns: number;
  speedingEvents: number;
  finalVerdict: string;   // Rager's one-liner
  /** True when rage score ≤5, no wrong turns, no speeding (#49 Easter egg). */
  cleanRun?: boolean;
  /** Last Rager quote spoken during the trip, for the shareable card (#49). */
  lastRagerQuote?: string;
  /** All Rager lines spoken during the trip (capped) — the AI picks the best
   *  one when texting a quote to a friend. */
  quotes?: string[];
  /** True when the driver activated Bad Day mode at any point during the trip. */
  hadBadDay?: boolean;
  /** Travel mode used for this trip. */
  travelMode?: 'driving' | 'walking' | 'bicycling' | 'transit';
}

// Storage backend — replaced in unit tests via _setStorageForTesting.
type StorageLike = Pick<typeof AsyncStorage, 'getItem' | 'setItem'>;
let _storage: StorageLike = AsyncStorage;

/** @internal For unit tests only — inject an in-memory storage implementation. */
export function _setStorageForTesting(s: StorageLike): void {
  _storage = s;
}

export async function loadTripHistory(): Promise<TripSummary[]> {
  try {
    const raw = await _storage.getItem(KEY);
    if (!raw) return [];
    return JSON.parse(raw) as TripSummary[];
  } catch {
    return [];
  }
}

export async function saveTripSummary(trip: TripSummary): Promise<void> {
  try {
    // Guard against an empty destinationName (e.g. navigation ended before a
    // destination was resolved).  All consumers — TripReportCard, getWorstMistakes,
    // getLastMoodNote — rely on this field being non-empty.
    const normalized: TripSummary = trip.destinationName?.trim()
      ? trip
      : { ...trip, destinationName: 'Unknown destination' };

    // Strip cleanRun from ineligible trips. A trip shorter than the minimum
    // reporting threshold is not a real completed drive, and Bad Day mode
    // disqualifies the Easter-egg badge. Badge eligibility fails closed when
    // hadBadDay is omitted, so only an explicit false can preserve cleanRun.
    // If saveTripSummary is ever called before the upstream gates (e.g. by a
    // future caller that builds the summary eagerly), a stale cleanRun:true
    // must not survive to disk.
    const guarded: TripSummary =
      normalized.cleanRun && (normalized.durationSeconds < 60 || normalized.hadBadDay !== false)
        ? { ...normalized, cleanRun: false }
        : normalized;

    const history = await loadTripHistory();
    const updated = [guarded, ...history].slice(0, MAX_TRIPS);
    await _storage.setItem(KEY, JSON.stringify(updated));
  } catch {
    // silent fail
  }
}

/**
 * Compute a grudge level (0–5) from the last 5 trip rage scores.
 * Higher average score → higher grudge.
 */
export async function computeGrudgeLevel(): Promise<number> {
  const history = await loadTripHistory();
  const last5 = history.slice(0, 5);
  if (last5.length === 0) return 0;
  const avg = last5.reduce((sum, t) => sum + t.rageScore, 0) / last5.length;
  // avg 0–100 mapped to grudge 0–5
  return Math.min(5, Math.floor(avg / 20));
}

/**
 * Find a trip to the same destination (fuzzy name match) within the last 7 days.
 * Returns null if no recent match.
 */
export async function findRecentTrip(destinationName: string): Promise<TripSummary | null> {
  const history = await loadTripHistory();
  const sevenDaysAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const needle = norm(destinationName);
  return (
    history.find((t) => {
      // Strictly greater-than: a trip at exactly 7 days old is NOT "recent".
      // The window is [now-7d+1ms, now] — the boundary millisecond is exclusive.
      if (new Date(t.date).getTime() <= sevenDaysAgo) return false;
      // Never match the fallback name — it signals an early-cancel trip with no
      // real destination, so treating it as a "you've been here before" match
      // would be misleading.
      if (t.destinationName === 'Unknown destination') return false;
      const hay = norm(t.destinationName);
      // Guard against short names (e.g. "CVS") falsely matching much longer
      // ones (e.g. "CVS Pharmacy on Main St").  Both normalized strings must
      // be within 60 % of each other's length before we allow the substring
      // match; if the ratio is too small it's almost certainly a different
      // place that happens to share a prefix.
      const longer = Math.max(hay.length, needle.length);
      const shorter = Math.min(hay.length, needle.length);
      if (longer === 0 || shorter / longer < 0.6) return false;
      return hay.includes(needle) || needle.includes(hay);
    }) ?? null
  );
}

/** Get the worst past trips to let Rager reference in her insults. */
export async function getWorstMistakes(limit = 3): Promise<string[]> {
  const history = await loadTripHistory();
  const worst = history
    .filter((t) => t.wrongTurns > 0 || t.speedingEvents > 0)
    .sort((a, b) => b.rageScore - a.rageScore)
    .slice(0, limit);
  return worst.map((t) => {
    const parts: string[] = [];
    if (t.wrongTurns > 0) parts.push(`${t.wrongTurns} wrong turn${t.wrongTurns > 1 ? 's' : ''}`);
    if (t.speedingEvents > 0) parts.push(`sped ${t.speedingEvents} time${t.speedingEvents > 1 ? 's' : ''}`);
    const dest =
      !t.destinationName || t.destinationName === 'Unknown destination'
        ? 'one of your trips'
        : `your trip to ${t.destinationName}`;
    return `On ${dest}: ${parts.join(', ')}`;
  });
}

/**
 * Returns a context hint for the greeting event when the driver's last trip
 * had Bad Day mode active.  Returns null if no such trip exists.
 */
export async function getLastMoodNote(): Promise<string | null> {
  const moodNote = await getLastMoodNoteWithTripId();
  return moodNote?.note ?? null;
}

/**
 * Returns the most recent Bad Day greeting context together with the completed
 * trip that produced it. Callers that need to avoid replaying the same note
 * across a screen remount should use the trip ID as their acknowledgement key.
 */
export async function getLastMoodNoteWithTripId(): Promise<{ tripId: string; note: string } | null> {
  try {
    const history = await loadTripHistory();
    if (history.length === 0) return null;
    const last = history[0]!;
    if (last.hadBadDay) {
      const dest =
        !last.destinationName || last.destinationName === 'Unknown destination'
          ? 'their last trip'
          : `their last trip to ${last.destinationName}`;
      return {
        tripId: last.id,
        note: `Driver had a bad day on ${dest}. Reference it with sympathy — but don't go soft.`,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Clean run detection (#49 Easter egg).
 * Returns true when the trip score is ≤ CLEAN_RUN_MAX_SCORE, there were no
 * wrong turns, and no speeding events (driving) or the walker maintained a
 * brisk pace throughout (walking).
 *
 * Driving: rage score ≤ CLEAN_RUN_MAX_SCORE, zero wrong turns, zero speeding.
 * Walking: rage score ≤ CLEAN_RUN_MAX_SCORE, zero wrong turns, average pace
 *   ≥ CLEAN_WALK_MIN_MPH.  If avgSpeedMph is not supplied for a walking trip
 *   the criterion cannot be verified and the function returns false.
 *
 * Exported so production code and unit tests both bind to the same thresholds.
 */
export const CLEAN_RUN_MAX_SCORE = 5;
/** Minimum average walking speed (mph) required for the pace-based clean-walk badge. */
export const CLEAN_WALK_MIN_MPH = 2.5; // brisk walking pace

export function isCleanRun(
  rageScore: number,
  wrongTurns: number,
  speedingEvents: number,
  travelMode?: 'driving' | 'walking' | 'bicycling' | 'transit',
  avgSpeedMph?: number,
  hadBadDay?: boolean,
): boolean {
  // Bad Day trips are disqualified at the data layer so the Easter-egg badge
  // is never awarded to a driver who leaned on Bad Day mode.
  if (hadBadDay) return false;
  if (travelMode === 'walking') {
    // Walking clean-run: low rage, no wrong turns, maintained a brisk pace.
    // If the caller did not supply an average speed we cannot verify pace —
    // fail the check rather than awarding the badge unconditionally.
    if (avgSpeedMph == null) return false;
    return rageScore <= CLEAN_RUN_MAX_SCORE && wrongTurns === 0 && avgSpeedMph >= CLEAN_WALK_MIN_MPH;
  }
  return rageScore <= CLEAN_RUN_MAX_SCORE && wrongTurns === 0 && speedingEvents === 0;
}

/** Generate a final verdict quip based on the rage score. */
export function getFinalVerdict(score: number, level: RageLevel): string {
  if (score === 0) {
    return level >= 3
      ? 'Somehow you didn\'t fuck anything up. I\'m suspicious.'
      : 'Adequate. Don\'t get used to it.';
  }
  if (score < 20) {
    return level >= 3
      ? 'You only mildly sucked today. Barely passing.'
      : 'Mediocre but survivable. Low expectations met.';
  }
  if (score < 50) {
    return level >= 3
      ? 'You drove like an absolute disaster. I\'m embarrassed for you.'
      : 'That was painful to watch. Or navigate. Whatever.';
  }
  if (score < 75) {
    return level >= 3
      ? 'Holy shit, are you trying to die? That was atrocious.'
      : 'Genuinely awful. I need a drink and I don\'t drink.';
  }
  return level >= 3
    ? 'CONGRATULATIONS. You are the WORST driver I have ever suffered through.'
    : 'That was a masterclass in terrible driving. Frame this score.';
}
