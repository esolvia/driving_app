/**
 * Tests for the rage/voice-messages endpoint helpers.
 *
 * All checks run against pure functions extracted from the route
 * (isHistoryTooLong, VOICE_HISTORY_MAX_CHARS) — no live OpenAI connection or
 * HTTP server is needed.
 *
 * Also covers SSE contract tests (source-level) that verify:
 *  - The server emits type:"transcript", type:"reply", type:"audio" events
 *  - The server sends { done: true } on completion
 *
 * Covers:
 *  - isHistoryTooLong: undefined / empty history → false
 *  - isHistoryTooLong: total chars exactly at cap → false
 *  - isHistoryTooLong: total chars one over the cap → true
 *  - isHistoryTooLong: single very long turn → true
 *  - isHistoryTooLong: many short turns that add up past the cap → true
 *  - isHistoryTooLong: mixed roles are counted equally
 *  - VOICE_HISTORY_MAX_CHARS constant is 10 000
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import * as http from "node:http";

// ---------------------------------------------------------------------------
// Module mocks — declared before the import under test so Vitest hoists them.
// ---------------------------------------------------------------------------

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    audio: {
      transcriptions: { create: vi.fn() },
      speech: { create: vi.fn() },
    },
    chat: { completions: { create: vi.fn() } },
  },
}));

vi.mock("./tts", () => ({
  // streamTTSSafe feeds a tiny silent PCM chunk through the new module path
  // and reports success so the route emits an `audio` event, not
  // `tts_unavailable`.
  streamTTSSafe: vi.fn(
    async (
      _text: string,
      _voiceId: string,
      onChunk: (chunk: Buffer) => void,
    ) => {
      onChunk(Buffer.alloc(16, 0x00));
      return true;
    },
  ),
}));

vi.mock("./voices", () => ({
  resolveVoiceId: vi.fn((v: string | undefined) => v ?? "Judith"),
  resolveCharacterVoiceId: vi.fn(() => "Natalie"),
}));

vi.mock("@workspace/integrations-openai-ai-server/audio", () => ({
  ensureCompatibleFormat: vi.fn(async (buf: Buffer) => ({
    buffer: buf,
    format: "wav",
  })),
}));

import express from "express";
import rageRouter, { isHistoryTooLong, VOICE_HISTORY_MAX_CHARS, truncateTurnContent, MAX_HISTORY_TURN_CHARS } from "./rage";
import { openai } from "@workspace/integrations-openai-ai-server";

const mockTranscriptionsCreate = openai.audio.transcriptions.create as ReturnType<typeof vi.fn>;
const mockChatCreate = openai.chat.completions.create as ReturnType<typeof vi.fn>;

/** Build a fake streaming chat completion from a list of text deltas. */
function makeChatStream(deltas: string[]) {
  return (async function* () {
    for (const d of deltas) {
      yield { choices: [{ delta: { content: d } }] };
    }
  })();
}

// ── Live SSE event contract — real HTTP round-trip against the mounted route ──

