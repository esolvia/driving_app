/**
 * Guard tests for sample-quote variation (Task 1304).
 *
 * Asserts:
 *  1. SAMPLE_QUOTE_FALLBACKS has ≥ SAMPLE_QUOTE_FALLBACK_MIN entries per
 *     character family — so fallback rotation is actually varied.
 *  2. SAMPLE_QUOTE_SCENARIOS has enough entries to produce observable
 *     variation across successive calls.
 *  3. sampleQuoteUserPrompt() embeds the randomly-chosen scenario text into
 *     the prompt it returns (no silent stripping of the seed).
 *  4. Two successive calls without an explicit context produce prompts that
 *     differ at least some of the time — non-deterministic, so we draw a
 *     reasonable sample and confirm we see at least two distinct prompts.
 *
 * No network calls — all assertions are against in-process logic.
 */

import { describe, it, expect } from "vitest";
import {
  SAMPLE_QUOTE_FALLBACKS,
  SAMPLE_QUOTE_FALLBACK_MIN,
} from "./companion.js";
import {
  SAMPLE_QUOTE_SCENARIOS,
  sampleQuoteUserPrompt,
  VALID_CHARACTER_TYPES,
} from "./openai/persona.js";

// ─── 1. Fallback pool depth ───────────────────────────────────────────────────

describe("SAMPLE_QUOTE_FALLBACKS pool depth", () => {
  it("has an entry for every valid character type (plus 'buddy' for the neutral default)", () => {
    const covered = new Set(Object.keys(SAMPLE_QUOTE_FALLBACKS));
    // Every VALID_CHARACTER_TYPE must have its own pool.
    for (const type of VALID_CHARACTER_TYPES) {
      expect(covered, `missing fallback pool for character_type "${type}"`).toContain(type);
    }
    // 'buddy' is the neutral default returned when character_type is absent.
    expect(covered, 'missing fallback pool for neutral default "buddy"').toContain("buddy");
  });

  it(`has at least ${SAMPLE_QUOTE_FALLBACK_MIN} entries per pool so rotation is meaningful`, () => {
    for (const [type, pool] of Object.entries(SAMPLE_QUOTE_FALLBACKS)) {
      expect(
        pool.length,
        `fallback pool for "${type}" has only ${pool.length} entry/entries — need at least ${SAMPLE_QUOTE_FALLBACK_MIN}`,
      ).toBeGreaterThanOrEqual(SAMPLE_QUOTE_FALLBACK_MIN);
    }
  });

  it("has no empty strings in any pool (a blank fallback is worse than no fallback)", () => {
    for (const [type, pool] of Object.entries(SAMPLE_QUOTE_FALLBACKS)) {
      for (const quote of pool) {
        expect(
          quote.trim().length,
          `empty fallback quote found in pool for "${type}"`,
        ).toBeGreaterThan(0);
      }
    }
  });
});

// ─── 2. Scenario seed pool ────────────────────────────────────────────────────

describe("SAMPLE_QUOTE_SCENARIOS seed pool", () => {
  it("has at least 5 distinct scenarios so variety is meaningful", () => {
    expect(SAMPLE_QUOTE_SCENARIOS.length).toBeGreaterThanOrEqual(5);
    const unique = new Set(SAMPLE_QUOTE_SCENARIOS);
    expect(unique.size).toBe(SAMPLE_QUOTE_SCENARIOS.length); // no duplicates
  });
});

// ─── 3. Prompt embeds the seed ────────────────────────────────────────────────

describe("sampleQuoteUserPrompt seed embedding", () => {
  it("embeds the chosen scenario verbatim in the returned prompt", () => {
    for (const scenario of SAMPLE_QUOTE_SCENARIOS) {
      const prompt = sampleQuoteUserPrompt(scenario);
      expect(prompt, `scenario not found in prompt: "${scenario}"`).toContain(scenario);
    }
  });

  it("uses the caller-supplied context verbatim when provided (no substitution)", () => {
    const custom = "The driver is stuck behind a parade of slow-moving tractors.";
    const prompt = sampleQuoteUserPrompt(custom);
    expect(prompt).toContain(custom);
  });
});

// ─── 4. Non-determinism across calls without explicit context ─────────────────

describe("sampleQuoteUserPrompt produces varied prompts without explicit context", () => {
  it("generates at least 2 distinct prompts across 20 calls (probability of failure: < 10^-18)", () => {
    // With 10 scenarios, the probability that all 20 draws pick the same one
    // is 10 × (1/10)^20 ≈ 10^-19 — negligibly small.
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) {
      seen.add(sampleQuoteUserPrompt());
    }
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });
});
