/** True only for a valid scheduled departure that is already in the past. */
export function isDepartureStale(departureTime: string | undefined, now = Date.now()): boolean {
  if (!departureTime) return false;
  const scheduled = Date.parse(departureTime);
  return Number.isFinite(scheduled) && scheduled < now;
}