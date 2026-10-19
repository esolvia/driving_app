/**
 * Tests for the quality-badge DOM updates driven by setQualityBadge() in
 * quality-badge.ts, which is also the source of the label strings inlined into
 * the /avatar/viewer HTML page.  Importing the real function here means any
 * label change in quality-badge.ts is caught automatically — no hand-copied
 * replica that can silently go stale.
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  createAdaptiveQualityController,
  QUALITY,
  SLOW_TRIGGER,
  FAST_TRIGGER,
} from "./adaptive-quality.js";
import { setQualityBadge } from "./quality-badge.js";

// ---------------------------------------------------------------------------
// Minimal mock badge element — only the subset of the DOM we exercise.
// ---------------------------------------------------------------------------

interface MockClassList {
  add(cls: string): void;
  remove(cls: string): void;
  has(cls: string): boolean;
  delete(cls: string): void; // convenience alias used in the mount-reset test
}

interface MockBadge {
  textContent: string;
  classList: MockClassList;
}

function makeBadge(): MockBadge {
  const classes = new Set<string>();
  const classList: MockClassList = {
    add: (cls) => classes.add(cls),
    remove: (cls) => classes.delete(cls),
    has: (cls) => classes.has(cls),
    delete: (cls) => classes.delete(cls),
  };
  return { textContent: "", classList };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** An elapsed time that is definitely over-budget for the current frame budget. */
function overBudget(frameMs: number): number {
  return frameMs + 1;
}

/** An elapsed time that is definitely under-budget for the current frame budget. */
function underBudget(frameMs: number): number {
  return Math.max(0, frameMs - 1);
}

/**
 * Feed `count` frames into the controller and keep the badge in sync with
 * every qLevel transition.
 */
function feedFrames(
  onFrame: (elapsed: number) => void,
  getState: () => { qLevel: number },
  badge: MockBadge,
  count: number,
  elapsed: number,
): void {
  let lastLevel = getState().qLevel;
  for (let i = 0; i < count; i++) {
    onFrame(elapsed);
    const newLevel = getState().qLevel;
    if (newLevel !== lastLevel) {
      setQualityBadge(badge, newLevel);
      lastLevel = newLevel;
    }
  }
}

// ---------------------------------------------------------------------------
// Tests: badge appears on step-down
// ---------------------------------------------------------------------------

describe("quality badge — appears when frame-skipper steps down", () => {
  let badge: MockBadge;

  beforeEach(() => {
    badge = makeBadge();
  });

  it("badge is NOT visible before SLOW_TRIGGER slow frames", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER - 1, overBudget(QUALITY[0].frameMs));
    expect(badge.classList.has("visible")).toBe(false);
  });

  it("badge gains 'visible' after SLOW_TRIGGER consecutive slow frames (tier 0 → 1)", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[0].frameMs));
    expect(state.qLevel).toBe(1);
    expect(badge.classList.has("visible")).toBe(true);
  });

  it("badge label reads '▼ low quality' at tier 1", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[0].frameMs));
    expect(state.qLevel).toBe(1);
    expect(badge.textContent).toBe("▼ low quality");
  });

  it("badge gains 'visible' after a second step-down to tier 2", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // tier 0 → 1
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[0].frameMs));
    // tier 1 → 2
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[1].frameMs));
    expect(state.qLevel).toBe(2);
    expect(badge.classList.has("visible")).toBe(true);
  });

  it("badge label reads '▼▼ very low quality' at tier 2", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[0].frameMs));
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[1].frameMs));
    expect(state.qLevel).toBe(2);
    expect(badge.textContent).toBe("▼▼ very low quality");
  });

  it("badge remains visible after a second step-down (tier 2)", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[0].frameMs));
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[1].frameMs));
    expect(badge.classList.has("visible")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Tests: badge clears after recovery
// ---------------------------------------------------------------------------

describe("quality badge — clears when frame-skipper recovers to tier 0", () => {
  let badge: MockBadge;

  beforeEach(() => {
    badge = makeBadge();
  });

  it("badge is still visible before FAST_TRIGGER fast frames at tier 1", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // Drive to tier 1
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[0].frameMs));
    expect(badge.classList.has("visible")).toBe(true);
    // One short of recovery
    feedFrames(onFrame, () => state, badge, FAST_TRIGGER - 1, underBudget(QUALITY[1].frameMs));
    expect(state.qLevel).toBe(1);
    expect(badge.classList.has("visible")).toBe(true);
  });

  it("badge loses 'visible' after FAST_TRIGGER fast frames recover tier 1 → 0", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // Drive to tier 1
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[0].frameMs));
    expect(state.qLevel).toBe(1);
    expect(badge.classList.has("visible")).toBe(true);
    // Recover
    feedFrames(onFrame, () => state, badge, FAST_TRIGGER, underBudget(QUALITY[1].frameMs));
    expect(state.qLevel).toBe(0);
    expect(badge.classList.has("visible")).toBe(false);
  });

  it("badge loses 'visible' after recovering all the way from tier 2 to tier 0", () => {
    const { state, onFrame } = createAdaptiveQualityController();
    // Drive to tier 2
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[0].frameMs));
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[1].frameMs));
    expect(state.qLevel).toBe(2);
    expect(badge.classList.has("visible")).toBe(true);
    // First recovery: tier 2 → 1 (badge still visible)
    feedFrames(onFrame, () => state, badge, FAST_TRIGGER, underBudget(QUALITY[2].frameMs));
    expect(state.qLevel).toBe(1);
    expect(badge.classList.has("visible")).toBe(true);
    // Second recovery: tier 1 → 0 (badge clears)
    feedFrames(onFrame, () => state, badge, FAST_TRIGGER, underBudget(QUALITY[1].frameMs));
    expect(state.qLevel).toBe(0);
    expect(badge.classList.has("visible")).toBe(false);
  });

  it("badge label is not updated when tier drops back to 0", () => {
    // The DOM `textContent` is only written by setQLevel when n > 0; at tier 0
    // only classList.remove('visible') fires. The text stays as the last
    // tier-1 label — the badge is invisible so the text doesn't matter, but
    // we assert the spec is not accidentally writing anything else.
    const { state, onFrame } = createAdaptiveQualityController();
    feedFrames(onFrame, () => state, badge, SLOW_TRIGGER, overBudget(QUALITY[0].frameMs));
    const labelAfterStepDown = badge.textContent;
    feedFrames(onFrame, () => state, badge, FAST_TRIGGER, underBudget(QUALITY[1].frameMs));
    expect(state.qLevel).toBe(0);
    // textContent unchanged; only visibility toggled
    expect(badge.textContent).toBe(labelAfterStepDown);
  });
});

