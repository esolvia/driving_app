/**
 * bestMomentQuote — picks the quote shared by "Share Rager's Best Moment".
 *
 * Order: lastRagerQuote → finalVerdict → a graceful stock line, so the shared
 * message never contains an empty quote. Whitespace-only values are treated
 * as empty.
 *
 * Pure module: no @/ imports (keeps node:test files esbuild-safe).
 */

/** Stock line used when a trip has neither a saved quote nor a verdict. */
export const BEST_MOMENT_FALLBACK =
  'Rager was speechless. That never happens.';

export function pickBestMomentQuote(
  lastRagerQuote: string | undefined,
  finalVerdict: string | undefined,
): string {
  const rager = lastRagerQuote?.trim();
  if (rager) return rager;
  const verdict = finalVerdict?.trim();
  if (verdict) return verdict;
  return BEST_MOMENT_FALLBACK;
}
