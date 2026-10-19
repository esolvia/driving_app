/**
 * Grudge-level persistence helpers.
 *
 * Extracted as pure functions so tests can verify the full round-trip
 * (raw AsyncStorage value → clamped grudge number) without needing a live
 * React component.
 */

/** AsyncStorage key under which the grudge level is persisted. */
export const GRUDGE_KEY = 'roadrage.grudge.v1';

/** Minimum and maximum grudge level values. */
export const GRUDGE_MIN = 0;
export const GRUDGE_MAX = 5;

/**
 * Parse and clamp a raw AsyncStorage string into a valid grudge level.
 *
 * Rules:
 * - null (no stored record) → 0
 * - Non-numeric / NaN string → 0 (never throws)
 * - Valid number → clamped to [0, 5]
 *
 * This mirrors the logic in RageContext's mount effect so tests can verify
 * the round-trip without rendering a component.
 */
export function parseGrudgeRaw(raw: string | null): number {
  if (raw === null) return 0;
  const n = parseInt(raw, 10);
  if (isNaN(n)) return 0;
  return Math.max(GRUDGE_MIN, Math.min(GRUDGE_MAX, n));
}

/**
 * Clamp a grudge level number to the valid range [0, 5], rounding to the
 * nearest integer. Used by setGrudgeLevel before writing to AsyncStorage.
 */
export function clampGrudgeLevel(level: number): number {
  return Math.max(GRUDGE_MIN, Math.min(GRUDGE_MAX, Math.round(level)));
}

/**
 * Map a grudge level to the status-strip badge emoji tier:
 *   0–1 → 😒 (no grudge / low)
 *   2–3 → 😠 (angry)
 *   4–5 → 🔥 (max hostility)
 * Used by GrudgeBar for the header icon. Keep the thresholds here — the UI
 * must not duplicate this ternary inline.
 */
export function grudgeBadgeEmoji(level: number): string {
  return level >= 4 ? '🔥' : level >= 2 ? '😠' : '😒';
}

// ─── Gate greeting context construction ──────────────────────────────────────

/**
 * Build the grudge-aware context string sent to the quip API for the gate
 * greeting.
 *
 * @param grudgeLevel  Current grudge level (0–5).
 * @param baseContext  The base greeting prompt (already incorporates the
 *                     random greeting angle chosen in gate.tsx).
 * @returns The full context string: the grudge prefix prepended to baseContext
 *          when grudgeLevel >= 3, or baseContext unchanged for lower levels.
 *
 * Mirrors gate.tsx lines 139–147 exactly. Any change to the threshold or
 * prefix text must be made here and will immediately surface in the test suite.
 */
export function buildGateGreetingContext(grudgeLevel: number, baseContext: string): string {
  const grudgePrefix =
    grudgeLevel >= 5
      ? `CRITICAL: This driver has reached GRUDGE LEVEL ${grudgeLevel}/5 — the absolute maximum. Your very first sentence MUST literally say "grudge level ${grudgeLevel}/5" or "grudge level ${grudgeLevel}" somewhere in it. Then go nuclear about everything you have suffered. You have not forgiven a single thing. Make it personal and unhinged. `
      : grudgeLevel >= 4
        ? `IMPORTANT: This driver has a GRUDGE LEVEL of ${grudgeLevel}/5. Your very first sentence MUST include the phrase "grudge level ${grudgeLevel}/5" or "grudge level ${grudgeLevel}". Then reference the long, painful history you have endured together. You've been waiting for them. `
        : grudgeLevel >= 3
          ? `IMPORTANT: This returning driver has a GRUDGE LEVEL of ${grudgeLevel}/5. Your very first sentence MUST include the phrase "grudge level ${grudgeLevel}/5" or "grudge level ${grudgeLevel}". Then acknowledge you remember them and have not forgotten or forgiven last time. `
          : '';
  return grudgePrefix ? `${grudgePrefix}\n\n${baseContext}` : baseContext;
}

/**
 * Build the grudge-aware fallback greeting line used when the quip API fails.
 *
 * @param grudgeLevel        Current grudge level (0–5).
 * @param rageLevelFallback  Generic fallback quip for non-grudge situations
 *                           (e.g. the result of getFallbackQuip('idle', rageLevel)).
 * @returns A grudge-specific line for levels >= 3, or rageLevelFallback otherwise.
 *
 * Mirrors gate.tsx lines 160–168 exactly.
 */
export function buildGateGreetingFallback(grudgeLevel: number, rageLevelFallback: string): string {
  if (grudgeLevel >= 5) {
    return `Grudge level ${grudgeLevel}/5. You came back. You actually came back. I have been sitting here marinating in everything you put me through, and you have the nerve to show up again.`;
  } else if (grudgeLevel >= 4) {
    return `Grudge level ${grudgeLevel}/5. Oh, look who decided to return. I haven't forgotten a single wrong turn, a single missed exit. Not one.`;
  } else if (grudgeLevel >= 3) {
    return `Grudge level ${grudgeLevel}/5. You're back. I remember you. I remember everything.`;
  }
  return rageLevelFallback;
}