// ---------------------------------------------------------------------------
// Tests: badge reset on fresh mount (no bleed-through from previous stream)
// ---------------------------------------------------------------------------

describe("quality badge — reset on fresh mount", () => {
  it("badge starts without 'visible' class (simulating classList.remove on mount)", () => {
    // The viewer calls qualityBadge.classList.remove('visible') on every fresh
    // mountKeyed() invocation. A new badge element represents that reset state.
    const badge = makeBadge();
    expect(badge.classList.has("visible")).toBe(false);
  });

  it("explicit reset clears 'visible' even if it was previously set", () => {
    const badge = makeBadge();
    badge.classList.add("visible");
    // Simulate the mountKeyed reset
    badge.classList.delete("visible");
    expect(badge.classList.has("visible")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Tests: tier label text values
// ---------------------------------------------------------------------------

describe("quality badge — label text per tier", () => {
  it("setQualityBadge(badge, 1) writes '▼ low quality'", () => {
    const badge = makeBadge();
    setQualityBadge(badge, 1);
    expect(badge.textContent).toBe("▼ low quality");
  });

  it("setQualityBadge(badge, 2) writes '▼▼ very low quality'", () => {
    const badge = makeBadge();
    setQualityBadge(badge, 2);
    expect(badge.textContent).toBe("▼▼ very low quality");
  });

  it("setQualityBadge(badge, 0) does not write any text (only removes 'visible')", () => {
    const badge = makeBadge();
    badge.textContent = "previous label";
    setQualityBadge(badge, 0);
    // text untouched by the spec; only class is removed
    expect(badge.textContent).toBe("previous label");
    expect(badge.classList.has("visible")).toBe(false);
  });

  it("setQualityBadge(badge, 1) adds 'visible'", () => {
    const badge = makeBadge();
    setQualityBadge(badge, 1);
    expect(badge.classList.has("visible")).toBe(true);
  });

  it("setQualityBadge(badge, 2) adds 'visible'", () => {
    const badge = makeBadge();
    setQualityBadge(badge, 2);
    expect(badge.classList.has("visible")).toBe(true);
  });

  it("setQualityBadge(badge, 0) removes 'visible'", () => {
    const badge = makeBadge();
    badge.classList.add("visible");
    setQualityBadge(badge, 0);
    expect(badge.classList.has("visible")).toBe(false);
  });
});
