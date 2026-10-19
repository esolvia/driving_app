/**
 * Tests for the rage/speak endpoint helpers.
 *
 * All checks run against pure functions extracted from the route
 * (isBlankTranscript, SpeakRageLineBody schema) — no live TTS connection or
 * HTTP server is needed.
 *
 * Covers:
 *  - SpeakRageLineBody: valid bodies parse cleanly
 *  - SpeakRageLineBody: empty text is valid at the schema level;
 *    the route-level guard (isBlankTranscript) returns 400 before TTS is called
 *  - SpeakRageLineBody: whitespace-only text is valid for the same reason
 *  - SpeakRageLineBody: missing text field fails validation
 *  - SpeakRageLineBody: retired client voice labels are stripped
 *  - isBlankTranscript applied to speak text: empty → true; whitespace → true; real text → false
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";

import { isBlankTranscript, isSpeakTextTooLong, SPEAK_TEXT_MAX_LENGTH } from "./rage";
import { SpeakRageLineBody } from "@workspace/api-zod";

// ---------------------------------------------------------------------------
// SpeakRageLineBody — valid inputs
// ---------------------------------------------------------------------------

describe("SpeakRageLineBody — valid inputs", () => {
  it("parses a fully specified body", () => {
    const result = SpeakRageLineBody.safeParse({
      text: "Watch where you're going, genius!",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.text).toBe("Watch where you're going, genius!");
    }
  });

  it("parses the required text field", () => {
    const result = SpeakRageLineBody.safeParse({
      text: "Move it!",
    });
    expect(result.success).toBe(true);
  });

  it("accepts empty text at the schema level — route guard rejects it before TTS", () => {
    const result = SpeakRageLineBody.safeParse({ text: "" });
    expect(result.success).toBe(true);
  });

  it("accepts whitespace-only text at the schema level — same reason as empty", () => {
    const result = SpeakRageLineBody.safeParse({ text: "   \t\n" });
    expect(result.success).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// SpeakRageLineBody — invalid inputs
// ---------------------------------------------------------------------------

describe("SpeakRageLineBody — invalid inputs", () => {
  it("rejects a body missing text", () => {
    const result = SpeakRageLineBody.safeParse({ characterHint: "buddy" });
    expect(result.success).toBe(false);
  });

  it("rejects text as a non-string", () => {
    const result = SpeakRageLineBody.safeParse({ text: 42 });
    expect(result.success).toBe(false);
  });

  it("rejects a completely empty body", () => {
    const result = SpeakRageLineBody.safeParse({});
    expect(result.success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// SpeakRageLineBody — optional fields
// ---------------------------------------------------------------------------

describe("SpeakRageLineBody — retired fields", () => {
  it("does not expose a voice property", () => {
    const result = SpeakRageLineBody.safeParse({ text: "Stay in your lane!" });
    expect(result.success).toBe(true);
    if (result.success) expect("voice" in result.data).toBe(false);
  });

  it("strips a legacy voice property instead of forwarding it", () => {
    const result = SpeakRageLineBody.safeParse({
      text: "Stay in your lane!",
      voice: "shimmer",
    });
    expect(result.success).toBe(true);
    if (result.success) expect("voice" in result.data).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// isBlankTranscript applied to speak text — route-level guard
//
// When isBlankTranscript(text) is true the speak handler returns 400 without
// contacting any TTS provider.  These tests verify the predicate that drives
// that guard so we can prove the guard fires correctly for every blank variant.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// SPEAK_TEXT_MAX_LENGTH — constant value and isSpeakTextTooLong guard
// ---------------------------------------------------------------------------

describe("SPEAK_TEXT_MAX_LENGTH — constant sanity check", () => {
  it("is a positive integer", () => {
    expect(SPEAK_TEXT_MAX_LENGTH).toBeGreaterThan(0);
    expect(Number.isInteger(SPEAK_TEXT_MAX_LENGTH)).toBe(true);
  });

  it("is 1000 — the agreed cap for TTS cost control", () => {
    expect(SPEAK_TEXT_MAX_LENGTH).toBe(1_000);
  });
});

describe("isSpeakTextTooLong — length guard", () => {
  it("returns false for text at exactly the limit", () => {
    const text = "a".repeat(SPEAK_TEXT_MAX_LENGTH);
    expect(isSpeakTextTooLong(text)).toBe(false);
  });

  it("returns true for text one character over the limit — guard fires", () => {
    const text = "a".repeat(SPEAK_TEXT_MAX_LENGTH + 1);
    expect(isSpeakTextTooLong(text)).toBe(true);
  });

  it("returns true for text well over the limit", () => {
    const text = "a".repeat(SPEAK_TEXT_MAX_LENGTH * 2);
    expect(isSpeakTextTooLong(text)).toBe(true);
  });

  it("returns false for normal short speak text", () => {
    expect(isSpeakTextTooLong("Watch where you're going, genius!")).toBe(false);
  });

  it("returns false for an empty string — blank guard handles that separately", () => {
    expect(isSpeakTextTooLong("")).toBe(false);
  });
});

describe("isBlankTranscript applied to speak text — blank guard", () => {
  it("returns true for an empty string — guard fires, TTS is never called", () => {
    expect(isBlankTranscript("")).toBe(true);
  });

  it("returns true for a whitespace-only string (spaces)", () => {
    expect(isBlankTranscript("   ")).toBe(true);
  });

  it("returns true for a whitespace-only string (tabs and newlines)", () => {
    expect(isBlankTranscript("  \t\n  ")).toBe(true);
  });

  it("returns false for real text — guard does not fire, TTS proceeds", () => {
    expect(isBlankTranscript("You drive like you're asleep!")).toBe(false);
  });

  it("returns false when real text has surrounding whitespace", () => {
    expect(isBlankTranscript("  Get off your phone!  ")).toBe(false);
  });

  it("returns false for a single non-whitespace character", () => {
    expect(isBlankTranscript("!")).toBe(false);
  });
});
