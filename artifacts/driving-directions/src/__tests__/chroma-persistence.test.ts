// @vitest-environment jsdom
/**
 * Tests for the chroma-key localStorage persistence baked into the
 * LiveAvatar viewer page.
 *
 * Each test renders the REAL HTML from renderViewerHtml(), plants the
 * markup into jsdom, then evaluates the actual inline chroma IIFE from that
 * HTML — so any future change to element IDs, storage key names, or default
 * values in viewer-html.ts will break these tests immediately rather than
 * silently surviving until a user complains.
 */
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import {
  renderViewerHtml,
  CHROMA_DEFAULTS,
  CHROMA_IDS,
  CHROMA_KEYS,
} from "@api-server/routes/avatar/viewer-html";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Extract the text content of the FIRST inline <script> block (no src=
 * attribute) from the rendered HTML.  That block contains only the chroma
 * IIFE; the second inline <script> is the LiveKit async connection block.
 */
function extractChromaScript(html: string): string {
  // Match <script> tags that have NO src= attribute.
  const matches = [...html.matchAll(/<script(?![^>]*\bsrc\b)[^>]*>([\s\S]*?)<\/script>/g)];
  const script = matches[0]?.[1];
  if (!script) throw new Error("chroma IIFE script block not found in rendered HTML");
  return script;
}

/**
 * Load the real viewer page for a given avatarId into jsdom and run the real
 * chroma IIFE.  Returns helpers for reading slider state and dispatching
 * synthetic input events.
 */
function loadViewer(avatarId: string) {
  const html = renderViewerHtml({ url: "", token: "", avatarId });

  // Strip all <script> tags from the body before setting innerHTML so jsdom
  // doesn't attempt to execute them (the LiveKit script references globals
  // that don't exist in the test environment).
  const bodyMatch = html.match(/<body>([\s\S]*?)<\/body>/);
  const bodyNoScripts = (bodyMatch?.[1] ?? "").replace(
    /<script[\s\S]*?<\/script>/gi,
    "",
  );
  document.body.innerHTML = bodyNoScripts;

  // Execute the real chroma IIFE in the current jsdom window context.
  // eslint-disable-next-line no-eval
  eval(extractChromaScript(html));

  // Convenience accessors keyed on the constants from viewer-html.ts.
  const tIn = document.getElementById(CHROMA_IDS.threshInput) as HTMLInputElement;
  const tVal = document.getElementById(CHROMA_IDS.threshLabel) as HTMLSpanElement;
  const rIn = document.getElementById(CHROMA_IDS.ratioInput) as HTMLInputElement;
  const rVal = document.getElementById(CHROMA_IDS.ratioLabel) as HTMLSpanElement;

  function fireInput(el: HTMLInputElement, value: string) {
    el.value = value;
    el.dispatchEvent(new Event("input"));
  }

  return { tIn, tVal, rIn, rVal, fireInput };
}

// ---------------------------------------------------------------------------
// Test setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  localStorage.clear();
});

// ---------------------------------------------------------------------------
// Defaults (no prior localStorage values)
// ---------------------------------------------------------------------------

describe("chroma defaults — first load with no stored values", () => {
  it("threshold slider starts at the declared default", () => {
    const { tIn, tVal } = loadViewer("");
    expect(tIn.value).toBe(String(CHROMA_DEFAULTS.thresh));
    expect(tVal.textContent).toBe(String(CHROMA_DEFAULTS.thresh));
  });

  it("ratio slider starts at the declared default raw value", () => {
    const { rIn } = loadViewer("");
    expect(rIn.value).toBe(String(CHROMA_DEFAULTS.ratioRaw));
  });

  it("ratio label starts at the declared human-readable default", () => {
    const { rVal } = loadViewer("");
    expect(rVal.textContent).toBe(CHROMA_DEFAULTS.ratioLabel);
  });

  it("same defaults apply when an avatarId is supplied", () => {
    const { tIn, rIn } = loadViewer("test-avatar-id");
    expect(tIn.value).toBe(String(CHROMA_DEFAULTS.thresh));
    expect(rIn.value).toBe(String(CHROMA_DEFAULTS.ratioRaw));
  });
});

// ---------------------------------------------------------------------------
// Persistence — values survive a simulated page reload
// ---------------------------------------------------------------------------

