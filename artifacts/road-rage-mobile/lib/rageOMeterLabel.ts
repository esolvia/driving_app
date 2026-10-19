/**
 * rageOMeterLabel — pure label-tier helper for the Rage-O-Meter.
 *
 * Tiers (matching the colour thresholds in rageOMeterColor.ts):
 *   0–24   chill
 *   25–49  annoyed
 *   50–74  furious
 *   75–100 unhinged
 */

export type RageLabel = 'chill' | 'annoyed' | 'furious' | 'unhinged';

/**
 * Return the label for a given score (0–100).
 * Mirrors the conditional chain in RageOMeter's inline label logic.
 */
export function rageLabel(score: number): RageLabel {
  if (score < 25) return 'chill';
  if (score < 50) return 'annoyed';
  if (score < 75) return 'furious';
  return 'unhinged';
}
