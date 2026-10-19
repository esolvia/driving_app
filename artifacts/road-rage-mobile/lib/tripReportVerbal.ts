/**
 * Trip Report Card verbal delivery.
 *
 * Extracted from the map.tsx useEffect so the scheduling logic can be
 * unit-tested directly against the production implementation.
 */
import type { TripSummary } from './tripHistory';

/** Delay (ms) between the card appearing and Rager speaking. */
export const VERDICT_DELAY_MS = 800;

/**
 * Build the context string passed to the clean_run AI event.
 * Exported so tests can assert the exact wording without duplication.
 */
export function buildCleanRunContext(trip: TripSummary): string {
  return (
    `Driver just completed a perfect trip to ${trip.destinationName} — ` +
    `rage score ${trip.rageScore}, zero wrong turns, zero speeding incidents. ` +
    `React with pained reluctant acknowledgement.`
  );
}

/**
 * Schedule the verbal delivery of a trip verdict.
 *
 * - Normal trips: calls speak(trip.finalVerdict) after VERDICT_DELAY_MS.
 * - Clean runs:   fires fireEvent('clean_run', context) instead so the AI
 *                 delivers reluctant acknowledgement (#49 Easter egg).
 * - Bad Day trips: always use the normal verdict, even if a legacy/stale
 *                  summary incorrectly says cleanRun=true.
 *
 * Returns a cleanup function that cancels the pending timer (call on unmount
 * or when showTripReport flips back to false).
 */
export function scheduleTripReportVerdict(
  trip: TripSummary,
  speak: (text: string, priority?: 'verdict') => void,
  fireEvent: (event: 'clean_run', context: string) => void,
  delayMs: number = VERDICT_DELAY_MS,
): () => void {
  const t = setTimeout(() => {
    if (trip.cleanRun && !trip.hadBadDay) {
      fireEvent('clean_run', buildCleanRunContext(trip));
    } else {
      speak(trip.finalVerdict, 'verdict');
    }
  }, delayMs);
  return () => clearTimeout(t);
}
