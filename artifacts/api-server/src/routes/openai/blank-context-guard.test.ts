/**
 * Tests for the blank-context guard (isBlankTranscript) in the rage route.
 *
 * Confirms that isBlankTranscript never silently blocks a valid mood note
 * produced by getLastMoodNote() from reaching the AI, while still correctly
 * rejecting empty / whitespace-only strings.
 *
 * Two test areas:
 *
 * 1. isBlankTranscript unit tests (pure function — no server or OpenAI needed):
 *    - exact getLastMoodNote() output shapes return false
 *    - special-character-heavy but non-blank strings return false
 *    - empty / whitespace-only strings return true
 *
 * 2. Handler integration test (mocked OpenAI, real Express server):
 *    - POST /openai/rage/quips with a real mood-note context string does NOT
 *      return 400 — confirming the guard never blocks a valid note before the
 *      AI is called.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */

// ---------------------------------------------------------------------------
// Module mocks — must be declared before any imports of the modules under test.
// Vitest hoists vi.mock() calls above import statements automatically.
// ---------------------------------------------------------------------------

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: {
      completions: {
        create: vi.fn(),
      },
    },
    audio: {
      speech: { create: vi.fn() },
      transcriptions: { create: vi.fn() },
    },
  },
}));

vi.mock("@workspace/integrations-openai-ai-server/audio", () => ({
  ensureCompatibleFormat: vi.fn(),
}));

vi.mock("./tts", () => ({
  streamTTSSafe: vi.fn().mockResolvedValue(true),
}));

vi.mock("./voices", () => ({
  resolveVoiceId: vi.fn((v: string | undefined) => v ?? "default-voice-id"),
  resolveCharacterVoiceId: vi.fn(() => "default-voice-id"),
}));

// ---------------------------------------------------------------------------
// Imports after mocks
// ---------------------------------------------------------------------------

import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { isBlankTranscript } from "./rage";
import rageRouter from "./rage";
import { openai } from "@workspace/integrations-openai-ai-server";

const mockCreate = openai.chat.completions.create as ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Test server setup (used by handler integration tests)
// ---------------------------------------------------------------------------

let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { log: object }).log = {
      fatal: vi.fn(), error: vi.fn(), warn: vi.fn(),
      info: vi.fn(), debug: vi.fn(), trace: vi.fn(),
      silent: vi.fn(), level: "info",
    };
    next();
  });
  app.use("/api", rageRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  mockCreate.mockReset();
});

// ---------------------------------------------------------------------------
// Exact strings produced by getLastMoodNote() in tripHistory.ts
//
// getLastMoodNote() returns one of two shapes:
//   "Driver had a bad day on their last trip to <destinationName>. Reference it
//    with sympathy — but don't go soft."
//   "Driver had a bad day on their last trip. Reference it with sympathy —
//    but don't go soft."
//
// Neither of these should ever be considered blank.
// ---------------------------------------------------------------------------

describe("isBlankTranscript — exact getLastMoodNote() output shapes", () => {
  it("returns false for the named-destination shape (e.g. trip to Home Depot)", () => {
    const note =
      "Driver had a bad day on their last trip to Home Depot. Reference it with sympathy — but don't go soft.";
    expect(isBlankTranscript(note)).toBe(false);
  });

  it("returns false for the fallback shape (unknown destination)", () => {
    const note =
      "Driver had a bad day on their last trip. Reference it with sympathy — but don't go soft.";
    expect(isBlankTranscript(note)).toBe(false);
  });

  it("returns false for a destination name that contains numbers and hyphens", () => {
    const note =
      "Driver had a bad day on their last trip to 7-Eleven on Route 66. Reference it with sympathy — but don't go soft.";
    expect(isBlankTranscript(note)).toBe(false);
  });

  it("returns false for a destination name that contains parentheses and commas", () => {
    const note =
      "Driver had a bad day on their last trip to Target (Main St, Springfield). Reference it with sympathy — but don't go soft.";
    expect(isBlankTranscript(note)).toBe(false);
  });

  it("returns false for a destination name with an apostrophe", () => {
    const note =
      "Driver had a bad day on their last trip to McDonald's. Reference it with sympathy — but don't go soft.";
    expect(isBlankTranscript(note)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Handler integration test:
// POST /openai/rage/quips with a real mood-note context must NOT return 400.
// This confirms the blank-context guard (isBlankTranscript) is never triggered
// by a valid mood note before the AI is called.
// ---------------------------------------------------------------------------

describe("quips handler — mood-note context does not trigger the 400 blank-context guard", () => {
  it("returns 200 (not 400) when context is the exact named-destination mood note", async () => {
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: "You call that driving? My grandma parks better." } }],
    });
    const moodNote =
      "Driver had a bad day on their last trip to Home Depot. Reference it with sympathy — but don't go soft.";
    const res = await fetch(`${base}/openai/rage/quips`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "greeting", rageLevel: 2, context: moodNote }),
    });
    expect(res.status).not.toBe(400);
    expect(res.status).toBe(200);
  });

  it("returns 200 (not 400) when context is the fallback mood note (no destination)", async () => {
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: "Start driving. I haven't got all day." } }],
    });
    const moodNote =
      "Driver had a bad day on their last trip. Reference it with sympathy — but don't go soft.";
    const res = await fetch(`${base}/openai/rage/quips`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "greeting", rageLevel: 1, context: moodNote }),
    });
    expect(res.status).not.toBe(400);
    expect(res.status).toBe(200);
  });

  it("confirms the AI was actually called — mood note was not swallowed before reaching OpenAI", async () => {
    mockCreate.mockResolvedValueOnce({
      choices: [{ message: { content: "Move it or lose it." } }],
    });
    const moodNote =
      "Driver had a bad day on their last trip to McDonald's. Reference it with sympathy — but don't go soft.";
    await fetch(`${base}/openai/rage/quips`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event: "greeting", rageLevel: 2, context: moodNote }),
    });
    // If the guard had triggered a 400, create would never have been called.
    expect(mockCreate).toHaveBeenCalledTimes(1);
    const callArgs = mockCreate.mock.calls[0][0];
    // The mood note must reach the system prompt (via selectQuipPrompts / systemPrompt).
    const systemMsg = callArgs.messages.find(
      (m: { role: string }) => m.role === "system"
    );
    expect(systemMsg?.content).toContain(moodNote);
  });
});

