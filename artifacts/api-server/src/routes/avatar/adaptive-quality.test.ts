import { describe, it, expect } from "vitest";
import {
  createAdaptiveQualityController,
  createThrottleGate,
  QUALITY,
  SLOW_TRIGGER,
  FAST_TRIGGER,
  THROTTLE_GATE_SOURCE,
  STEP_DOWN_SOURCE,
  CHROMA_KEY_SOURCE,
  applyChromaKey,
} from "./adaptive-quality.js";
import { renderViewerHtml } from "./viewer-html.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Feed `count` frames whose elapsed time is `elapsed` ms into the controller. */
function feedFrames(
  onFrame: (elapsed: number) => void,
  count: number,
  elapsed: number,
): void {
  for (let i = 0; i < count; i++) onFrame(elapsed);
}

/** An elapsed time that is definitely over-budget for the given tier. */
function overBudget(tier: number): number {
  return QUALITY[tier].frameMs + 1;
}

/** An elapsed time that is definitely under-budget for the given tier. */
function underBudget(tier: number): number {
  return QUALITY[tier].frameMs - 1;
}

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

describe("createAdaptiveQualityController — initial state", () => {
  it("starts at tier 0 with full-quality settings", () => {
    const { state } = createAdaptiveQualityController();
    expect(state.qLevel).toBe(0);
    expect(state.maxW).toBe(QUALITY[0].maxW);
    expect(state.frameMs).toBe(QUALITY[0].frameMs);
  });
});

// ---------------------------------------------------------------------------
// Step-down (slow path)
// ---------------------------------------------------------------------------

