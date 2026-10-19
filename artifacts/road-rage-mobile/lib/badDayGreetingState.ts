/**
 * Bad-day greeting timing contract (#77).
 *
 * The mood note from the previous trip must be:
 *   1. Loaded into a ref on mount  — WITHOUT being passed to fireEvent.
 *      The mount greeting is a generic open-app hello, not the bad-day callback.
 *   2. Consumed (and the ref nulled) only when the next drive starts, at which
 *      point the note is passed as context to fireEvent so Rager acknowledges it.
 *   3. Never re-fired — once consumed the ref stays null for the lifetime of
 *      that drive and until the post-trip refresh populates it again.
 *
 * Extracting these two operations as named functions lets unit tests verify the
 * real production contract rather than a hand-written replica.
 */
import { getLastMoodNoteWithTripId } from './tripHistory';

/**
 * IDs of Bad Day trips already acknowledged by a drive start in this running
 * app session. A component can remount when the app foregrounds, creating a
 * new ref, so the dedupe must outlive an individual holder.
 */
const acknowledgedMoodNoteTripIds = new Set<string>();

/** Opaque ref-like holder used by both load and consume steps. */
export interface MoodNoteHolder {
  current: string | null;
  /** Storage identity of `current`; internal state for session-level dedupe. */
  tripId?: string | null;
}

/**
 * Mount phase: fetch the mood note and store it in the holder.
 * The holder is populated but NOT consumed — the note is reserved for
 * drive start.  Call fireEvent('greeting') separately without passing
 * the note so the open-app greeting remains generic.
 */
export async function loadMoodNoteInto(holder: MoodNoteHolder): Promise<void> {
  try {
    const moodNote = await getLastMoodNoteWithTripId();
    if (moodNote && !acknowledgedMoodNoteTripIds.has(moodNote.tripId)) {
      holder.current = moodNote.note;
      holder.tripId = moodNote.tripId;
    } else {
      holder.current = null;
      holder.tripId = null;
    }
  } catch {
    // Silent — a missing note is not fatal; drive start will simply skip
    // the bad-day callback.
  }
}

/**
 * Drive-start phase: atomically read and clear the holder.
 *
 * Returns the note string when one is present, `null` otherwise.
 * The holder is set to `null` before returning so a second call on the
 * same holder (e.g. a second drive in the same session) always returns
 * `null` — preventing a duplicate bad-day greeting.
 *
 * The caller is responsible for passing the returned value to fireEvent
 * as context when it is non-null.
 */
export function consumeMoodNote(holder: MoodNoteHolder): string | null {
  const note = holder.current;
  if (note !== null) {
    holder.current = null;
    if (holder.tripId) acknowledgedMoodNoteTripIds.add(holder.tripId);
    holder.tripId = null;
  }
  return note;
}
