/**
 * Tests for the rage/rant endpoint helpers.
 *
 * All checks run against pure functions extracted from the route
 * (rageRantPrompt, GenerateRageRantBody schema, isBlankTranscript) — no live
 * OpenAI connection or HTTP server is needed.
 *
 * Covers:
 *  - rageRantPrompt: ALLY MODE content present at every rage level
 *  - rageRantPrompt: driverName is injected when provided, omitted when not
 *  - rageRantPrompt: all three rage levels produce distinct prompts
 *  - GenerateRageRantBody: valid bodies parse cleanly
 *  - GenerateRageRantBody: empty transcript is valid at the schema level;
 *    the route-level guard (isBlankTranscript) returns 400 before OpenAI is called
 *  - GenerateRageRantBody: whitespace-only transcript is valid for the same reason
 *  - GenerateRageRantBody: missing transcript field fails validation
 *  - GenerateRageRantBody: rageLevel below 1 or above 3 fails validation
 *  - GenerateRageRantBody: voice and driverName are optional
 *  - isBlankTranscript: empty string → true; whitespace-only → true; real text → false
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";

import {
  rageRantPrompt,
  rageRantPromptFromProfile,
  BAD_DAY_RANT_ADDENDUM,
  KAREN_DEFAULTS,
  type CompanionProfile,
} from "./persona";
import { isBlankTranscript, isTranscriptTooLong, RANT_TRANSCRIPT_MAX_LENGTH } from "./rage";
import { GenerateRageRantBody } from "@workspace/api-zod";

// ---------------------------------------------------------------------------
// rageRantPrompt — content and ALLY MODE markers
// ---------------------------------------------------------------------------

describe("rageRantPrompt — ALLY MODE content", () => {
  it("contains ALLY MODE marker at level 1", () => {
    expect(rageRantPrompt(1)).toContain("ALLY MODE");
  });

  it("contains ALLY MODE marker at level 2", () => {
    expect(rageRantPrompt(2)).toContain("ALLY MODE");
  });

  it("contains ALLY MODE marker at level 3", () => {
    expect(rageRantPrompt(3)).toContain("ALLY MODE");
  });

  it("tells Rager to explode on the driver's behalf", () => {
    expect(rageRantPrompt(2)).toContain("EXPLODE on their behalf");
  });

  it("explicitly forbids insulting the driver being helped", () => {
    const prompt = rageRantPrompt(2);
    expect(prompt).toContain("NOT at the person you're navigating for");
  });

  it("requests ~60 seconds of output", () => {
    const prompt = rageRantPrompt(2);
    expect(prompt).toContain("60 seconds");
  });

  it("does NOT give directions — explicit prohibition", () => {
    const prompt = rageRantPrompt(2);
    expect(prompt).toContain("Do NOT give directions");
  });
});

// ---------------------------------------------------------------------------
// rageRantPrompt — driverName injection
// ---------------------------------------------------------------------------

describe("rageRantPrompt — driverName", () => {
  it("includes the driver's name when provided", () => {
    const prompt = rageRantPrompt(2, "Jordan");
    expect(prompt).toContain("Jordan");
    expect(prompt).toContain("use it");
  });

  it("does NOT include a name clause when driverName is omitted", () => {
    const prompt = rageRantPrompt(2);
    expect(prompt).not.toContain("The driver's name is");
  });

  it("does NOT include a name clause when driverName is undefined", () => {
    const prompt = rageRantPrompt(2, undefined);
    expect(prompt).not.toContain("The driver's name is");
  });

  it("name appears at the end of the prompt", () => {
    const prompt = rageRantPrompt(2, "Alex");
    expect(prompt.trimEnd()).toMatch(/Alex.*use it\.?$/s);
  });
});

// ---------------------------------------------------------------------------
// rageRantPrompt — levels produce distinct prompts
// ---------------------------------------------------------------------------

describe("rageRantPrompt — rage levels are distinct", () => {
  it("level 1 and level 2 produce different prompts", () => {
    expect(rageRantPrompt(1)).not.toBe(rageRantPrompt(2));
  });

  it("level 2 and level 3 produce different prompts", () => {
    expect(rageRantPrompt(2)).not.toBe(rageRantPrompt(3));
  });

  it("level 1 and level 3 produce different prompts", () => {
    expect(rageRantPrompt(1)).not.toBe(rageRantPrompt(3));
  });

  it("unknown level falls back gracefully (returns non-empty string)", () => {
    const prompt = rageRantPrompt(99);
    expect(typeof prompt).toBe("string");
    expect(prompt.length).toBeGreaterThan(0);
    expect(prompt).toContain("ALLY MODE");
  });
});

// ---------------------------------------------------------------------------
// rageRantPromptFromProfile — bad-day mode must not shatter gentle companions
// ---------------------------------------------------------------------------

const zenProfile: CompanionProfile = {
  character_type: "coach",
  cultural_voice: "american",
  sex: "female",
  age_bracket: "middle",
  personality_dial: 90,
  tone_dial: 20,
  profanity_level: "none",
  sexual_content_level: "none",
  frequency_dial: 40,
  companion_name: "Sage",
};

describe("rageRantPromptFromProfile — bad-day mode", () => {
  it("non-Karen profile in bad-day mode gets the protective addendum, not nuclear rage", () => {
    const prompt = rageRantPromptFromProfile(zenProfile, undefined, null, null, true);
    expect(prompt).toContain("PROTECTIVE ALLY (BAD DAY)");
    expect(prompt).not.toContain("ALLY MODE ACTIVATED");
    expect(prompt).not.toContain("pure nuclear rage");
  });

  it("protective addendum keeps fury aimed outward and forbids criticizing the driver", () => {
    expect(BAD_DAY_RANT_ADDENDUM).toContain("NEVER at the person you're riding with");
    expect(BAD_DAY_RANT_ADDENDUM).toContain("Do NOT criticize the driver");
    expect(BAD_DAY_RANT_ADDENDUM).toContain("Do NOT give directions");
  });

  it("non-Karen profile WITHOUT bad-day mode still gets the full nuclear rant", () => {
    const prompt = rageRantPromptFromProfile(zenProfile, undefined, null, null, false);
    expect(prompt).toContain("ALLY MODE ACTIVATED");
    expect(prompt).not.toContain("PROTECTIVE ALLY (BAD DAY)");
  });

  it("badDayMode omitted behaves like false (nuclear rant)", () => {
    const prompt = rageRantPromptFromProfile(zenProfile);
    expect(prompt).toContain("ALLY MODE ACTIVATED");
  });

  it("Karen keeps the nuclear rant even in bad-day mode — her fury is outward/protective", () => {
    const prompt = rageRantPromptFromProfile(KAREN_DEFAULTS, undefined, null, null, true);
    expect(prompt).toContain("ALLY MODE ACTIVATED");
    expect(prompt).not.toContain("PROTECTIVE ALLY (BAD DAY)");
  });

  it("driver name is still injected in the bad-day protective variant", () => {
    const prompt = rageRantPromptFromProfile(zenProfile, "Jordan", null, null, true);
    expect(prompt).toContain("The driver's name is Jordan");
  });
});

describe("GenerateRageRantBody — badDayMode field", () => {
  it("accepts badDayMode: true", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They cut me off!",
      rageLevel: 2,
      badDayMode: true,
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.badDayMode).toBe(true);
  });

  it("badDayMode is optional", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They cut me off!",
      rageLevel: 2,
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.badDayMode).toBeUndefined();
  });

  it("rejects badDayMode as a non-boolean", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They cut me off!",
      rageLevel: 2,
      badDayMode: "yes",
    });
    expect(result.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isBlankTranscript — route-level guard (no OpenAI call when transcript blank)
// ---------------------------------------------------------------------------

describe("isBlankTranscript — blank-transcript guard", () => {
  it("returns true for an empty string", () => {
    expect(isBlankTranscript("")).toBe(true);
  });

  it("returns true for a whitespace-only string (spaces)", () => {
    expect(isBlankTranscript("   ")).toBe(true);
  });

  it("returns true for a whitespace-only string (tabs and newlines)", () => {
    expect(isBlankTranscript("  \t\n  ")).toBe(true);
  });

  it("returns false for a real transcript", () => {
    expect(isBlankTranscript("some jerk cut me off")).toBe(false);
  });

  it("returns false for a transcript that is only leading/trailing whitespace around real text", () => {
    expect(isBlankTranscript("  they ran a red light  ")).toBe(false);
  });

  it("returns false for a single non-whitespace character", () => {
    expect(isBlankTranscript("x")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isTranscriptTooLong — length cap guard
// ---------------------------------------------------------------------------

describe("isTranscriptTooLong — length cap guard", () => {
  it("returns false for a short transcript", () => {
    expect(isTranscriptTooLong("some jerk cut me off")).toBe(false);
  });

  it("returns false for a transcript exactly at the cap", () => {
    const atCap = "a".repeat(RANT_TRANSCRIPT_MAX_LENGTH);
    expect(isTranscriptTooLong(atCap)).toBe(false);
  });

  it("returns true for a transcript one character over the cap", () => {
    const overCap = "a".repeat(RANT_TRANSCRIPT_MAX_LENGTH + 1);
    expect(isTranscriptTooLong(overCap)).toBe(true);
  });

  it("returns true for a very long transcript (10 000 chars)", () => {
    const huge = "x".repeat(10_000);
    expect(isTranscriptTooLong(huge)).toBe(true);
  });

  it("returns false for an empty string (blank guard fires first)", () => {
    expect(isTranscriptTooLong("")).toBe(false);
  });

  it("cap constant is 2000", () => {
    expect(RANT_TRANSCRIPT_MAX_LENGTH).toBe(2_000);
  });
});

// ---------------------------------------------------------------------------
// GenerateRageRantBody schema — validates the body the /openai/rage/rant route
// parses before calling OpenAI. A parse failure causes the route to return 400.
// ---------------------------------------------------------------------------

describe("GenerateRageRantBody — valid inputs", () => {
  it("parses a fully specified body", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "Some jerk cut me off doing 80 in a school zone!",
      rageLevel: 3,
      driverName: "Jordan",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.transcript).toBe("Some jerk cut me off doing 80 in a school zone!");
      expect(result.data.rageLevel).toBe(3);
      expect(result.data.driverName).toBe("Jordan");
    }
  });

  it("parses with only the required fields", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They ran a red light!",
      rageLevel: 1,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect("voice" in result.data).toBe(false);
      expect(result.data.driverName).toBeUndefined();
    }
  });

  it("accepts empty transcript at the schema level — route guard (isBlankTranscript) returns 400 before OpenAI is called", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "",
      rageLevel: 2,
    });
    expect(result.success).toBe(true);
  });

  it("accepts whitespace-only transcript at the schema level — same reason as empty", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "   \t\n  ",
      rageLevel: 2,
    });
    expect(result.success).toBe(true);
  });

  it("strips a legacy voice field", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "Tailgater at 70mph!",
      rageLevel: 2,
      voice: "coral",
    });
    expect(result.success).toBe(true);
    if (result.success) expect("voice" in result.data).toBe(false);
  });

  it("driverName is optional", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They honked for 10 seconds straight.",
      rageLevel: 1,
    });
    expect(result.success).toBe(true);
  });
});

describe("GenerateRageRantBody — invalid inputs (each causes the route to return 400)", () => {
  it("rejects a body missing transcript — route returns 400, not a 502 or 500", () => {
    const result = GenerateRageRantBody.safeParse({
      rageLevel: 2,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a completely empty body", () => {
    const result = GenerateRageRantBody.safeParse({});
    expect(result.success).toBe(false);
  });

  it("rejects transcript as a non-string", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: 42,
      rageLevel: 2,
    });
    expect(result.success).toBe(false);
  });

  it("rejects rageLevel below 1", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They cut me off!",
      rageLevel: 0,
    });
    expect(result.success).toBe(false);
  });

  it("rejects rageLevel above 3", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They cut me off!",
      rageLevel: 4,
    });
    expect(result.success).toBe(false);
  });

  it("rejects rageLevel as a non-integer float", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They cut me off!",
      rageLevel: 1.5,
    });
    expect(result.success).toBe(false);
  });

  it("rejects rageLevel as a string", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They cut me off!",
      rageLevel: "high",
    });
    expect(result.success).toBe(false);
  });

  it("rejects a missing rageLevel", () => {
    const result = GenerateRageRantBody.safeParse({
      transcript: "They cut me off!",
    });
    expect(result.success).toBe(false);
  });
});
