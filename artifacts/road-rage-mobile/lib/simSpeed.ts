import type { TravelMode } from './nav';

/**
 * Returns a randomised simulated speed in mph for the given travel mode.
 *
 * - Driving: 22–30 mph (urban streets)
 * - Walking: 2–4 mph (pedestrian pace)
 * - Bicycling: 10–14 mph (city cycling)
 * - Transit: 15–25 mph (bus/train average incl. stops)
 */
export function simSpeed(mode: TravelMode): number {
  if (mode === 'walking') {
    return 2 + Math.random() * 2; // ~2–4 mph pedestrian pace
  }
  if (mode === 'bicycling') {
    return 10 + Math.random() * 4; // ~10–14 mph city cycling
  }
  if (mode === 'transit') {
    return 15 + Math.random() * 10; // ~15–25 mph transit average
  }
  return 22 + Math.random() * 8; // ~22–30 mph urban driving
}
