/**
 * Tests that the /avatar/viewer HTML template correctly injects the quality
 * constants from adaptive-quality.ts as JSON literals.
 *
 * Why: if the injection expression is ever removed or broken, the browser-side
 * draw loop gets a ReferenceError at runtime and no other test would catch it.
 *
 * Strategy: call renderViewerHtml() directly (no server needed — the module
 * has no Express or WebSocket dependencies), then assert the returned string
 * contains the exact JSON values that the module imports from adaptive-quality.ts.
 * The test will fail if the template falls back to hard-coded literals or omits
 * the injection entirely.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */

import { describe, it, expect } from "vitest";
import { QUALITY, SLOW_TRIGGER, FAST_TRIGGER } from "./adaptive-quality.js";
import { QUALITY_LABELS } from "./quality-badge.js";
import { renderViewerHtml, safe } from "./viewer-html.js";

// Render once; all assertions below inspect this single string.
const html = renderViewerHtml({ url: "wss://example.com", token: "tok", avatarId: "avatar-123" });

// ---------------------------------------------------------------------------
// QUALITY array injection
// ---------------------------------------------------------------------------

describe("viewer HTML — QUALITY constant injection", () => {
  it("contains the full JSON.stringify(QUALITY) from adaptive-quality.ts", () => {
    // The template writes: const QUALITY = <JSON>;
    // We verify the exact serialised array appears verbatim in the script block.
    const expected = JSON.stringify(QUALITY);
    expect(html).toContain(expected);
  });

  it("QUALITY JSON includes all three tier objects", () => {
    // Verify each tier's maxW and frameMs appear in the injected JSON, so a
    // partial truncation would be caught even if the overall include check passed.
    for (const tier of QUALITY) {
      expect(html).toContain(String(tier.maxW));
      // frameMs values are fractional — check the integer part that is always present
      expect(html).toContain(String(Math.floor(tier.frameMs)));
    }
  });

  it("QUALITY is injected as a JS literal assignment, not as a string variable", () => {
    // The pattern must be `const QUALITY = [...]` (array literal),
    // NOT `const QUALITY = "[...]"` (stringified string) — the browser script
    // accesses QUALITY[0].maxW, which would throw on a plain string value.
    const jsonArray = JSON.stringify(QUALITY);
    expect(html).toContain(`const QUALITY = ${jsonArray}`);
  });
});

// ---------------------------------------------------------------------------
// SLOW_TRIGGER injection
// ---------------------------------------------------------------------------

describe("viewer HTML — SLOW_TRIGGER constant injection", () => {
  it("contains the numeric value of SLOW_TRIGGER from adaptive-quality.ts", () => {
    // The template writes: const SLOW_TRIGGER = <number>;
    expect(html).toContain(`const SLOW_TRIGGER = ${SLOW_TRIGGER}`);
  });

  it("SLOW_TRIGGER value matches the module export (not a stale hard-code)", () => {
    // If SLOW_TRIGGER in the source ever changes, this assertion ensures the
    // new value is what the HTML embeds.
    expect(html).toContain(String(SLOW_TRIGGER));
  });
});

// ---------------------------------------------------------------------------
// FAST_TRIGGER injection
// ---------------------------------------------------------------------------

describe("viewer HTML — FAST_TRIGGER constant injection", () => {
  it("contains the numeric value of FAST_TRIGGER from adaptive-quality.ts", () => {
    expect(html).toContain(`const FAST_TRIGGER = ${FAST_TRIGGER}`);
  });

  it("FAST_TRIGGER value matches the module export (not a stale hard-code)", () => {
    expect(html).toContain(String(FAST_TRIGGER));
  });
});

// ---------------------------------------------------------------------------
// QUALITY_LABELS injection (from quality-badge.ts)
// ---------------------------------------------------------------------------

describe("viewer HTML — QUALITY_LABELS constant injection", () => {
  it("contains the full JSON.stringify(QUALITY_LABELS) from quality-badge.ts", () => {
    // The template writes: const QUALITY_LABELS = <JSON>;
    // If the injection is removed or the export renamed, the badge would show
    // raw "tier N" fallbacks with no test failure — this catches it.
    expect(html).toContain(JSON.stringify(QUALITY_LABELS));
  });

  it("QUALITY_LABELS is injected as a JS literal assignment, not a string", () => {
    // Must be `const QUALITY_LABELS = [...]` (array literal) — the inline
    // script indexes QUALITY_LABELS[n], which would break on a plain string.
    expect(html).toContain(`const QUALITY_LABELS = ${JSON.stringify(QUALITY_LABELS)}`);
  });

  it("QUALITY_LABELS values match the current tier labels", () => {
    // Pin the expected labels so a tier rename in quality-badge.ts forces a
    // deliberate update here (and a check that the viewer stays in sync).
    expect(QUALITY_LABELS).toEqual([
      "",
      "▼ low quality",
      "▼▼ very low quality",
    ]);
  });

  it("has a label for every quality tier", () => {
    // A new tier added to QUALITY without a matching label would silently
    // fall back to "tier N" in the badge.
    expect(QUALITY_LABELS.length).toBeGreaterThanOrEqual(QUALITY.length);
  });

  it("retains the quality-badge injection marker comment", () => {
    expect(html).toContain("Injected from quality-badge.ts");
  });
});

// ---------------------------------------------------------------------------
// Regression guard: injection comment markers must be present
// ---------------------------------------------------------------------------

