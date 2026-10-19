// @vitest-environment jsdom
/**
 * Tests that the viewer page falls back gracefully when localStorage is
 * blocked entirely (Safari private mode, strict cookie settings, etc.).
 *
 * Every Storage method is stubbed to throw a SecurityError, then the REAL
 * chroma IIFE from renderViewerHtml() is executed.  The page must still
 * render, the IIFE must not throw, and the settings toggle button must
 * still open and close the panel — private-mode users must never see a
 * broken slider panel.
 */
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import {
  renderViewerHtml,
  CHROMA_DEFAULTS,
  CHROMA_IDS,
} from "@api-server/routes/avatar/viewer-html";

// ---------------------------------------------------------------------------
// Helpers (same extraction strategy as chroma-toggle.test.ts)
// ---------------------------------------------------------------------------

/** Extract the first inline <script> block (no src= attribute) — the chroma IIFE. */
function extractChromaScript(html: string): string {
  const matches = [
    ...html.matchAll(/<script(?![^>]*\bsrc\b)[^>]*>([\s\S]*?)<\/script>/g),
  ];
  const script = matches[0]?.[1];
  if (!script)
    throw new Error("chroma IIFE script block not found in rendered HTML");
  return script;
}

/** Plant the real viewer markup into jsdom WITHOUT running any scripts. */
function plantMarkup(html: string) {
  const bodyMatch = html.match(/<body>([\s\S]*?)<\/body>/);
  const bodyNoScripts = (bodyMatch?.[1] ?? "").replace(
    /<script[\s\S]*?<\/script>/gi,
    "",
  );
  document.body.innerHTML = bodyNoScripts;
}

/** Render the page, plant the markup, and run the real chroma IIFE. */
function loadViewer(avatarId: string) {
  const html = renderViewerHtml({ url: "", token: "", avatarId });
  plantMarkup(html);
  // eslint-disable-next-line no-eval
  eval(extractChromaScript(html));

  const btn = document.getElementById(CHROMA_IDS.btn) as HTMLButtonElement;
  const panel = document.getElementById(CHROMA_IDS.panel) as HTMLDivElement;
  const tIn = document.getElementById(
    CHROMA_IDS.threshInput,
  ) as HTMLInputElement;
  const rIn = document.getElementById(
    CHROMA_IDS.ratioInput,
  ) as HTMLInputElement;

  return { html, btn, panel, tIn, rIn };
}

// ---------------------------------------------------------------------------
// Test setup — block EVERY Storage call, reads and writes alike
// ---------------------------------------------------------------------------

const spies: Array<ReturnType<typeof vi.spyOn>> = [];

beforeEach(() => {
  const blocked = () => {
    throw new DOMException("The operation is insecure.", "SecurityError");
  };
  // Stub every Storage prototype method so ANY localStorage access throws,
  // exactly like a browser with storage access fully denied.
  for (const method of [
    "getItem",
    "setItem",
    "removeItem",
    "clear",
    "key",
  ] as const) {
    spies.push(
      vi.spyOn(Storage.prototype, method).mockImplementation(blocked),
    );
  }
});

afterEach(() => {
  spies.forEach((s) => s.mockRestore());
  spies.length = 0;
});

// ---------------------------------------------------------------------------
// Rendering still succeeds
// ---------------------------------------------------------------------------

describe("viewer renders when localStorage throws on every call", () => {
  it("renderViewerHtml + chroma IIFE do not throw", () => {
    expect(() => loadViewer("")).not.toThrow();
  });

  it("does not throw with an avatarId either", () => {
    expect(() =>
      loadViewer("649e4023-7e82-4a01-af90-4476d75df75d"),
    ).not.toThrow();
  });

  it("all chroma elements are present in the DOM", () => {
    loadViewer("");
    for (const id of Object.values(CHROMA_IDS)) {
      expect(document.getElementById(id)).not.toBeNull();
    }
  });

  it("sliders fall back to the declared defaults", () => {
    const { tIn, rIn } = loadViewer("private-mode-avatar");
    expect(tIn.value).toBe(String(CHROMA_DEFAULTS.thresh));
    expect(rIn.value).toBe(String(CHROMA_DEFAULTS.ratioRaw));
  });
});

// ---------------------------------------------------------------------------
// Toggle button still works
// ---------------------------------------------------------------------------

describe("toggle button works when localStorage throws on every call", () => {
  it("panel starts hidden", () => {
    const { panel } = loadViewer("");
    expect(panel.style.display).not.toBe("block");
  });

  it("first click opens the panel", () => {
    const { btn, panel } = loadViewer("");
    btn.click();
    expect(panel.style.display).toBe("block");
  });

  it("second click closes the panel again", () => {
    const { btn, panel } = loadViewer("");
    btn.click();
    btn.click();
    expect(panel.style.display).not.toBe("block");
  });

  it("toggle survives repeated cycles with an avatarId", () => {
    const { btn, panel } = loadViewer("649e4023-7e82-4a01-af90-4476d75df75d");
    btn.click();
    expect(panel.style.display).toBe("block");
    btn.click();
    expect(panel.style.display).not.toBe("block");
    btn.click();
    expect(panel.style.display).toBe("block");
  });
});