describe("chroma persistence — values survive a simulated page reload", () => {
  it("restores a custom threshold after re-init (no avatarId)", () => {
    const { tIn, fireInput } = loadViewer("");
    fireInput(tIn, "120");

    // Simulate reload: re-render and re-run the chroma IIFE.
    const { tIn: tIn2, tVal: tVal2 } = loadViewer("");
    expect(tIn2.value).toBe("120");
    expect(tVal2.textContent).toBe("120");
  });

  it("restores a custom ratio after re-init (no avatarId)", () => {
    const { rIn, fireInput } = loadViewer("");
    fireInput(rIn, "180");

    const { rIn: rIn2, rVal: rVal2 } = loadViewer("");
    expect(rIn2.value).toBe("180");
    expect(rVal2.textContent).toBe("1.80");
  });

  it("restores both sliders simultaneously after re-init", () => {
    const { tIn, rIn, fireInput } = loadViewer("");
    fireInput(tIn, "55");
    fireInput(rIn, "210");

    const { tIn: tIn2, rIn: rIn2 } = loadViewer("");
    expect(tIn2.value).toBe("55");
    expect(rIn2.value).toBe("210");
  });

  it("restores values using an avatarId-namespaced key", () => {
    const avatarId = "649e4023-7e82-4a01-af90-4476d75df75d";
    const { tIn, rIn, fireInput } = loadViewer(avatarId);
    fireInput(tIn, "75");
    fireInput(rIn, "200");

    const { tIn: tIn2, rIn: rIn2 } = loadViewer(avatarId);
    expect(tIn2.value).toBe("75");
    expect(rIn2.value).toBe("200");
  });

  it("ratio label shows two decimal places after restore", () => {
    const { rIn, fireInput } = loadViewer("");
    fireInput(rIn, "133");

    const { rVal: rVal2 } = loadViewer("");
    // 133 / 100 = 1.33 — exactly two decimal places.
    expect(rVal2.textContent).toBe("1.33");
  });
});

// ---------------------------------------------------------------------------
// Key namespacing — calibration must not bleed across avatars
// ---------------------------------------------------------------------------

describe("chroma key namespacing — no cross-avatar bleed", () => {
  it("avatar-A values do not appear when loading avatar-B", () => {
    const { tIn, rIn, fireInput } = loadViewer("avatar-aaa");
    fireInput(tIn, "150");
    fireInput(rIn, "220");

    // Load a completely different avatar — must see factory defaults.
    const { tIn: tIn2, rIn: rIn2 } = loadViewer("avatar-bbb");
    expect(tIn2.value).toBe(String(CHROMA_DEFAULTS.thresh));
    expect(rIn2.value).toBe(String(CHROMA_DEFAULTS.ratioRaw));
  });

  it("namespaced values do not bleed into the global (no-avatarId) key", () => {
    const { tIn, rIn, fireInput } = loadViewer("some-avatar");
    fireInput(tIn, "170");
    fireInput(rIn, "245");

    // Open without avatarId — global key is still untouched.
    const { tIn: tIn2, rIn: rIn2 } = loadViewer("");
    expect(tIn2.value).toBe(String(CHROMA_DEFAULTS.thresh));
    expect(rIn2.value).toBe(String(CHROMA_DEFAULTS.ratioRaw));
  });

  it("CHROMA_KEYS helper matches the actual storage keys written by the IIFE", () => {
    const avatarId = "key-check-avatar";
    const { tIn, rIn, fireInput } = loadViewer(avatarId);
    fireInput(tIn, "88");
    fireInput(rIn, "142");

    // Verify the constants exported by viewer-html.ts name the same keys
    // that the chroma IIFE actually wrote to localStorage.
    expect(localStorage.getItem(CHROMA_KEYS.thresh(avatarId))).toBe("88");
    expect(localStorage.getItem(CHROMA_KEYS.ratio(avatarId))).toBe("142");
  });

  it("CHROMA_KEYS global fallback matches what the IIFE writes for empty avatarId", () => {
    const { tIn, fireInput } = loadViewer("");
    fireInput(tIn, "66");

    expect(localStorage.getItem(CHROMA_KEYS.thresh(""))).toBe("66");
  });
});

// ---------------------------------------------------------------------------
// Live label updates (without a reload)
// ---------------------------------------------------------------------------

describe("chroma live label updates", () => {
  it("threshold label tracks slider value immediately on input", () => {
    const { tIn, tVal, fireInput } = loadViewer("");
    fireInput(tIn, "42");
    expect(tVal.textContent).toBe("42");
  });

  it("ratio label shows correct two-decimal value immediately on input", () => {
    const { rIn, rVal, fireInput } = loadViewer("");
    fireInput(rIn, "175");
    expect(rVal.textContent).toBe("1.75");
  });
});

// ---------------------------------------------------------------------------
// localStorage blocked — private-mode / strict-security fallback
// ---------------------------------------------------------------------------