describe("viewer HTML — injection markers", () => {
  it("retains the QUALITY injection comment so reviewers can find the origin", () => {
    // If someone removes the injection and replaces it with a hard-coded literal,
    // they are unlikely to copy the warning comment — so its absence is a signal.
    expect(html).toContain("Injected from adaptive-quality.ts");
  });

  it("retains both injection marker comments (QUALITY and SLOW/FAST_TRIGGER)", () => {
    const matches = (html.match(/Injected from adaptive-quality\.ts/g) ?? []).length;
    // viewer-html.ts has two such comments: one before QUALITY, one before SLOW/FAST_TRIGGER
    expect(matches).toBeGreaterThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------
// Sanity: the rendered page is valid HTML with an inline <script> block
// ---------------------------------------------------------------------------

describe("viewer HTML — basic structure", () => {
  it("starts with a doctype declaration", () => {
    expect(html.trimStart()).toMatch(/^<!doctype html>/i);
  });

  it("contains an inline <script> block", () => {
    expect(html).toContain("<script>");
  });

  it("contains the livekit-client CDN script tag", () => {
    expect(html).toContain("livekit-client");
  });
});

// ---------------------------------------------------------------------------
// XSS escaping of url/token/avatarId query params
// ---------------------------------------------------------------------------

describe("viewer HTML — XSS escaping of url and token params", () => {
  // Values containing every character that could break out of a JS string
  // literal inside an inline <script> block or inject markup.
  const evilUrl = `wss://x.com/</script><script>alert("u")</script>'`;
  const evilToken = `tok"</script><script>alert('t')</script>`;
  const evilAvatarId = `av'"</script><img src=x onerror=alert(1)>`;

  const evilHtml = renderViewerHtml({
    url: evilUrl,
    token: evilToken,
    avatarId: evilAvatarId,
  });

  it("never emits a raw </script> from the injected params", () => {
    // The template legitimately contains its own closing </script> tags for the
    // CDN script and the inline block — exactly 2 total. If a param leaked
    // through unescaped, extra closers would appear and terminate the inline
    // script early (classic reflected XSS breakout).
    const closers = (evilHtml.match(/<\/script>/gi) ?? []).length;
    expect(closers).toBe(2);
    // And none of the injected payload markup may appear with a raw '<'.
    expect(evilHtml).not.toContain(`<script>alert`);
    expect(evilHtml).not.toContain(`<img src=x`);
  });

  it("escapes '<' from params as \\u003c (safe() applied to url, token, avatarId)", () => {
    // safe() = JSON.stringify + '<' → \u003c, so the payloads must appear in
    // their escaped forms.
    expect(evilHtml).toContain(safe(evilUrl));
    expect(evilHtml).toContain(safe(evilToken));
    expect(evilHtml).toContain(safe(evilAvatarId));
    expect(evilHtml).toContain("\\u003c/script\\u003e");
  });

  it("escapes double quotes inside the embedded JS string literals", () => {
    // JSON.stringify turns " into \" — the raw sequence alert("u") must not
    // survive unescaped, or it would close the surrounding string literal.
    expect(evilHtml).not.toContain(`alert("u")`);
    expect(evilHtml).toContain(`alert(\\"u\\")`);
  });

  it("round-trips through JSON.parse to the exact original values", () => {
    // Proves the escaping is lossless: the browser would see the original
    // strings as data, never as executable markup.
    expect(JSON.parse(safe(evilUrl))).toBe(evilUrl);
    expect(JSON.parse(safe(evilToken))).toBe(evilToken);
    expect(JSON.parse(safe(evilAvatarId))).toBe(evilAvatarId);
  });

  it("fails if safe() is bypassed (params inlined without escaping)", () => {
    // If someone replaced ${safe(url)} with '${url}' or "${url}", the raw
    // value (including its quotes and angle brackets) would land verbatim.
    expect(evilHtml).not.toContain(`'${evilUrl}'`);
    expect(evilHtml).not.toContain(`"${evilUrl}"`);
    expect(evilHtml).not.toContain(`'${evilToken}'`);
    expect(evilHtml).not.toContain(`"${evilToken}"`);
  });

  it("safe() escapes every single quote as \\u0027, not just the first", () => {
    const out = safe(`''a''b'`);
    expect(out).not.toContain("'");
    expect((out.match(/\\u0027/g) ?? []).length).toBe(5);
  });

  it("safe() escapes every '<' character, not just the first", () => {
    const out = safe(`<<a<<b<`);
    expect(out).not.toContain("<");
    expect((out.match(/\\u003c/g) ?? []).length).toBe(5);
  });

  it("safe() escapes double quotes so they cannot close a JS string literal", () => {
    const out = safe(`""a""b"`);
    // Only the JSON delimiters at position 0 and end may be unescaped quotes.
    const inner = out.slice(1, -1);
    expect(inner).not.toMatch(/(^|[^\\])"/);
    expect((inner.match(/\\"/g) ?? []).length).toBe(5);
  });

  it("rendered HTML contains no raw <, >, \", or ' from the injected params", () => {
    // Direct string-form assertions (independent of safe() as oracle): the
    // exact escaped representations must appear in the page for each param.
    expect(evilHtml).toContain(
      `"wss://x.com/\\u003c/script\\u003e\\u003cscript\\u003ealert(\\"u\\")\\u003c/script\\u003e\\u0027"`,
    );
    expect(evilHtml).toContain(
      `"tok\\"\\u003c/script\\u003e\\u003cscript\\u003ealert(\\u0027t\\u0027)\\u003c/script\\u003e"`,
    );
    expect(evilHtml).toContain(
      `"av\\u0027\\"\\u003c/script\\u003e\\u003cimg src=x onerror=alert(1)\\u003e"`,
    );
    // And the raw dangerous payload fragments must not appear anywhere.
    expect(evilHtml).not.toContain(`alert('t')`);
    expect(evilHtml).not.toContain(`onerror=alert(1)>`);
  });
});