describe("step-down: SLOW_TRIGGER consecutive over-budget frames", () => {
  it("does NOT step down before SLOW_TRIGGER frames", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, SLOW_TRIGGER - 1, overBudget(0));
    expect(state.qLevel).toBe(0);
    expect(state.maxW).toBe(QUALITY[0].maxW);
  });

  it("steps down to tier 1 on the SLOW_TRIGGER-th over-budget frame", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    expect(state.qLevel).toBe(1);
    expect(state.maxW).toBe(QUALITY[1].maxW);
    expect(state.frameMs).toBe(QUALITY[1].frameMs);
  });

  it("maxW is smaller after stepping down (less work per frame)", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    expect(state.maxW).toBeLessThan(QUALITY[0].maxW);
  });

  it("frameMs is larger after stepping down (lower frame rate)", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    expect(state.frameMs).toBeGreaterThan(QUALITY[0].frameMs);
  });

  it("steps down twice (tier 0 → 1 → 2) under sustained pressure", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // First step-down: tier 0 → 1
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    expect(state.qLevel).toBe(1);
    // Second step-down: tier 1 → 2
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(1));
    expect(state.qLevel).toBe(2);
    expect(state.maxW).toBe(QUALITY[2].maxW);
    expect(state.frameMs).toBe(QUALITY[2].frameMs);
  });

  it("does not step below the lowest tier (tier 2)", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // Drive all the way to tier 2
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(1));
    // Keep hammering — should stay at tier 2
    feedFrames(onFrame, SLOW_TRIGGER * 3, overBudget(2));
    expect(state.qLevel).toBe(2);
  });

  it("resets the slow streak counter after a step-down", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // First step-down
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    expect(state.qLevel).toBe(1);
    // Only SLOW_TRIGGER - 1 more slow frames — must NOT step down again yet
    feedFrames(onFrame, SLOW_TRIGGER - 1, overBudget(1));
    expect(state.qLevel).toBe(1);
  });

  it("resets the fast streak when a slow frame arrives", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // Accumulate fast frames (not enough to recover from tier 0 — already there)
    feedFrames(onFrame, FAST_TRIGGER - 1, underBudget(0));
    expect(state.qLevel).toBe(0);
    // One slow frame — fast streak cleared, slow streak starts at 1
    onFrame(overBudget(0));
    // SLOW_TRIGGER - 2 more slow frames brings streak to SLOW_TRIGGER - 1
    // (one short of firing) — proving the streak is fresh, not accumulated
    feedFrames(onFrame, SLOW_TRIGGER - 2, overBudget(0));
    expect(state.qLevel).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Recovery (fast path)
// ---------------------------------------------------------------------------

describe("recovery: FAST_TRIGGER consecutive under-budget frames", () => {
  it("does NOT recover before FAST_TRIGGER fast frames", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // Get to tier 1 first
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    expect(state.qLevel).toBe(1);
    // One short of the recovery threshold
    feedFrames(onFrame, FAST_TRIGGER - 1, underBudget(1));
    expect(state.qLevel).toBe(1);
  });

  it("recovers to tier 0 after FAST_TRIGGER under-budget frames at tier 1", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    expect(state.qLevel).toBe(1);
    feedFrames(onFrame, FAST_TRIGGER, underBudget(1));
    expect(state.qLevel).toBe(0);
    expect(state.maxW).toBe(QUALITY[0].maxW);
    expect(state.frameMs).toBe(QUALITY[0].frameMs);
  });

  it("recovers one tier at a time (tier 2 → 1 → 0)", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // Drive to tier 2
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(1));
    expect(state.qLevel).toBe(2);
    // First recovery: tier 2 → 1
    feedFrames(onFrame, FAST_TRIGGER, underBudget(2));
    expect(state.qLevel).toBe(1);
    // Second recovery: tier 1 → 0
    feedFrames(onFrame, FAST_TRIGGER, underBudget(1));
    expect(state.qLevel).toBe(0);
  });

  it("does not recover above tier 0", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // Already at tier 0; flood with fast frames
    feedFrames(onFrame, FAST_TRIGGER * 3, underBudget(0));
    expect(state.qLevel).toBe(0);
  });

  it("resets the fast streak counter after a recovery step", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(0));
    feedFrames(onFrame, SLOW_TRIGGER, overBudget(1));
    expect(state.qLevel).toBe(2);
    // First recovery
    feedFrames(onFrame, FAST_TRIGGER, underBudget(2));
    expect(state.qLevel).toBe(1);
    // Only FAST_TRIGGER - 1 more: should NOT recover again yet
    feedFrames(onFrame, FAST_TRIGGER - 1, underBudget(1));
    expect(state.qLevel).toBe(1);
  });

  it("resets the slow streak when a fast frame arrives", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // Accumulate SLOW_TRIGGER - 1 slow frames
    feedFrames(onFrame, SLOW_TRIGGER - 1, overBudget(0));
    // One fast frame — slow streak must be cleared
    onFrame(underBudget(0));
    // SLOW_TRIGGER - 1 more slow: should NOT step down (streak was reset)
    feedFrames(onFrame, SLOW_TRIGGER - 1, overBudget(0));
    expect(state.qLevel).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Boundary: exactly at frameMs (not over-budget)
// ---------------------------------------------------------------------------

describe("boundary: elapsed === frameMs is treated as under-budget", () => {
  it("exactly at frameMs counts as a fast frame (no step-down)", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    const exactBudget = QUALITY[0].frameMs;
    feedFrames(onFrame, SLOW_TRIGGER, exactBudget);
    expect(state.qLevel).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Frame-rate throttle gate  (exercises the exported createThrottleGate)
// ---------------------------------------------------------------------------

/**
 * Drive `gate.shouldDraw` with the given timestamps and return the number of
 * calls that returned true (i.e. did pixel work).  This exercises the real
 * exported production function — the same one that the browser-side draw loop
 * in liveavatar.ts documents as its canonical implementation.
 */
function countDraws(timestamps: number[], getFrameMs: () => number): number {
  const gate = createThrottleGate(getFrameMs);
  let count = 0;
  for (const now of timestamps) {
    if (gate.shouldDraw(now)) count++;
  }
  return count;
}

describe("frame-rate throttle gate (createThrottleGate)", () => {
  it("suppresses pixel work when called far faster than dynFrameMs", () => {
    // Tier 0: 24 fps → frameMs ≈ 41.67 ms.
    // Simulate 1 000 rAF calls spaced 1 ms apart (≈ 1 000 fps).
    const frameMs = QUALITY[0].frameMs;
    const timestamps = Array.from({ length: 1000 }, (_, i) => i + 1);
    const drawCount = countDraws(timestamps, () => frameMs);
    // Over 1 000 ms at 24 fps we expect ~24 draws, never 1 000.
    const maxExpected = Math.ceil(1000 / frameMs) + 1; // small tolerance
    expect(drawCount).toBeLessThanOrEqual(maxExpected);
    // Must still draw at least once — the guard does not block forever.
    expect(drawCount).toBeGreaterThan(0);
  });

  it("allows every call through when each step is strictly greater than dynFrameMs", () => {
    // Math.ceil(frameMs) produces an integer step that is always > the
    // fractional frameMs, avoiding IEEE 754 accumulation errors that arise
    // when multiplying a non-integer by increasing indices.
    const frameMs = QUALITY[0].frameMs;
    const step = Math.ceil(frameMs); // 42 ms > 41.67 ms — safely clears the gate
    const callCount = 24;
    const timestamps = Array.from({ length: callCount }, (_, i) => (i + 1) * step);
    const drawCount = countDraws(timestamps, () => frameMs);
    expect(drawCount).toBe(callCount);
  });

  it("uses the new (slower) frameMs after a step-down, not the original tier-0 rate", () => {
    // After stepping down to tier 1, the gate reads tier-1's wider frameMs
    // (≈ 66.7 ms).  Calls at the tier-0 cadence (42 ms apart) that all cleared
    // the tier-0 gate must now be mostly throttled.
    const tier0FrameMs = QUALITY[0].frameMs;
    const tier1FrameMs = QUALITY[1].frameMs;
    const step = Math.ceil(tier0FrameMs); // 42 ms — safely > tier-0's 41.67 ms
    const callCount = 20;
    const timestamps = Array.from({ length: callCount }, (_, i) => (i + 1) * step);

    // Baseline: at tier-0 cadence, every call clears the tier-0 gate.
    const drawsAtTier0 = countDraws(timestamps, () => tier0FrameMs);
    expect(drawsAtTier0).toBe(callCount);

    // After step-down: the gate uses tier-1's larger budget; fewer calls pass.
    const drawsAtTier1 = countDraws(timestamps, () => tier1FrameMs);
    expect(drawsAtTier1).toBeLessThan(callCount);
    // Must still draw at least once over the full window.
    expect(drawsAtTier1).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Throttle gate — viewer HTML coupling
// ---------------------------------------------------------------------------

describe("throttle gate — viewer HTML coupling", () => {
  it("renderViewerHtml embeds THROTTLE_GATE_SOURCE verbatim", () => {
    // If someone edits the inline JS in viewer-html.ts without updating
    // THROTTLE_GATE_SOURCE, or vice-versa, this test fails immediately.
    const html = renderViewerHtml({ url: "ws://test", token: "tok", avatarId: "av1" });
    expect(html).toContain(THROTTLE_GATE_SOURCE);
  });

  it("the canonical source behaves identically to createThrottleGate at a fixed frameMs", () => {
    // eval THROTTLE_GATE_SOURCE in a controlled scope where dynFrameMs is a
    // parameter, then compare its output to createThrottleGate frame-by-frame.
    const frameMs = QUALITY[0].frameMs;
    // new Function creates a fresh scope; dynFrameMs is passed as a parameter
    // so the closure inside THROTTLE_GATE_SOURCE reads it correctly.
    // eslint-disable-next-line no-new-func
    const makeGate = new Function(
      "dynFrameMs",
      `${THROTTLE_GATE_SOURCE}\nreturn throttleShouldDraw;`,
    ) as (dynFrameMs: number) => (now: number) => boolean;
    const inlineShouldDraw = makeGate(frameMs);
    const tsGate = createThrottleGate(() => frameMs);

    // Drive both gates with the same timestamps and assert identical results.
    const timestamps = [
      0,
      frameMs * 0.5,
      frameMs - 1,
      frameMs + 1,
      frameMs * 2 + 1,
      frameMs * 3,
      frameMs * 3 + frameMs + 1,
    ];
    for (const ts of timestamps) {
      const expected = tsGate.shouldDraw(ts);
      const actual = inlineShouldDraw(ts);
      expect(actual).toBe(expected);
    }
  });
});

// ---------------------------------------------------------------------------
// Adaptive quality step-down — viewer HTML coupling
// ---------------------------------------------------------------------------

/**
 * Build a runnable controller from STEP_DOWN_SOURCE by evaluating it inside a
 * scope that provides the same identifiers the viewer draw-loop closure does
 * (dynFrameMs, qLevel, QUALITY, SLOW_TRIGGER, FAST_TRIGGER, setQLevel).
 */
function makeInlineController(): {
  onFrame: (elapsed: number) => void;
  getState: () => { qLevel: number; maxW: number; frameMs: number };
} {
  // eslint-disable-next-line no-new-func
  const factory = new Function(
    "QUALITY",
    "SLOW_TRIGGER",
    "FAST_TRIGGER",
    `
    let qLevel = 0;
    let dynMaxW = QUALITY[0].maxW;
    let dynFrameMs = QUALITY[0].frameMs;
    function setQLevel(n) {
      qLevel = n;
      dynMaxW = QUALITY[n].maxW;
      dynFrameMs = QUALITY[n].frameMs;
    }
    ${STEP_DOWN_SOURCE}
    return {
      onFrame: adaptOnFrame,
      getState: () => ({ qLevel, maxW: dynMaxW, frameMs: dynFrameMs }),
    };
    `,
  ) as (
    q: typeof QUALITY,
    s: number,
    f: number,
  ) => {
    onFrame: (elapsed: number) => void;
    getState: () => { qLevel: number; maxW: number; frameMs: number };
  };
  return factory(QUALITY, SLOW_TRIGGER, FAST_TRIGGER);
}

describe("adaptive quality step-down — viewer HTML coupling", () => {
  it("renderViewerHtml embeds STEP_DOWN_SOURCE verbatim", () => {
    const html = renderViewerHtml({ url: "ws://test", token: "tok", avatarId: "av1" });
    expect(html).toContain(STEP_DOWN_SOURCE);
  });

  it("the canonical source produces identical tier transitions to createAdaptiveQualityController", () => {
    const inline = makeInlineController();
    const ts = createAdaptiveQualityController();

    // A frame sequence that exercises step-down, streak resets, the tier-2
    // floor, recovery, and the tier-0 ceiling.
    const sequence: number[] = [
      // Almost step down, then a fast frame resets the streak.
      ...Array(SLOW_TRIGGER - 1).fill(overBudget(0)),
      underBudget(0),
      // Full step-down to tier 1, then tier 2.
      ...Array(SLOW_TRIGGER).fill(overBudget(0)),
      ...Array(SLOW_TRIGGER).fill(overBudget(1)),
      // Hammer at the floor.
      ...Array(SLOW_TRIGGER * 2).fill(overBudget(2)),
      // Almost recover, then a slow frame resets the fast streak.
      ...Array(FAST_TRIGGER - 1).fill(underBudget(2)),
      overBudget(2),
      // Recover tier 2 → 1 → 0.
      ...Array(FAST_TRIGGER).fill(underBudget(2)),
      ...Array(FAST_TRIGGER).fill(underBudget(1)),
      // Push past the ceiling.
      ...Array(FAST_TRIGGER * 2).fill(underBudget(0)),
      // Exactly-at-budget boundary frames.
      ...Array(SLOW_TRIGGER).fill(QUALITY[0].frameMs),
    ];

    for (const elapsed of sequence) {
      inline.onFrame(elapsed);
      ts.onFrame(elapsed);
      const inlineState = inline.getState();
      expect(inlineState.qLevel).toBe(ts.state.qLevel);
      expect(inlineState.maxW).toBe(ts.state.maxW);
      expect(inlineState.frameMs).toBe(ts.state.frameMs);
    }
    // Sanity: the sequence actually visited the lowest tier at some point —
    // verified implicitly by parity above; final state must be tier 0.
    expect(ts.state.qLevel).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Chroma-key pixel formula
// ---------------------------------------------------------------------------

/** Build a one-pixel RGBA array. */
function pixel(r: number, g: number, b: number, a = 255): number[] {
  return [r, g, b, a];
}

// Default calibration used by the viewer (thresh=90, ratio=1.35).
const G_THRESH = 90;
const G_RATIO = 1.35;

describe("chroma-key pixel formula (applyChromaKey)", () => {
  it("makes a pure green-screen pixel fully transparent", () => {
    const d = pixel(30, 200, 40);
    applyChromaKey(d, G_THRESH, G_RATIO);
    expect(d[3]).toBe(0);
  });

  it("leaves a non-green pixel fully opaque and unchanged", () => {
    const d = pixel(200, 50, 60);
    applyChromaKey(d, G_THRESH, G_RATIO);
    expect(d).toEqual([200, 50, 60, 255]);
  });

  it("keeps a bright but non-dominant green opaque (g <= r * ratio)", () => {
    // g=150 > thresh, but r=120 → r*1.35 = 162 > 150 → NOT keyed out.
    const d = pixel(120, 150, 40);
    applyChromaKey(d, G_THRESH, G_RATIO);
    expect(d[3]).toBe(255);
  });

  it("keeps a dark green pixel opaque (g <= thresh)", () => {
    // Green-dominant but under the threshold — shadows must survive.
    const d = pixel(20, 80, 20);
    applyChromaKey(d, G_THRESH, G_RATIO);
    expect(d[3]).toBe(255);
  });

  it("requires green dominance over BOTH red and blue channels", () => {
    // g beats r*ratio but not b*ratio → must stay opaque.
    const d = pixel(40, 150, 140);
    applyChromaKey(d, G_THRESH, G_RATIO);
    expect(d[3]).toBe(255);
  });

  it("softens green spill on edge pixels (g clamped to max(r, b))", () => {
    // Green-leaning but not keyed out: g > r && g > b, not green-dominant enough.
    const d = pixel(120, 150, 100);
    applyChromaKey(d, G_THRESH, G_RATIO);
    expect(d[3]).toBe(255);
    expect(d[1]).toBe(120); // green channel clamped to max(r, b)
  });

  it("processes multiple pixels independently", () => {
    const d = [...pixel(30, 200, 40), ...pixel(200, 50, 60)];
    applyChromaKey(d, G_THRESH, G_RATIO);
    expect(d[3]).toBe(0); // first pixel keyed out
    expect(d[7]).toBe(255); // second pixel untouched
  });

  it("works on a real Uint8ClampedArray like the canvas provides", () => {
    const d = new Uint8ClampedArray([30, 200, 40, 255]);
    applyChromaKey(d, G_THRESH, G_RATIO);
    expect(d[3]).toBe(0);
  });
});

describe("chroma-key — viewer HTML coupling", () => {
  it("renderViewerHtml embeds CHROMA_KEY_SOURCE verbatim", () => {
    // If someone edits the inline keying loop in viewer-html.ts without
    // updating CHROMA_KEY_SOURCE, or vice-versa, this fails immediately.
    const html = renderViewerHtml({ url: "ws://test", token: "tok", avatarId: "av1" });
    expect(html).toContain(CHROMA_KEY_SOURCE);
    // The draw loop must actually call the canonical function.
    expect(html).toContain("chromaKeyFrame(d, gThresh, gRatio);");
  });

  it("the canonical source behaves identically to applyChromaKey", () => {
    // eslint-disable-next-line no-new-func
    const makeFrame = new Function(
      `${CHROMA_KEY_SOURCE}\nreturn chromaKeyFrame;`,
    )() as (d: number[], gThresh: number, gRatio: number) => void;

    const samples: number[][] = [
      pixel(30, 200, 40), // pure green screen → transparent
      pixel(200, 50, 60), // red-ish → untouched
      pixel(120, 150, 100), // spill edge → green clamped
      pixel(20, 80, 20), // dark green → under thresh, opaque
      pixel(40, 150, 140), // blue veto → opaque
      pixel(0, 255, 0), // max green → transparent
      pixel(255, 255, 255), // white → opaque
    ];
    for (const sample of samples) {
      const inlineD = [...sample];
      const tsD = [...sample];
      makeFrame(inlineD, G_THRESH, G_RATIO);
      applyChromaKey(tsD, G_THRESH, G_RATIO);
      expect(inlineD).toEqual(tsD);
    }
  });

  it("respects custom threshold/ratio values (slider calibration)", () => {
    // With a very high threshold nothing is keyed out…
    const d1 = pixel(30, 200, 40);
    applyChromaKey(d1, 250, G_RATIO);
    expect(d1[3]).toBe(255);
    // …with a permissive threshold+ratio the same pixel is keyed out.
    const d2 = pixel(30, 200, 40);
    applyChromaKey(d2, 10, 1.0);
    expect(d2[3]).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Constants sanity checks
// ---------------------------------------------------------------------------

describe("exported constants", () => {
  it("QUALITY has 3 tiers", () => {
    expect(QUALITY).toHaveLength(3);
  });

  it("each tier has smaller maxW than the previous", () => {
    for (let i = 1; i < QUALITY.length; i++) {
      expect(QUALITY[i].maxW).toBeLessThan(QUALITY[i - 1].maxW);
    }
  });

  it("each tier has larger frameMs (lower fps) than the previous", () => {
    for (let i = 1; i < QUALITY.length; i++) {
      expect(QUALITY[i].frameMs).toBeGreaterThan(QUALITY[i - 1].frameMs);
    }
  });

  it("SLOW_TRIGGER is 6", () => {
    expect(SLOW_TRIGGER).toBe(6);
  });

  it("FAST_TRIGGER is 60", () => {
    expect(FAST_TRIGGER).toBe(60);
  });
});
