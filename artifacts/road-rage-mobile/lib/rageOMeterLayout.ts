/**
 * Pure layout helpers for RageOMeter panel sizing.
 *
 * Keeping the math here (no React-Native imports) means a plain Node test
 * runner can import and verify it without a UI environment.
 */

/**
 * Approximate height of the panel chrome that is NOT the event list:
 *   - Header row (title + close):  paddingTop 16 + paddingBottom 10 + text ~16 + border 1 = ~43
 *   - Score bar row:               paddingVertical 12*2 + bar 8 + border 1               = ~33
 *   - Footer text:                 paddingVertical 10*2 + text ~13 + border 1             = ~34
 *
 * We add a 10-px safety buffer to absorb rounding and font-scale differences.
 */
export const PANEL_CHROME_HEIGHT = 120; // px

/**
 * Text that can make the header, score row, and footer taller when the
 * operating system's Larger Text setting is enabled.
 */
const PANEL_CHROME_SCALABLE_TEXT_HEIGHT = 47; // px at fontScale 1

/**
 * Reserve enough non-list space for the panel at the current accessibility
 * font scale. The fixed baseline already includes a safety buffer; only the
 * text-dependent portion needs additional room as fonts grow.
 */
export function computePanelChromeHeight(fontScale = 1): number {
  const accessibleFontScale = Math.max(1, fontScale);
  return PANEL_CHROME_HEIGHT + Math.ceil(
    PANEL_CHROME_SCALABLE_TEXT_HEIGHT * (accessibleFontScale - 1),
  );
}

/** Fallback event-list cap when no panel height constraint is in effect. */
export const EVENT_LIST_DEFAULT_MAX_HEIGHT = 220; // px

/** Minimum event-list height — at least one row should be scrollable. */
export const EVENT_LIST_MIN_HEIGHT = 80; // px

/**
 * Compute the panel's maximum height given the available vertical space.
 *
 * @param screenHeight  Full device/window height in logical pixels.
 * @param topInset      Distance from top of screen to bottom of NavigationHUD.
 *                      When `undefined`, the panel floats centred and is
 *                      unconstrained (returns `undefined`).
 * @param bottomInset   Safe-area bottom inset (home indicator / chin).
 * @param keyboardHeight Height occupied by the visible software keyboard.
 *                       This is optional so callers without keyboard tracking
 *                       retain the existing layout behavior.
 * @returns             The `maxHeight` value to apply to the panel, or
 *                      `undefined` when no constraint is needed.
 */
export function computePanelMaxHeight(
  screenHeight: number,
  topInset: number | undefined,
  bottomInset: number,
  keyboardHeight = 0,
): number | undefined {
  if (topInset === undefined) return undefined;
  // 8 px backdrop paddingTop offset + 16 px breathing room at bottom
  return Math.max(
    200,
    screenHeight - topInset - 8 - bottomInset - keyboardHeight - 16,
  );
}

/**
 * Compute the `maxHeight` to apply to the event-list ScrollView so that the
 * panel footer is always visible within a constrained panel.
 *
 * @param panelMaxHeight  Result of `computePanelMaxHeight`; pass `undefined`
 *                        when the panel is unconstrained.
 * @param chromeHeight    Non-list panel height, including any additional
 *                        accessibility-font-scale allowance.
 * @returns               A concrete pixel value to use as `maxHeight` on the
 *                        ScrollView.
 */
export function computeEventListMaxHeight(
  panelMaxHeight: number | undefined,
  chromeHeight = PANEL_CHROME_HEIGHT,
): number {
  if (panelMaxHeight === undefined) return EVENT_LIST_DEFAULT_MAX_HEIGHT;
  // On exceptionally short screens, preserving the footer takes priority over
  // the preferred one-row minimum. A zero-height ScrollView can still scroll
  // once the panel has more room, while an overflowing footer cannot be seen.
  return Math.max(0, panelMaxHeight - chromeHeight);
}
