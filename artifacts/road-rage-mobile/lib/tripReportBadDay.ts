/**
 * Reads whether a reviewed trip had Bad Day mode enabled.
 *
 * This deliberately depends only on the persisted trip fields, not transient
 * navigation or RageContext state.
 */
export function didTripHaveBadDay(trip: {
  hadBadDay?: boolean;
}): boolean {
  return Boolean(trip.hadBadDay);
}