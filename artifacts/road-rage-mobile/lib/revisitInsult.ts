/**
 * Destination-revisit insult logic (#46 / #84).
 *
 * Extracted from map.tsx so it can be unit-tested without mounting the full
 * React component.  `pickDestination` calls `scheduleRevisitInsult` after a
 * route is confirmed; the helper checks trip history and schedules
 * fireEvent('destination_revisit', …) exactly 3 500 ms later.
 *
 * The 3 500 ms delay keeps the memory quip *after* the initial route
 * announcement — she needs a beat to brag about knowing where you're going
 * before she shames you for going again.
 */

import { findRecentTrip, type TripSummary } from './tripHistory';

/** Delay between route confirmation and the memory insult (milliseconds). */
export const REVISIT_DELAY_MS = 3_500;

/** How often to re-check the speak channel when it was busy at fire time (milliseconds). */
export const REVISIT_RETRY_INTERVAL_MS = 500;

/**
 * How long to keep retrying after the initial fire time before giving up
 * (milliseconds).  If the channel never clears within this window the quip is
 * silently abandoned.
 */
export const REVISIT_RETRY_DEADLINE_MS = 5_000;

/**
 * Build the context string passed to fireEvent('destination_revisit', …).
 * Pure function — easy to snapshot-test without timers or storage.
 *
 * @param pastTrip   The most recent trip to this destination.
 * @param driverName Optional driver name; when set, instructs the AI to
 *                   address the driver by name in the shaming quip.
 */
export function buildRevisitContext(pastTrip: TripSummary, driverName?: string): string {
  const parts: string[] = [];
  if (pastTrip.wrongTurns > 0)
    parts.push(`missed ${pastTrip.wrongTurns} turn${pastTrip.wrongTurns > 1 ? 's' : ''}`);
  if (pastTrip.speedingEvents > 0)
    parts.push(`sped ${pastTrip.speedingEvents} time${pastTrip.speedingEvents > 1 ? 's' : ''}`);

  const daysAgo = Math.round(
    (Date.now() - new Date(pastTrip.date).getTime()) / (24 * 60 * 60 * 1000),
  );
  const when =
    daysAgo === 0 ? 'today' : daysAgo === 1 ? 'yesterday' : `${daysAgo} days ago`;

  const nameHint = driverName ? ` Driver's name is ${driverName}. Address them by name.` : '';

  return parts.length > 0
    ? `They went to ${pastTrip.destinationName} ${when} and ${parts.join(' and ')}. They're back again. Bring it up.${nameHint}`
    : `They went to ${pastTrip.destinationName} ${when} and you already suffered through that trip. They're back. Comment on it.${nameHint}`;
}

/**
 * Schedule the destination-revisit insult if the driver has visited this
 * place in the last 7 days.
 *
 * @param destinationName  The `shortName` of the picked destination.
 * @param onFire           Callback invoked after REVISIT_DELAY_MS with the
 *                         context string (replaces fireEvent in tests).
 * @param options.driverName  Optional driver name forwarded to buildRevisitContext
 *                         so Rager can address the driver by name.
 * @param options.isBusy      Optional guard called at fire time. When it returns
 *                            true the speak channel is occupied (e.g. the initial
 *                            route announcement is still playing) and the quip is
 *                            retried on a short polling loop rather than dropped.
 * @param options.shouldAbort Optional guard checked before every retry tick.
 *                            When it returns true the retry loop is abandoned
 *                            immediately — use this to wire the caller's
 *                            generation/cancellation counter so that a mid-retry
 *                            stopDrive or destination-change silences the quip.
 * @returns                   A promise that resolves to the scheduled timer ID,
 *                            or null when no recent trip was found (quip skipped).
 */
export async function scheduleRevisitInsult(
  destinationName: string,
  onFire: (context: string) => void,
  {
    driverName,
    findRecent = findRecentTrip,
    schedule = (fn: () => void, ms: number) => setTimeout(fn, ms),
    isBusy = () => false,
    shouldAbort = () => false,
  }: {
    driverName?: string;
    findRecent?: typeof findRecentTrip;
    schedule?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
    /** Return true when the TTS channel is occupied; triggers the retry loop. */
    isBusy?: () => boolean;
    /**
     * Return true to abandon the quip immediately (used by callers to wire a
     * generation/cancellation counter so stopDrive kills in-flight retries).
     */
    shouldAbort?: () => boolean;
  } = {},
): Promise<ReturnType<typeof setTimeout> | null> {
  const pastTrip = await findRecent(destinationName);
  if (!pastTrip) return null;

  const ctx = buildRevisitContext(pastTrip, driverName);
  return scheduleGuardedRevisitQuip(ctx, onFire, { schedule, isBusy, shouldAbort });
}

/**
 * Shared delayed-and-guarded quip scheduler used by BOTH revisit paths:
 * the 7-day trip-history path (via scheduleRevisitInsult) and the immediate
 * "back again yesterday" savedPlaces fast path in map.tsx (#604).
 *
 * Fires `onFire(context)` after REVISIT_DELAY_MS, but only when the speak
 * channel is free (`isBusy()` false); when busy it retries every
 * REVISIT_RETRY_INTERVAL_MS up to REVISIT_RETRY_DEADLINE_MS, then abandons.
 * `shouldAbort()` is checked before every fire/retry so a cancelled trip or
 * destination change silences the quip mid-retry.
 *
 * The visitedYesterday callsite MUST go through this helper (never call
 * fireEvent directly) so it can't talk over the route announcement.
 */
export function scheduleGuardedRevisitQuip(
  context: string,
  onFire: (context: string) => void,
  {
    schedule = (fn: () => void, ms: number) => setTimeout(fn, ms),
    isBusy = () => false,
    shouldAbort = () => false,
  }: {
    schedule?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
    isBusy?: () => boolean;
    shouldAbort?: () => boolean;
  } = {},
): ReturnType<typeof setTimeout> {
  return schedule(() => {
    if (shouldAbort()) return; // destination changed or navigation ended
    if (!isBusy()) {
      onFire(context);
      return;
    }

    // Speak channel is busy — start a short retry loop so the quip eventually
    // plays once the channel clears, rather than being silently discarded.
    let elapsed = 0;
    const retry = () => {
      elapsed += REVISIT_RETRY_INTERVAL_MS;
      if (elapsed > REVISIT_RETRY_DEADLINE_MS) return; // deadline passed — abandon
      schedule(() => {
        if (shouldAbort()) return; // abort mid-retry when caller cancels
        if (!isBusy()) {
          onFire(context);
        } else {
          retry();
        }
      }, REVISIT_RETRY_INTERVAL_MS);
    };
    retry();
  }, REVISIT_DELAY_MS);
}
