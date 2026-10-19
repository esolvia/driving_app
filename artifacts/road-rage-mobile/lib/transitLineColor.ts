/**
 * transitLineColor — helpers for tinting transit line badges with the
 * agency's official line color (Google transitLine.color passthrough).
 *
 * Contrast decisions use WCAG relative luminance and contrast ratios so
 * "readable" is measured, not guessed.
 *
 * Pure functions, no app imports (keeps test bundling simple).
 */

/** Fallbacks used when the line has no color or it fails to parse. */
export const TRANSIT_FALLBACK_BG = 'rgba(255,45,0,0.12)';
export const TRANSIT_FALLBACK_FG = '#ff2d00';

/** Minimum contrast for small line-name text (WCAG AA normal text). */
export const TEXT_CONTRAST_MIN = 4.5;

/** Parse "#rgb" / "#rrggbb" (hash optional) into [r,g,b] or null when invalid. */
export function parseHexColor(color?: string | null): [number, number, number] | null {
  if (!color) return null;
  const hex = color.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    return [
      parseInt(hex[0] + hex[0], 16),
      parseInt(hex[1] + hex[1], 16),
      parseInt(hex[2] + hex[2], 16),
    ];
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return [
      parseInt(hex.slice(0, 2), 16),
      parseInt(hex.slice(2, 4), 16),
      parseInt(hex.slice(4, 6), 16),
    ];
  }
  return null;
}

/** WCAG relative luminance (sRGB-linearized), 0..1. */
export function relativeLuminance([r, g, b]: [number, number, number]): number {
  const lin = (v: number) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio between two colors, 1..21. */
export function contrastRatio(a: [number, number, number], b: [number, number, number]): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

const WHITE: [number, number, number] = [255, 255, 255];
const DARK: [number, number, number] = [17, 17, 17]; // #111111

function normalizeHex(color: string): string {
  const hex = color.trim();
  return hex.startsWith('#') ? hex : `#${hex}`;
}

/**
 * Colors for the line badge: bg = the official line color, fg = whichever of
 * white/#111111 has the higher contrast ratio against it. Falls back to the
 * app's default badge styling when the color is missing/unparseable.
 */
export function transitBadgeColors(color?: string | null): { bg: string; fg: string } {
  const rgb = parseHexColor(color);
  if (!rgb) return { bg: TRANSIT_FALLBACK_BG, fg: TRANSIT_FALLBACK_FG };
  const fg = contrastRatio(rgb, WHITE) >= contrastRatio(rgb, DARK) ? '#ffffff' : '#111111';
  return { bg: normalizeHex(color!), fg };
}

/**
 * Color for the line-name text drawn on one of the app's dark surfaces.
 * Keeps the official line color only when it meets WCAG AA contrast (4.5:1)
 * against the actual surface; otherwise returns `fallback`.
 *
 * @param surface hex of the surface the text sits on (defaults to the app
 *                background #0a0a0a; pass the card color for the sheet).
 */
export function transitLineTextColor(
  color: string | null | undefined,
  fallback: string,
  surface: string = '#0a0a0a',
): string {
  const rgb = parseHexColor(color);
  if (!rgb) return fallback;
  const surfaceRgb = parseHexColor(surface) ?? [10, 10, 10];
  return contrastRatio(rgb, surfaceRgb) >= TEXT_CONTRAST_MIN ? normalizeHex(color!) : fallback;
}
