/**
 * Pure helper for the idle bottom-nav height used to position floating map
 * controls (zoom, Karen FAB) above the two-row nav bar + GrudgeBar wrapper.
 *
 * The wrapper's height is measured live via onLayout, but when the GrudgeBar
 * appears mid-session (grudgeLevel 0 → >0) the wrapper grows a frame before
 * the new onLayout measurement lands. During that transient frame the stale
 * (bar-less) measurement would leave the controls behind the bar. To bridge
 * the gap we add a conservative estimate of the GrudgeBar's height whenever
 * the bar is visible but the last measurement was taken without it.
 *
 * The reverse transition (bar hides) briefly overshoots — controls float a
 * little high for one frame — which is harmless and self-corrects on the
 * next onLayout.
 */

/**
 * Estimated GrudgeBar height: paddingVertical 10×2 + header row ~17 +
 * gap 8 + pip row 6 ≈ 61, plus marginBottom 8 → ~69. Rounded up to stay
 * conservative (overshooting keeps controls clear of the bar).
 */
export const GRUDGE_BAR_ESTIMATE = 72;

/**
 * @param measuredHeight   last onLayout height of the idle nav wrapper (0 = not yet measured)
 * @param measuredWithGrudge whether that measurement was taken while the GrudgeBar was visible
 * @param grudgeVisible    whether the GrudgeBar is visible right now (grudgeLevel > 0)
 * @param fallback         pre-measurement estimate (two nav rows + safe-area), bar NOT included
 */
export function computeIdleNavBarHeight(
  measuredHeight: number,
  measuredWithGrudge: boolean,
  grudgeVisible: boolean,
  fallback: number,
): number {
  const measured = measuredHeight > 0;
  const base = measured ? measuredHeight : fallback;
  // Add the estimate only when the bar is on screen but neither the
  // measurement nor the fallback accounts for it.
  if (grudgeVisible && !(measured && measuredWithGrudge)) {
    return base + GRUDGE_BAR_ESTIMATE;
  }
  return base;
}
