/**
 * Tests for the rage/messages (text-chat) and rage/voice-messages endpoint
 * history cap and per-turn content truncation, and the voice-messages
 * blank-audio guard.
 *
 * All checks run against pure functions extracted from the route
 * (isHistoryTooLong, VOICE_HISTORY_MAX_CHARS, truncateTurnContent,
 * MAX_HISTORY_TURN_CHARS, historyMessages, isAudioTooShort,
 * MIN_VOICE_AUDIO_BYTES) — no live OpenAI connection or HTTP server is needed.
 *
 * Covers:
 *  - isHistoryTooLong: undefined / empty history → false
 *  - isHistoryTooLong: total chars exactly at cap → false
 *  - isHistoryTooLong: total chars one over the cap → true
 *  - isHistoryTooLong: single very long turn → true
 *  - isHistoryTooLong: many short turns that add up past the cap → true
 *  - isHistoryTooLong: mixed roles are counted equally
 *  - VOICE_HISTORY_MAX_CHARS constant is 10 000
 *  - truncateTurnContent: content within limit is returned unchanged
 *  - truncateTurnContent: content exactly at the limit is returned unchanged
 *  - truncateTurnContent: content over the limit is sliced to MAX_HISTORY_TURN_CHARS
 *  - truncateTurnContent: applies to both user and assistant turns (voice-chat path)
 *  - MAX_HISTORY_TURN_CHARS constant is 1 000
 *  - historyMessages: caps at 12 turns, returns the last 12
 *  - isAudioTooShort: empty buffer → true (guard fires, OpenAI never reached)
 *  - isAudioTooShort: buffer below threshold → true
 *  - isAudioTooShort: buffer exactly at threshold → false
 *  - isAudioTooShort: buffer above threshold → false
 *  - MIN_VOICE_AUDIO_BYTES constant is 1 000
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";

import {
  isHistoryTooLong,
  VOICE_HISTORY_MAX_CHARS,
  truncateTurnContent,
  MAX_HISTORY_TURN_CHARS,
  historyMessages,
  isAudioTooShort,
  MIN_VOICE_AUDIO_BYTES,
} from "./rage";
import {
  SendRageMessageBody,
  SEND_RAGE_MESSAGE_CONTENT_MAX_CHARS,
} from "@workspace/api-zod";

// ---------------------------------------------------------------------------
// Text-chat messages endpoint — history cap boundary tests
// ---------------------------------------------------------------------------

describe("messages endpoint — isHistoryTooLong: history absent or empty", () => {
  it("returns false for undefined history", () => {
    expect(isHistoryTooLong(undefined)).toBe(false);
  });

  it("returns false for an empty array", () => {
    expect(isHistoryTooLong([])).toBe(false);
  });
});

describe("messages endpoint — isHistoryTooLong: at and around the cap", () => {
  it("returns false when total content is exactly at the cap", () => {
    const atCap = [
      { role: "user" as const, content: "a".repeat(VOICE_HISTORY_MAX_CHARS) },
    ];
    expect(isHistoryTooLong(atCap)).toBe(false);
  });

  it("returns true when total content is one character over the cap", () => {
    const overCap = [
      {
        role: "user" as const,
        content: "a".repeat(VOICE_HISTORY_MAX_CHARS + 1),
      },
    ];
    expect(isHistoryTooLong(overCap)).toBe(true);
  });

  it("returns true for a single very long turn", () => {
    const huge = [
      { role: "assistant" as const, content: "x".repeat(50_000) },
    ];
    expect(isHistoryTooLong(huge)).toBe(true);
  });

  it("returns true when many short turns add up past the cap", () => {
    // 20 turns × 600 chars = 12 000 > 10 000
    const history = Array.from({ length: 20 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: "a".repeat(600),
    }));
    expect(isHistoryTooLong(history)).toBe(true);
  });

  it("returns false when many short turns stay under the cap", () => {
    // 10 turns × 100 chars = 1 000 < 10 000
    const history = Array.from({ length: 10 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: "a".repeat(100),
    }));
    expect(isHistoryTooLong(history)).toBe(false);
  });
});

describe("messages endpoint — isHistoryTooLong: roles counted equally", () => {
  it("counts assistant turns in the total", () => {
    // split the over-cap content across user + assistant turns
    const half = Math.floor(VOICE_HISTORY_MAX_CHARS / 2) + 1;
    const history = [
      { role: "user" as const, content: "a".repeat(half) },
      { role: "assistant" as const, content: "b".repeat(half) },
    ];
    expect(isHistoryTooLong(history)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Constant sanity check
// ---------------------------------------------------------------------------

describe("VOICE_HISTORY_MAX_CHARS constant (text-chat)", () => {
  it("is 10 000", () => {
    expect(VOICE_HISTORY_MAX_CHARS).toBe(10_000);
  });
});

// ---------------------------------------------------------------------------
// voice-messages path — per-turn content truncation
// ---------------------------------------------------------------------------

describe("voice-messages endpoint — truncateTurnContent: content within limit", () => {
  it("returns the content unchanged when it is shorter than the cap", () => {
    const short = "a".repeat(MAX_HISTORY_TURN_CHARS - 1);
    expect(truncateTurnContent(short)).toBe(short);
  });

  it("returns the content unchanged when it is exactly at the cap", () => {
    const exact = "b".repeat(MAX_HISTORY_TURN_CHARS);
    expect(truncateTurnContent(exact)).toBe(exact);
  });
});

describe("voice-messages endpoint — truncateTurnContent: content over the limit", () => {
  it("slices content that exceeds MAX_HISTORY_TURN_CHARS", () => {
    const over = "c".repeat(MAX_HISTORY_TURN_CHARS + 500);
    const result = truncateTurnContent(over);
    expect(result.length).toBe(MAX_HISTORY_TURN_CHARS);
    expect(result).toBe("c".repeat(MAX_HISTORY_TURN_CHARS));
  });

  it("preserves the leading characters and drops the tail", () => {
    const content = "x".repeat(MAX_HISTORY_TURN_CHARS) + "OVERFLOW";
    const result = truncateTurnContent(content);
    expect(result).not.toContain("OVERFLOW");
    expect(result.length).toBe(MAX_HISTORY_TURN_CHARS);
  });
});

describe("voice-messages endpoint — truncateTurnContent: applies to both roles", () => {
  it("truncates an oversized user turn (voice-chat history path)", () => {
    const userContent = "u".repeat(MAX_HISTORY_TURN_CHARS + 200);
    expect(truncateTurnContent(userContent).length).toBe(MAX_HISTORY_TURN_CHARS);
  });

  it("truncates an oversized assistant turn (voice-chat history path)", () => {
    const assistantContent = "a".repeat(MAX_HISTORY_TURN_CHARS * 3);
    expect(truncateTurnContent(assistantContent).length).toBe(MAX_HISTORY_TURN_CHARS);
  });
});

// ---------------------------------------------------------------------------
// Constant sanity check — per-turn cap
// ---------------------------------------------------------------------------

describe("MAX_HISTORY_TURN_CHARS constant (voice-chat)", () => {
  it("is 1 000", () => {
    expect(MAX_HISTORY_TURN_CHARS).toBe(1_000);
  });
});

// ---------------------------------------------------------------------------
// historyMessages — 12-turn cap
// ---------------------------------------------------------------------------

describe("historyMessages — turn count cap", () => {
  it("returns an empty array for undefined history", () => {
    expect(historyMessages(undefined)).toEqual([]);
  });

  it("returns an empty array for an empty history array", () => {
    expect(historyMessages([])).toEqual([]);
  });

  it("keeps all turns when history is exactly 12 turns", () => {
    const history = Array.from({ length: 12 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `turn ${i}`,
    }));
    const result = historyMessages(history);
    expect(result).toHaveLength(12);
    // The content should match the original (all within per-turn char limit)
    expect(result[0].content).toBe("turn 0");
    expect(result[11].content).toBe("turn 11");
  });

  it("caps history longer than 12 turns to the last 12", () => {
    const history = Array.from({ length: 20 }, (_, i) => ({
      role: (i % 2 === 0 ? "user" : "assistant") as "user" | "assistant",
      content: `turn ${i}`,
    }));
    const result = historyMessages(history);
    expect(result).toHaveLength(12);
    // Should be the last 12 turns (indices 8–19)
    expect(result[0].content).toBe("turn 8");
    expect(result[11].content).toBe("turn 19");
  });
});

// ---------------------------------------------------------------------------
// voice-messages endpoint — blank-audio guard
// The guard runs on the decoded Buffer *before* any OpenAI call is made.
// ---------------------------------------------------------------------------

describe("voice-messages endpoint — isAudioTooShort: empty and undersized buffers", () => {
  it("returns true for an empty buffer (guard fires, OpenAI never reached)", () => {
    expect(isAudioTooShort(Buffer.alloc(0))).toBe(true);
  });

  it("returns true for a buffer with 1 byte", () => {
    expect(isAudioTooShort(Buffer.alloc(1))).toBe(true);
  });

  it("returns true for a buffer one byte below the threshold", () => {
    expect(isAudioTooShort(Buffer.alloc(MIN_VOICE_AUDIO_BYTES - 1))).toBe(true);
  });
});

describe("voice-messages endpoint — isAudioTooShort: at and above the threshold", () => {
  it("returns false when the buffer is exactly at the threshold", () => {
    expect(isAudioTooShort(Buffer.alloc(MIN_VOICE_AUDIO_BYTES))).toBe(false);
  });

  it("returns false for a realistically-sized audio payload", () => {
    // ~1 second of PCM16 @ 16 kHz mono ≈ 32 000 bytes
    expect(isAudioTooShort(Buffer.alloc(32_000))).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Constant sanity check — audio minimum
// ---------------------------------------------------------------------------

describe("MIN_VOICE_AUDIO_BYTES constant (voice-messages guard)", () => {
  it("is 1 000", () => {
    expect(MIN_VOICE_AUDIO_BYTES).toBe(1_000);
  });
});

// ---------------------------------------------------------------------------
// SendRageMessageBody — content max-length constraint
// ---------------------------------------------------------------------------

const VALID_BASE = { rageLevel: 1 };

describe("SendRageMessageBody — content max-length: passing cases", () => {
  it("accepts content exactly at the 2 000-char limit", () => {
    const result = SendRageMessageBody.safeParse({
      ...VALID_BASE,
      content: "a".repeat(SEND_RAGE_MESSAGE_CONTENT_MAX_CHARS),
    });
    expect(result.success).toBe(true);
  });

  it("accepts a short normal message", () => {
    const result = SendRageMessageBody.safeParse({
      ...VALID_BASE,
      content: "Why is this light still red?",
    });
    expect(result.success).toBe(true);
  });
});

describe("SendRageMessageBody — content max-length: rejection cases", () => {
  it("rejects content one character over the limit", () => {
    const result = SendRageMessageBody.safeParse({
      ...VALID_BASE,
      content: "a".repeat(SEND_RAGE_MESSAGE_CONTENT_MAX_CHARS + 1),
    });
    expect(result.success).toBe(false);
  });

  it("rejects a very long message (10 000 chars)", () => {
    const result = SendRageMessageBody.safeParse({
      ...VALID_BASE,
      content: "x".repeat(10_000),
    });
    expect(result.success).toBe(false);
  });
});

describe("SEND_RAGE_MESSAGE_CONTENT_MAX_CHARS constant", () => {
  it("is 2 000", () => {
    expect(SEND_RAGE_MESSAGE_CONTENT_MAX_CHARS).toBe(2_000);
  });
});