describe("voice-messages SSE contract — live server emits correct event types", () => {
  let server: http.Server;
  let baseUrl: string;
  const routeErrors: Array<{ obj: object; msg: string }> = [];

  beforeAll(
    () =>
      new Promise<void>((resolve) => {
        const app = express();
        app.use(express.json({ limit: "10mb" }));
        app.use(
          (
            req: express.Request & { log?: object },
            _res: express.Response,
            next: express.NextFunction,
          ) => {
            req.log = {
              info: () => {},
              warn: () => {},
              error: (obj: object, msg: string) => routeErrors.push({ obj, msg }),
              debug: () => {},
            } as unknown as typeof req.log;
            next();
          },
        );
        app.use("/api", rageRouter);
        server = http.createServer(app);
        server.listen(0, "127.0.0.1", () => {
          const addr = server.address() as { port: number };
          baseUrl = `http://127.0.0.1:${addr.port}/api`;
          resolve();
        });
      }),
  );

  afterAll(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  );

  /** POST a valid voice-messages body and parse the SSE stream into events. */
  async function postVoiceMessage(
    {
      replyDeltas = ["Turn ", "left, ", "genius!"],
      configureMocks = true,
    }: {
      replyDeltas?: string[];
      configureMocks?: boolean;
    } = {},
  ): Promise<Array<Record<string, unknown>>> {
    if (configureMocks) {
      mockTranscriptionsCreate.mockResolvedValueOnce({ text: "Hey Karen, where am I going?" });
      mockChatCreate.mockResolvedValueOnce(makeChatStream(replyDeltas));
    }

    const res = await fetch(`${baseUrl}/openai/rage/voice-messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        audio: Buffer.alloc(4000, 0x01).toString("base64"),
        rageLevel: 2,
      }),
    });
    expect(res.status).toBe(200);
    const text = await res.text();
    return text
      .split("\n\n")
      .filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice("data: ".length)));
  }

  it("emits transcript, reply, and audio events and finishes with { done: true }", async () => {
    const events = await postVoiceMessage();

    const transcriptEvents = events.filter((e) => e.type === "transcript");
    expect(transcriptEvents).toHaveLength(1);
    expect(transcriptEvents[0]!.data).toBe("Hey Karen, where am I going?");

    const replyEvents = events.filter((e) => e.type === "reply");
    expect(replyEvents.map((e) => e.data)).toEqual(["Turn left, genius!"]);

    const audioEvents = events.filter((e) => e.type === "audio");
    expect(audioEvents.length).toBeGreaterThan(0);
    expect(typeof audioEvents[0]!.data).toBe("string");

    expect(events[events.length - 1]).toEqual({ done: true });
  });

  it("does not emit or speak a sanitized AI refusal", async () => {
    const events = await postVoiceMessage({
      replyDeltas: ["I'm sorry, but I can't help with that."],
    });

    expect(events).toContainEqual({ type: "tts_unavailable" });
    expect(events.some((event) => event.type === "reply")).toBe(false);
    expect(events.some((event) => event.type === "audio")).toBe(false);
    expect(events[events.length - 1]).toEqual({ done: true });
  });

  it("falls back to whisper-1 and continues the conversation when the primary transcription model is unavailable", async () => {
    const primaryError = Object.assign(new Error("model not supported"), { status: 400 });
    const errorsBefore = routeErrors.length;
    const callsBefore = mockTranscriptionsCreate.mock.calls.length;
    mockTranscriptionsCreate
      .mockRejectedValueOnce(primaryError)
      .mockResolvedValueOnce({ text: "Hey Karen, where am I going?" });
    mockChatCreate.mockResolvedValueOnce(makeChatStream(["Turn left, genius!"]));

    const events = await postVoiceMessage({ configureMocks: false });

    const transcriptionCalls = mockTranscriptionsCreate.mock.calls.slice(callsBefore);
    expect(transcriptionCalls).toHaveLength(2);
    expect(transcriptionCalls[1]![0].model).toBe("whisper-1");
    expect(events.some((event) => event.type === "transcript")).toBe(true);
    expect(events.some((event) => event.type === "reply")).toBe(true);
    expect(routeErrors.slice(errorsBefore).some((entry) => entry.msg.includes("falling back to whisper-1"))).toBe(true);
  });

  it("still emits navigation when the model reply contains only a valid navigation tag", async () => {
    const events = await postVoiceMessage({
      replyDeltas: ["[NAVIGATE: Central Park]"],
    });

    expect(events.filter((event) => event.type === "navigate")).toEqual([
      { type: "navigate", data: "Central Park" },
    ]);
    expect(events.some((event) => event.type === "reply")).toBe(false);
    expect(events.some((event) => event.type === "audio")).toBe(false);
    expect(events[events.length - 1]).toEqual({ done: true });
  });
});

// ---------------------------------------------------------------------------
// isHistoryTooLong — boundary tests
// ---------------------------------------------------------------------------

describe("isHistoryTooLong — history absent or empty", () => {
  it("returns false for undefined history", () => {
    expect(isHistoryTooLong(undefined)).toBe(false);
  });

  it("returns false for an empty array", () => {
    expect(isHistoryTooLong([])).toBe(false);
  });
});

describe("isHistoryTooLong — at and around the cap", () => {
  it("returns false when total content is exactly at the cap", () => {
    // one turn whose content is exactly VOICE_HISTORY_MAX_CHARS chars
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

describe("isHistoryTooLong — roles are counted equally", () => {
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

describe("VOICE_HISTORY_MAX_CHARS constant", () => {
  it("is 10 000", () => {
    expect(VOICE_HISTORY_MAX_CHARS).toBe(10_000);
  });
});

// ---------------------------------------------------------------------------
// truncateTurnContent — per-turn content cap
// ---------------------------------------------------------------------------

describe("truncateTurnContent — truncation behaviour", () => {
  it("leaves content unchanged when it is exactly at the limit", () => {
    const content = "a".repeat(MAX_HISTORY_TURN_CHARS);
    expect(truncateTurnContent(content)).toBe(content);
  });

  it("truncates content that exceeds the limit to MAX_HISTORY_TURN_CHARS chars", () => {
    const overLimit = "x".repeat(MAX_HISTORY_TURN_CHARS + 500);
    const result = truncateTurnContent(overLimit);
    expect(result.length).toBe(MAX_HISTORY_TURN_CHARS);
    expect(result).toBe("x".repeat(MAX_HISTORY_TURN_CHARS));
  });

  it("keeps the leading portion of the content when truncating", () => {
    const content = "hello" + "z".repeat(MAX_HISTORY_TURN_CHARS);
    const result = truncateTurnContent(content);
    expect(result.length).toBe(MAX_HISTORY_TURN_CHARS);
    expect(result.startsWith("hello")).toBe(true);
  });

  it("leaves short content unchanged", () => {
    const content = "short message";
    expect(truncateTurnContent(content)).toBe(content);
  });
});

describe("MAX_HISTORY_TURN_CHARS constant", () => {
  it("is 1 000", () => {
    expect(MAX_HISTORY_TURN_CHARS).toBe(1_000);
  });
});
