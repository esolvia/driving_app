/**
 * Quote of the Day (#quote-of-day) — gathers the companion's spoken lines
 * from today's trips so the AI can pick the single best one to text a friend.
 *
 * Relative imports only — this file is test-reachable (esbuild alias rule).
 */
import { loadTripHistory, type TripSummary } from './tripHistory';

export const MAX_QUOTE_POOL = 50;

/** True when the ISO date falls on the same local calendar day as `now`. */
export function isSameLocalDay(iso: string, now: Date): boolean {
  const d = new Date(iso);
  return (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  );
}

/**
 * Pure: collect quote lines from today's trips (newest first). When no trip
 * happened today, falls back to the most recent trip that has quotes — the
 * button should still work the morning after a great line.
 */
export function quotesFromTrips(trips: TripSummary[], now: Date): string[] {
  const linesOf = (t: TripSummary): string[] => {
    const pool = (t.quotes ?? []).filter((q) => typeof q === 'string' && q.trim());
    if (pool.length === 0 && t.lastRagerQuote?.trim()) pool.push(t.lastRagerQuote);
    return pool;
  };

  const today = trips.filter((t) => isSameLocalDay(t.date, now));
  let collected = today.flatMap(linesOf);
  if (collected.length === 0) {
    const fallback = trips.find((t) => linesOf(t).length > 0);
    collected = fallback ? linesOf(fallback) : [];
  }
  // Dedupe, keep order (trips are stored newest-first), cap the pool.
  return Array.from(new Set(collected)).slice(0, MAX_QUOTE_POOL);
}

/** Load today's quote pool from persisted trip history. */
export async function getTodaysQuotes(now: Date = new Date()): Promise<string[]> {
  const trips = await loadTripHistory();
  return quotesFromTrips(trips, now);
}