describe("chroma localStorage-blocked fallback — private mode", () => {
  let getItemSpy: ReturnType<typeof vi.spyOn>;
  let setItemSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    // Simulate a browser that blocks storage access entirely (Safari private
    // mode, Firefox with strict tracking protection, etc.).  Both read and
    // write operations throw a SecurityError, just as real browsers do.
    const blocked = () => {
      throw new DOMException(
        "The operation is insecure.",
        "SecurityError",
      );
    };
    getItemSpy = vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
    setItemSpy = vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  });

  afterEach(() => {
    getItemSpy.mockRestore();
    setItemSpy.mockRestore();
  });

  it("threshold slider shows the declared default when localStorage.getItem throws", () => {
    const { tIn, tVal } = loadViewer("");
    expect(tIn.value).toBe(String(CHROMA_DEFAULTS.thresh));
    expect(tVal.textContent).toBe(String(CHROMA_DEFAULTS.thresh));
  });

  it("ratio slider shows the declared default raw value when localStorage.getItem throws", () => {
    const { rIn } = loadViewer("");
    expect(rIn.value).toBe(String(CHROMA_DEFAULTS.ratioRaw));
  });

  it("ratio label shows the declared human-readable default when localStorage.getItem throws", () => {
    const { rVal } = loadViewer("");
    expect(rVal.textContent).toBe(CHROMA_DEFAULTS.ratioLabel);
  });

  it("same defaults apply for a namespaced avatarId when localStorage.getItem throws", () => {
    const { tIn, rIn } = loadViewer("649e4023-7e82-4a01-af90-4476d75df75d");
    expect(tIn.value).toBe(String(CHROMA_DEFAULTS.thresh));
    expect(rIn.value).toBe(String(CHROMA_DEFAULTS.ratioRaw));
  });

  it("threshold input event does not throw when localStorage.setItem throws", () => {
    const { tIn, tVal, fireInput } = loadViewer("");
    // Must not throw — the try/catch in the IIFE swallows the storage error.
    expect(() => fireInput(tIn, "120")).not.toThrow();
    // Label still updates live even without storage.
    expect(tVal.textContent).toBe("120");
  });

  it("ratio input event does not throw when localStorage.setItem throws", () => {
    const { rIn, rVal, fireInput } = loadViewer("");
    expect(() => fireInput(rIn, "180")).not.toThrow();
    expect(rVal.textContent).toBe("1.80");
  });

  it("slider values from input events are reflected in the DOM even when storage is blocked", () => {
    const { tIn, tVal, rIn, rVal, fireInput } = loadViewer("");
    fireInput(tIn, "55");
    fireInput(rIn, "210");
    expect(tVal.textContent).toBe("55");
    expect(rVal.textContent).toBe("2.10");
  });
});

// ---------------------------------------------------------------------------
// Structural guards — the spy-based tests above only prove behavior given the
// current IIFE shape. These assertions scan the REAL extracted script text so
// the suite fails immediately if the try/catch around localStorage is ever
// refactored away (moving the read/write outside the guard would let the
// spy-based tests keep passing while private-mode users see a broken page).
// ---------------------------------------------------------------------------

describe("chroma IIFE structural guards", () => {
  const script = extractChromaScript(
    renderViewerHtml({ url: "", token: "", avatarId: "structural-check" }),
  );

  /**
   * True when `index` into `src` sits inside a `try { ... }` block, i.e. an
   * unclosed `try {` opens before it. Lightweight brace-depth scan — good
   * enough for the small, lint-formatted IIFE (no strings containing braces
   * near the storage calls).
   */
  function insideTryBlock(src: string, index: number): boolean {
    const before = src.slice(0, index);
    // Track open try-blocks: for each `try {`, find whether its block is
    // still open at `index`.
    const tryRe = /\btry\s*\{/g;
    let m: RegExpExecArray | null;
    while ((m = tryRe.exec(before)) !== null) {
      // Walk braces from just after this `try {` opening brace.
      let depth = 1;
      let stillOpen = true;
      for (let i = m.index + m[0].length; i < before.length; i++) {
        const ch = before[i];
        if (ch === "{") depth++;
        else if (ch === "}") {
          depth--;
          if (depth === 0) {
            stillOpen = false;
            break;
          }
        }
      }
      if (stillOpen) return true;
    }
    return false;
  }

  it("contains at least one localStorage.getItem call", () => {
    expect(script).toMatch(/localStorage\.getItem\(/);
  });

  it("every localStorage.getItem call is inside a try block", () => {
    const calls = [...script.matchAll(/localStorage\.getItem\(/g)];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(insideTryBlock(script, call.index!)).toBe(true);
    }
  });

  it("contains a setItem call for each of the two input handlers", () => {
    const calls = [...script.matchAll(/localStorage\.setItem\(/g)];
    expect(calls.length).toBeGreaterThanOrEqual(2);
  });

  it("every localStorage.setItem call in the input handlers is inside a try block", () => {
    const calls = [...script.matchAll(/localStorage\.setItem\(/g)];
    expect(calls.length).toBeGreaterThan(0);
    for (const call of calls) {
      expect(insideTryBlock(script, call.index!)).toBe(true);
    }
  });

  it("each try block guarding storage has a catch handler (no bare try)", () => {
    // Every `try {` in the chroma IIFE must be paired with a `catch` —
    // otherwise a storage error would still escape and break the page.
    const tryCount = (script.match(/\btry\s*\{/g) ?? []).length;
    const catchCount = (script.match(/\bcatch\s*\(/g) ?? []).length;
    expect(tryCount).toBeGreaterThan(0);
    expect(catchCount).toBeGreaterThanOrEqual(tryCount);
  });
});
