/**
 * Adaptive quality state machine for the chroma-key draw loop.
 *
 * The logic lives here (server-importable TypeScript) so it can be unit-tested
 * independently of the browser environment.  The HTML viewer page inlines the
 * exported constants as JSON so the client-side script stays in sync without
 * any build step.
 */

export interface QualityTier {
  /** Maximum canvas width in pixels. */
  maxW: number;
  /** Minimum milliseconds that must elapse between draws (1000/fps). */
  frameMs: number;
}

/** Three quality tiers, ordered from best (0) to lowest (2). */
export const QUALITY: readonly QualityTier[] = [
  { maxW: 360, frameMs: 1000 / 24 }, // tier 0 — full quality, 24 fps
  { maxW: 240, frameMs: 1000 / 15 }, // tier 1 — half-res, 15 fps
  { maxW: 180, frameMs: 1000 / 10 }, // tier 2 — quarter-res, 10 fps
];

/** Consecutive over-budget frames required to step down one tier. */
export const SLOW_TRIGGER = 6;

/** Consecutive under-budget frames required to recover one tier. */
export const FAST_TRIGGER = 60;

export interface AdaptiveQualityState {
  qLevel: number;
  maxW: number;
  frameMs: number;
}

/**
 * Creates a self-contained adaptive quality controller.
 *
 * Call `onFrame(elapsed)` after each draw, where `elapsed` is the actual
 * pixel-work time in milliseconds.  The controller updates `state` in-place
 * so callers can read `state.qLevel / maxW / frameMs` at any time.
 */
export function createAdaptiveQualityController(): {
  state: AdaptiveQualityState;
  onFrame: (elapsed: number) => void;
} {
  let qLevel = 0;
  let slowStreak = 0;
  let fastStreak = 0;

  const state: AdaptiveQualityState = {
    qLevel: 0,
    maxW: QUALITY[0].maxW,
    frameMs: QUALITY[0].frameMs,
  };

  function onFrame(elapsed: number): void {
    if (elapsed > state.frameMs) {
      slowStreak++;
      fastStreak = 0;
      if (slowStreak >= SLOW_TRIGGER && qLevel < QUALITY.length - 1) {
        qLevel++;
        state.qLevel = qLevel;
        state.maxW = QUALITY[qLevel].maxW;
        state.frameMs = QUALITY[qLevel].frameMs;
        slowStreak = 0;
      }
    } else {
      fastStreak++;
      slowStreak = 0;
      if (fastStreak >= FAST_TRIGGER && qLevel > 0) {
        qLevel--;
        state.qLevel = qLevel;
        state.maxW = QUALITY[qLevel].maxW;
        state.frameMs = QUALITY[qLevel].frameMs;
        fastStreak = 0;
      }
    }
  }

  return { state, onFrame };
}

/**
 * Canonical source of the frame-rate throttle gate that is inlined verbatim
 * into the viewer page.
 *
 * The viewer page embeds this string directly (see `viewer-html.ts`); the test
 * suite imports it and evals it to verify that the production guard and the
 * TypeScript implementation never drift apart.
 *
 * The emitted code expects a `dynFrameMs` variable to be in scope — provided
 * by the surrounding draw-loop closure in the viewer page.
 */
export const THROTTLE_GATE_SOURCE =
  "let throttleLast = 0;\n" +
  "function throttleShouldDraw(now) {\n" +
  "  if (now - throttleLast < dynFrameMs) return false;\n" +
  "  throttleLast = now;\n" +
  "  return true;\n" +
  "}";

/**
 * Canonical source of the per-pixel chroma-key routine that is inlined
 * verbatim into the viewer page.
 *
 * The viewer page embeds this string directly (see `viewer-html.ts`); the test
 * suite imports it and evals it to verify that the production keying loop and
 * the TypeScript implementation (`applyChromaKey` below) never drift apart.
 *
 * `chromaKeyFrame(d, gThresh, gRatio)` mutates the RGBA byte array `d`
 * in-place: green-dominant pixels become fully transparent; near-green edge
 * pixels get their green channel clamped to soften spill.
 */
