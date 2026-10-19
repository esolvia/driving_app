/**
 * Tests for truncateSummary — the MAX_SUMMARY_CHARS guard on
 * POST /api/companion/memory/update.
 *
 * The hard cap used to be a naive slice that could chop an OPEN THREADS
 * bullet mid-sentence, injecting a mangled half-thread into every future
 * system prompt. These tests confirm truncation never leaves a partial line.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi } from "vitest";

// ── mocks so the router module can be imported offline ─────────────────────
vi.mock("pg", () => {
  class FakePool {
    async query() { return { rows: [] }; }
    async end() {}
  }
  return { Pool: FakePool };
});

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: { completions: { create: vi.fn() } },
    images: { generate: vi.fn() },
  },
}));

process.env.SESSION_SECRET = "[REDACTED]";

import { truncateSummary, MAX_SUMMARY_CHARS } from "./companion.js";

// ── helpers ────────────────────────────────────────────────────────────────

function buildOverlongSummary(): string {
  const about = [
    "ABOUT THEM:",
    "- Name is Dana; married to Sam, two kids (Riley and Max), golden retriever named Biscuit.",
    "- Works as an ER nurse; commutes to St. Mary's most weekday mornings.",
    "- Loves 90s hip-hop and iced coffee; hates merging on the I-405.",
  ];
  const threads = Array.from({ length: 120 }, (_, i) =>
    `- Thread ${i + 1}: Waiting to hear about a big life event number ${i + 1} (2026-08-08 — unresolved, ask how it went next trip)`,
  );
  return [...about, "", "OPEN THREADS:", ...threads].join("\n");
}

// ── tests ──────────────────────────────────────────────────────────────────

describe("truncateSummary", () => {
  it("returns short summaries unchanged", () => {
    const s = "ABOUT THEM:\n- Name is Dana.\n\nOPEN THREADS:\n- Waiting on a promotion (ask next time)";
    expect(truncateSummary(s)).toBe(s);
  });

  it("returns a summary exactly at the cap unchanged", () => {
    const s = "x".repeat(MAX_SUMMARY_CHARS);
    expect(truncateSummary(s)).toBe(s);
  });

  it("caps an over-long summary at MAX_SUMMARY_CHARS", () => {
    const out = truncateSummary(buildOverlongSummary());
    expect(out.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
  });

  it("never leaves a partial OPEN THREADS bullet line", () => {
    const raw = buildOverlongSummary();
    expect(raw.length).toBeGreaterThan(MAX_SUMMARY_CHARS);

    const out = truncateSummary(raw);
    const lines = out.split("\n");
    // Last line is the ellipsis marker.
    expect(lines[lines.length - 1]).toBe("…");
    // Every retained line must be a full line from the original.
    const originalLines = new Set(raw.split("\n"));
    for (const line of lines.slice(0, -1)) {
      expect(originalLines.has(line)).toBe(true);
    }
  });

  it("does not cut mid-way through a bullet even when the cap lands inside one", () => {
    // Force the cap to land inside a bullet by choosing bullet lengths that
    // don't divide evenly into the cap.
    const bullets = Array.from({ length: 40 }, (_, i) =>
      `- Open thread with an odd length ${i}: something is pending (unresolved)`,
    ).join("\n");
    const out = truncateSummary(`OPEN THREADS:\n${bullets}`);
    const kept = out.split("\n").slice(0, -1);
    for (const line of kept) {
      // Each retained bullet must end with the full closing text.
      if (line.startsWith("- ")) {
        expect(line.endsWith("(unresolved)")).toBe(true);
      }
    }
  });

  it("falls back to a word-boundary cut for a single giant line", () => {
    const raw = Array.from({ length: 1600 }, (_, i) => `word${i}`).join(" ");
    expect(raw.length).toBeGreaterThan(MAX_SUMMARY_CHARS);
    const out = truncateSummary(raw);
    expect(out.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
    expect(out.endsWith("…")).toBe(true);
    // No half-word before the ellipsis: strip the marker and every token must
    // exist in the original word list.
    const words = out.slice(0, -1).trimEnd().split(" ");
    const originalWords = new Set(raw.split(" "));
    for (const w of words) expect(originalWords.has(w)).toBe(true);
  });

  it("never exceeds the cap even when a newline sits right at the boundary", () => {
    // Construct text whose last fitting newline is at index maxChars - 1.
    const line = "a".repeat(MAX_SUMMARY_CHARS - 1);
    const raw = `${line}\n- overflow bullet that pushes past the cap (unresolved)`;
    const out = truncateSummary(raw);
    expect(out.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
    expect(out.endsWith("…")).toBe(true);
  });

  it("hard-cuts an unbroken word longer than the cap without exceeding it", () => {
    const raw = "x".repeat(MAX_SUMMARY_CHARS * 2);
    const out = truncateSummary(raw);
    expect(out.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS);
    expect(out.endsWith("…")).toBe(true);
  });

  it("trims trailing whitespace before appending the ellipsis", () => {
    const lines = Array.from({ length: 300 }, (_, i) => `- bullet ${i} (unresolved)   `);
    const out = truncateSummary(lines.join("\n"));
    const beforeMarker = out.split("\n").slice(0, -1).join("\n");
    expect(beforeMarker).toBe(beforeMarker.trimEnd());
  });
});
