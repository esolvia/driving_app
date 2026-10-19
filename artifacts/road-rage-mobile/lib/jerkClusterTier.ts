/**
 * Tier classification for jerk-cluster badge rendering.
 *
 * Tiers:
 *   small  — 2–4 reports   (base style, no overrides)
 *   medium — 5–9 reports   (deeper red, slightly larger)
 *   large  — 10+ reports   (biggest badge, bright red border)
 */

export type JerkClusterTier = 'small' | 'medium' | 'large';

/**
 * Pure function — maps a totalReports count to the correct visual tier.
 * Mirrors the inline expression used in the map.tsx jerkClusters render block.
 */
export function getJerkClusterTier(totalReports: number): JerkClusterTier {
  if (totalReports >= 10) return 'large';
  if (totalReports >= 5) return 'medium';
  return 'small';
}

/** Pin (container) style overrides for each tier. */
export const JERK_CLUSTER_PIN_STYLES: Record<
  JerkClusterTier,
  {
    backgroundColor?: string;
    paddingHorizontal?: number;
    paddingVertical?: number;
    borderWidth?: number;
    borderColor?: string;
    borderRadius?: number;
  }
> = {
  // small: inherits base jerkClusterPin — no overrides
  small: {},
  // medium: slightly larger, deeper red
  medium: {
    backgroundColor: '#dc2626',
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderWidth: 2,
    borderColor: '#fca5a5',
  },
  // large: biggest badge, bright red border
  large: {
    backgroundColor: '#b91c1c',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderWidth: 2.5,
    borderColor: '#ff0000',
    borderRadius: 8,
  },
};

/** Text style overrides for each tier. */
export const JERK_CLUSTER_TEXT_STYLES: Record<
  JerkClusterTier,
  { fontSize?: number }
> = {
  small: {},
  medium: { fontSize: 14 },
  large: { fontSize: 17 },
};