export const CHROMA_KEY_SOURCE =
  "function chromaKeyFrame(d, gThresh, gRatio) {\n" +
  "  for (let i = 0; i < d.length; i += 4) {\n" +
  "    const r = d[i], g = d[i + 1], b = d[i + 2];\n" +
  "    // green-dominant pixel -> transparent (black page shows through)\n" +
  "    if (g > gThresh && g > r * gRatio && g > b * gRatio) {\n" +
  "      d[i + 3] = 0;\n" +
  "    } else if (g > r && g > b) {\n" +
  "      // soften green spill on edges\n" +
  "      d[i + 1] = Math.max(r, b);\n" +
  "    }\n" +
  "  }\n" +
  "}";

/**
 * Canonical source of the adaptive quality step-down/recovery state machine
 * that is inlined verbatim into the viewer page.
 *
 * The viewer page embeds this string directly (see `viewer-html.ts`); the test
 * suite imports it and evals it to verify that the inline browser logic and
 * `createAdaptiveQualityController` never drift apart.
 *
 * The emitted code expects the following identifiers to be in scope, provided
 * by the surrounding draw-loop closure in the viewer page:
 *  - `dynFrameMs`   — current tier frame budget in ms
 *  - `qLevel`       — current tier index
 *  - `SLOW_TRIGGER` / `FAST_TRIGGER` — streak thresholds
 *  - `QUALITY`      — the tier table
 *  - `setQLevel(n)` — applies a tier change (updates qLevel/dynMaxW/dynFrameMs/badge)
 */
export const STEP_DOWN_SOURCE =
  "let slowStreak = 0;\n" +
  "let fastStreak = 0;\n" +
  "function adaptOnFrame(elapsed) {\n" +
  "  if (elapsed > dynFrameMs) {\n" +
  "    slowStreak++;\n" +
  "    fastStreak = 0;\n" +
  "    if (slowStreak >= SLOW_TRIGGER && qLevel < QUALITY.length - 1) {\n" +
  "      setQLevel(qLevel + 1);\n" +
  "      slowStreak = 0;\n" +
  "    }\n" +
  "  } else {\n" +
  "    fastStreak++;\n" +
  "    slowStreak = 0;\n" +
  "    if (fastStreak >= FAST_TRIGGER && qLevel > 0) {\n" +
  "      setQLevel(qLevel - 1);\n" +
  "      fastStreak = 0;\n" +
  "    }\n" +
  "  }\n" +
  "}";

/**
 * Creates a stateful frame-rate throttle gate for a draw loop.
 *
 * Call `shouldDraw(now)` at the top of each animation frame before doing any
 * pixel work.  Returns `true` (and records `now` as the new baseline) when
 * enough time has elapsed since the last accepted frame; returns `false`
 * immediately when called too soon so the caller can skip work.
 *
 * `getFrameMs()` is called on every invocation so the gate automatically
 * adapts after a quality-tier step-down without needing to be recreated.
 *
 * **Important**: the browser-side draw loop inlines `THROTTLE_GATE_SOURCE`
 * (exported above) verbatim.  When changing this function, change that
 * constant in lockstep — `viewer-html.ts` uses the constant, so a mismatch
 * is caught by the test that evals `THROTTLE_GATE_SOURCE` and compares its
 * behaviour to this function.
 */
export function createThrottleGate(getFrameMs: () => number): {
  shouldDraw: (now: number) => boolean;
} {
  let last = 0;
  return {
    shouldDraw(now: number): boolean {
      if (now - last < getFrameMs()) return false;
      last = now;
      return true;
    },
  };
}

/**
 * TypeScript reference implementation of the chroma-key pixel formula.
 *
 * Mutates `d` (RGBA byte array, 4 bytes per pixel) in-place, exactly like the
 * browser-side `chromaKeyFrame` emitted from `CHROMA_KEY_SOURCE`.
 *
 * **Important**: the viewer page inlines `CHROMA_KEY_SOURCE` (exported above)
 * verbatim.  When changing this function, change that constant in lockstep —
 * a mismatch is caught by the test that evals `CHROMA_KEY_SOURCE` and
 * compares its behaviour to this function.
 */
export function applyChromaKey(
  d: Uint8ClampedArray | number[],
  gThresh: number,
  gRatio: number,
): void {
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i],
      g = d[i + 1],
      b = d[i + 2];
    if (g > gThresh && g > r * gRatio && g > b * gRatio) {
      d[i + 3] = 0;
    } else if (g > r && g > b) {
      d[i + 1] = Math.max(r, b);
    }
  }
}
