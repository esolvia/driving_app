// @vitest-environment jsdom
/**
 * Tests for the chroma-key panel toggle button.
 *
 * The panel starts hidden (display:none via CSS).  A single click on the
 * toggle button must make it visible; a second click must hide it again.
 * If the button ID, panel ID, or click handler in viewer-html.ts ever
 * changes, these tests will fail immediately instead of silently.
 */
import { beforeEach, describe, it, expect } from "vitest";
import {
  renderViewerHtml,
  CHROMA_IDS,
} from "@api-server/routes/avatar/viewer-html";

// ---------------------------------------------------------------------------
// Helpers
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

/**
 * Load the real viewer page into jsdom, run the chroma IIFE, and return the
 * toggle button and panel elements so tests can interact with them.
 */
function loadViewer(avatarId: string) {
  const html = renderViewerHtml({ url: "", token: "", avatarId });

  const bodyMatch = html.match(/<body>([\s\S]*?)<\/body>/);
  const bodyNoScripts = (bodyMatch?.[1] ?? "").replace(
    /<script[\s\S]*?<\/script>/gi,
    "",
  );
  document.body.innerHTML = bodyNoScripts;

  // eslint-disable-next-line no-eval
  eval(extractChromaScript(html));

  const btn = document.getElementById(CHROMA_IDS.btn) as HTMLButtonElement;
  const panel = document.getElementById(CHROMA_IDS.panel) as HTMLDivElement;

  return { btn, panel };
}

// ---------------------------------------------------------------------------
// Test setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  localStorage.clear();
});

// ---------------------------------------------------------------------------
// Toggle behaviour
// ---------------------------------------------------------------------------

describe("chroma panel toggle button", () => {
  it("panel is hidden before the button is clicked", () => {
    const { panel } = loadViewer("");
    // The CSS sets display:none; jsdom honours inline styles set by the IIFE.
    // Before any click the style should NOT be 'block'.
    expect(panel.style.display).not.toBe("block");
  });

  it("first click opens the panel", () => {
    const { btn, panel } = loadViewer("");
    btn.click();
    expect(panel.style.display).toBe("block");
  });

  it("second click closes the panel again", () => {
    const { btn, panel } = loadViewer("");
    btn.click(); // open
    btn.click(); // close
    expect(panel.style.display).not.toBe("block");
  });

  it("third click re-opens the panel", () => {
    const { btn, panel } = loadViewer("");
    btn.click(); // open
    btn.click(); // close
    btn.click(); // re-open
    expect(panel.style.display).toBe("block");
  });

  it("toggle works the same when an avatarId is provided", () => {
    const { btn, panel } = loadViewer("649e4023-7e82-4a01-af90-4476d75df75d");
    btn.click();
    expect(panel.style.display).toBe("block");
    btn.click();
    expect(panel.style.display).not.toBe("block");
  });
});
