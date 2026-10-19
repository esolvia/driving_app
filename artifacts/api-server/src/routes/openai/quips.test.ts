/**
 * Tests for the blank-input guard on the /openai/rage/quips handler.
 *
 * All checks run against pure functions and the Zod schema — no live OpenAI
 * connection or HTTP server is needed.
 *
 * Covers:
 *  - GenerateRageQuipBody: valid bodies parse cleanly
 *  - GenerateRageQuipBody: blank event is valid at the schema level;
 *    the route-level guard (isBlankTranscript) returns 400 before OpenAI is called
 *  - GenerateRageQuipBody: whitespace-only context is valid at the schema level;
 *    the route-level guard returns 400 before OpenAI is called
 *  - GenerateRageQuipBody: missing event fails schema validation
 *  - GenerateRageQuipBody: rageLevel outside 1–3 fails schema validation
 *  - isBlankTranscript: reused as the guard for both event and context
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";

import {
  isBlankTranscript,
  isQuipEventTooLong,
  isQuipContextTooLong,
  QUIP_EVENT_MAX_LENGTH,
  QUIP_CONTEXT_MAX_LENGTH,
} from "./rage";
import { GenerateRageQuipBody } from "@workspace/api-zod";

// ---------------------------------------------------------------------------
// GenerateRageQuipBody — valid inputs
// ---------------------------------------------------------------------------

describe("GenerateRageQuipBody — valid inputs", () => {
  it("parses a minimal valid body", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "wrong_turn",
      rageLevel: 2,
    });
    expect(result.success).toBe(true);
  });

  it("parses a fully specified body", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "arrival",
      rageLevel: 3,
      context: "Arrived at Home Depot",
      badDayMode: false,
      grudgeLevel: 2,
      moodTone: "sarcastic",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.event).toBe("arrival");
      expect(result.data.rageLevel).toBe(3);
      expect(result.data.context).toBe("Arrived at Home Depot");
    }
  });

  it("accepts rageLevel 1 (minimum)", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 1,
    });
    expect(result.success).toBe(true);
  });

  it("accepts rageLevel 3 (maximum)", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 3,
    });
    expect(result.success).toBe(true);
  });

  it("accepts a blank event — schema does not enforce non-blank (route guard does)", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "",
      rageLevel: 2,
    });
    expect(result.success).toBe(true);
  });

  it("accepts a whitespace-only context — schema does not enforce non-blank (route guard does)", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "reroute",
      rageLevel: 2,
      context: "   ",
    });
    expect(result.success).toBe(true);
  });

  it("accepts badDayMode: true", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
      badDayMode: true,
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.badDayMode).toBe(true);
  });

  it("grudgeLevel and moodTone are optional and forwarded when provided", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "wrong_turn",
      rageLevel: 2,
      grudgeLevel: 4,
      moodTone: "bitter",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.grudgeLevel).toBe(4);
      expect(result.data.moodTone).toBe("bitter");
    }
  });
});

// ---------------------------------------------------------------------------
// GenerateRageQuipBody — invalid inputs
// ---------------------------------------------------------------------------

describe("GenerateRageQuipBody — invalid inputs", () => {
  it("rejects a body missing event", () => {
    const result = GenerateRageQuipBody.safeParse({ rageLevel: 2 });
    expect(result.success).toBe(false);
  });

  it("rejects a body missing rageLevel", () => {
    const result = GenerateRageQuipBody.safeParse({ event: "greeting" });
    expect(result.success).toBe(false);
  });

  it("rejects rageLevel 0 (below minimum)", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 0,
    });
    expect(result.success).toBe(false);
  });

  it("rejects rageLevel 4 (above maximum)", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 4,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a non-integer rageLevel", () => {
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 1.5,
    });
    expect(result.success).toBe(false);
  });

  it("rejects a completely empty body", () => {
    const result = GenerateRageQuipBody.safeParse({});
    expect(result.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Route-level guards — blank event and blank context
//
// The handler calls isBlankTranscript(event) and isBlankTranscript(context)
// before touching OpenAI. These tests verify the guard function behaves
// exactly as the route expects — no HTTP server required.
// ---------------------------------------------------------------------------

describe("quips blank-input guard — event", () => {
  it("isBlankTranscript('') is true → route returns 400 before OpenAI", () => {
    expect(isBlankTranscript("")).toBe(true);
  });

  it("isBlankTranscript('   ') is true → route returns 400 before OpenAI", () => {
    expect(isBlankTranscript("   ")).toBe(true);
  });

  it("isBlankTranscript('\\t\\n') is true → route returns 400 before OpenAI", () => {
    expect(isBlankTranscript("\t\n")).toBe(true);
  });

  it("isBlankTranscript('wrong_turn') is false → route proceeds", () => {
    expect(isBlankTranscript("wrong_turn")).toBe(false);
  });

  it("isBlankTranscript('greeting') is false → route proceeds", () => {
    expect(isBlankTranscript("greeting")).toBe(false);
  });

  it("isBlankTranscript('arrival') is false → route proceeds", () => {
    expect(isBlankTranscript("arrival")).toBe(false);
  });
});

describe("quips blank-input guard — context", () => {
  it("undefined context bypasses the guard entirely — no 400", () => {
    // The route only calls isBlankTranscript(context) when context !== undefined.
    // When context is undefined the guard is skipped and the route proceeds.
    expect(isBlankTranscript("")).toBe(true); // sanity: blank would be caught
    const context = undefined;
    const guarded = context !== undefined && isBlankTranscript(context);
    expect(guarded).toBe(false); // undefined → guard does NOT fire → no 400
  });

  it("blank string context triggers the guard → 400", () => {
    const context = "";
    const guarded = context !== undefined && isBlankTranscript(context);
    expect(guarded).toBe(true);
  });

  it("whitespace-only context triggers the guard → 400", () => {
    const context = "   \t\n";
    const guarded = context !== undefined && isBlankTranscript(context);
    expect(guarded).toBe(true);
  });

  it("real context does not trigger the guard → route proceeds", () => {
    const context = "Turning onto Main St in 200 ft";
    const guarded = context !== undefined && isBlankTranscript(context);
    expect(guarded).toBe(false);
  });

  it("single non-whitespace char context does not trigger the guard", () => {
    const context = "x";
    const guarded = context !== undefined && isBlankTranscript(context);
    expect(guarded).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isQuipEventTooLong — length cap guard for event
// ---------------------------------------------------------------------------

describe("isQuipEventTooLong — length cap guard", () => {
  it("returns false for a short event string", () => {
    expect(isQuipEventTooLong("wrong_turn")).toBe(false);
  });

  it("returns false for an event exactly at the cap", () => {
    const atCap = "a".repeat(QUIP_EVENT_MAX_LENGTH);
    expect(isQuipEventTooLong(atCap)).toBe(false);
  });

  it("returns true for an event one character over the cap", () => {
    const overCap = "a".repeat(QUIP_EVENT_MAX_LENGTH + 1);
    expect(isQuipEventTooLong(overCap)).toBe(true);
  });

  it("returns true for a very long event string (1 000 chars)", () => {
    expect(isQuipEventTooLong("x".repeat(1_000))).toBe(true);
  });

  it("returns false for an empty string (blank guard fires first)", () => {
    expect(isQuipEventTooLong("")).toBe(false);
  });

  it("cap constant is 200", () => {
    expect(QUIP_EVENT_MAX_LENGTH).toBe(200);
  });
});

// ---------------------------------------------------------------------------
// isQuipContextTooLong — length cap guard for context
// ---------------------------------------------------------------------------

describe("isQuipContextTooLong — length cap guard", () => {
  it("returns false for a short context string", () => {
    expect(isQuipContextTooLong("Turning onto Main St in 200 ft")).toBe(false);
  });

  it("returns false for a context exactly at the cap", () => {
    const atCap = "a".repeat(QUIP_CONTEXT_MAX_LENGTH);
    expect(isQuipContextTooLong(atCap)).toBe(false);
  });

  it("returns true for a context one character over the cap", () => {
    const overCap = "a".repeat(QUIP_CONTEXT_MAX_LENGTH + 1);
    expect(isQuipContextTooLong(overCap)).toBe(true);
  });

  it("returns true for a very long context string (5 000 chars)", () => {
    expect(isQuipContextTooLong("x".repeat(5_000))).toBe(true);
  });

  it("returns false for an empty string (blank guard fires first)", () => {
    expect(isQuipContextTooLong("")).toBe(false);
  });

  it("cap constant is 500", () => {
    expect(QUIP_CONTEXT_MAX_LENGTH).toBe(500);
  });

  it("undefined context bypasses the guard entirely — route skips the check", () => {
    // The route only calls isQuipContextTooLong when context !== undefined.
    const context = undefined;
    const guarded = context !== undefined && isQuipContextTooLong(context);
    expect(guarded).toBe(false);
  });
});
