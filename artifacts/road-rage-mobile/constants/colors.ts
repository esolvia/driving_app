/**
 * Road Rage — dark brutalist theme, synced from the sibling web artifact
 * (artifacts/driving-directions/src/index.css).
 */

const colors = {
  light: {
    // Legacy aliases
    text: '#fafafa',
    tint: '#ff2d00',

    // Core surfaces
    background: '#0a0a0a',
    foreground: '#fafafa',

    // Cards / elevated surfaces
    card: '#121212',
    cardForeground: '#fafafa',

    // Primary action color
    primary: '#ff2d00',
    primaryForeground: '#ffffff',

    // Secondary surfaces
    secondary: '#1f1f1f',
    secondaryForeground: '#e5e5e5',

    // Muted elements
    muted: '#1f1f1f',
    mutedForeground: '#8a8a8a',

    // Accent highlights
    accent: '#ff2d00',
    accentForeground: '#ffffff',

    // Destructive
    destructive: '#ef4444',
    destructiveForeground: '#ffffff',

    // Borders and inputs
    border: '#262626',
    input: '#1f1f1f',

    // ── Premium nav tokens (Waze-beating pass) ──────────────────────────
    // Signature route "tube": bright core over a darker outline stroke.
    route: '#ff4d1a',
    routeOutline: '#7a1600',
    routeTraversed: 'rgba(255,77,26,0.28)',
    routeAlt: 'rgba(116,128,145,0.75)',
    // Walking mode: classic dotted-blue pedestrian route (clearly not a car route)
    routeWalk: '#4a89f3',
    routeWalkTraversed: 'rgba(74,137,243,0.30)',
    // Live traffic bands on the route line (#google-parity)
    trafficSlow: '#ffb020',
    trafficJam: '#d21f3c',
    // Car puck halo
    puckHalo: 'rgba(255,45,0,0.22)',
  },

  // Hard-edged brutalism: no rounding (small value to avoid rendering glitches)
  radius: 2,

  // Premium design language — used by map chrome (HUD, sheets, controls).
  // The brutalist radius stays for legacy surfaces; new/refreshed surfaces
  // use these so everything floating over the map feels flagship-grade.
  radiusSm: 10,
  radiusMd: 14,
  radiusLg: 20,
  shadow: {
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 10,
  },
};

/**
 * Premium nav design language (task: 3D nav UI overhaul).
 *
 * The base brand stays dark-brutalist, but the driving chrome (HUD, sheets,
 * cards, map controls) uses one refined token set so nothing looks default:
 *  - radii: pill = fully round chips/pills; card = sheets/banners; ctl = buttons
 *  - shadowStrong/shadowSoft: consistent floating-element elevation
 *  - press states: scale ~0.97 or a translucent brand tint, never bare opacity
 */
export const ui = {
  radiusPill: 999,
  radiusCard: 20,
  radiusCtl: 14,
  radiusChip: 10,
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 20 },
  shadowStrong: {
    shadowColor: '#000',
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 6 },
    elevation: 12,
  },
  shadowSoft: {
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  pressTint: 'rgba(255,45,0,0.12)',
} as const;
export default colors;
