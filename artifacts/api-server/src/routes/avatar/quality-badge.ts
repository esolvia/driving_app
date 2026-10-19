/**
 * Quality-badge DOM-update helpers.
 *
 * Shared between the viewer HTML (which inlines QUALITY_LABELS as JSON so the
 * inline <script> stays in sync) and the test suite (which imports and calls
 * setQualityBadge directly).  Follow the same pattern as adaptive-quality.ts:
 * export the constants here, inject them into the HTML at render time, and let
 * tests import from this module so a label change is caught automatically.
 */

/** Label text for each quality tier.  Index 0 means "full quality — badge hidden". */
export const QUALITY_LABELS: readonly string[] = [
  "",                    // tier 0 — badge not shown
  "▼ low quality",       // tier 1
  "▼▼ very low quality", // tier 2
];

/**
 * Apply a quality-tier change to a badge element.
 *
 * Mirrors the badge-update section of setQLevel() in the viewer page.  The
 * viewer inlines QUALITY_LABELS (via JSON.stringify) and calls equivalent
 * inline logic so it stays in sync with this function without a build step.
 *
 * @param badge  Any object with `textContent` and `classList` (real DOM or mock).
 * @param n      New quality tier. 0 = full quality (badge hidden); higher = degraded.
 */
export function setQualityBadge(
  badge: {
    textContent: string;
    classList: { add(cls: string): void; remove(cls: string): void };
  },
  n: number,
): void {
  if (n > 0) {
    badge.textContent = QUALITY_LABELS[n] ?? `tier ${n}`;
    badge.classList.add("visible");
  } else {
    badge.classList.remove("visible");
  }
}