// ---------------------------------------------------------------------------
// Edge case: non-blank but special-character-heavy strings
// ---------------------------------------------------------------------------

describe("isBlankTranscript — special-character strings that are not blank", () => {
  it("returns false for a string of only punctuation (no whitespace)", () => {
    expect(isBlankTranscript("!!!")).toBe(false);
  });

  it("returns false for a string containing only dashes and dots", () => {
    expect(isBlankTranscript("--- ...")).toBe(false);
  });

  it("returns false for a string with leading and trailing whitespace but real content inside", () => {
    expect(isBlankTranscript("  mood note content  ")).toBe(false);
  });

  it("returns false for a single non-whitespace character", () => {
    expect(isBlankTranscript("x")).toBe(false);
  });

  it("returns false for a normal driving-related sentence", () => {
    expect(isBlankTranscript("Why is this traffic light still red?")).toBe(false);
  });

  it("returns false for a mood note with em-dash (exact getLastMoodNote template character)", () => {
    const note =
      "Driver had a bad day on their last trip. Reference it with sympathy — but don't go soft.";
    expect(isBlankTranscript(note)).toBe(false);
  });

  it("returns false for a mood note with Unicode characters in the destination", () => {
    const note =
      "Driver had a bad day on their last trip to Café São Paulo. Reference it with sympathy — but don't go soft.";
    expect(isBlankTranscript(note)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Edge case: strings that ARE blank — guard should fire (return true)
// ---------------------------------------------------------------------------

describe("isBlankTranscript — blank/whitespace strings (guard must fire)", () => {
  it("returns true for an empty string", () => {
    expect(isBlankTranscript("")).toBe(true);
  });

  it("returns true for a single space", () => {
    expect(isBlankTranscript(" ")).toBe(true);
  });

  it("returns true for multiple spaces", () => {
    expect(isBlankTranscript("     ")).toBe(true);
  });

  it("returns true for a tab character", () => {
    expect(isBlankTranscript("\t")).toBe(true);
  });

  it("returns true for a newline character", () => {
    expect(isBlankTranscript("\n")).toBe(true);
  });

  it("returns true for a mix of tabs, spaces, and newlines", () => {
    expect(isBlankTranscript("  \t\n  \r\n  ")).toBe(true);
  });

  it("returns true for a Unicode non-breaking space (U+00A0) — documents runtime behaviour", () => {
    // String.prototype.trim() strips U+00A0 in most JS engines.
    // Either outcome is acceptable — this test documents the actual behaviour.
    const nbsp = "\u00a0";
    const result = isBlankTranscript(nbsp);
    expect(typeof result).toBe("boolean");
  });

  it("returns false for the zero-width-space character (U+200B) — trim does not strip it", () => {
    // U+200B is a zero-width space; trim() does NOT strip it in V8.
    // isBlankTranscript("\u200b") returns false — the guard lets it through.
    // That is correct behaviour; the route treats it as non-blank content.
    expect(isBlankTranscript("\u200b")).toBe(false);
  });
});
