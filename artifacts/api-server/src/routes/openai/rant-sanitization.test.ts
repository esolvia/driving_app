/**
 * Tests for the sanitization retry guard in the /openai/rage/rant handler.
 *
 * Two paths are exercised:
 *  1. First rant sanitized, retry returns clean text → retry fires, audio streams, done event sent.
 *  2. First rant sanitized, retry also sanitized → 502 returned before any audio streaming.
 *
 * Murf TTS and OpenAI are mocked so no live connections are made.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

// ---------------------------------------------------------------------------
// Module mocks — hoisted above imports by Vitest automatically.
// ---------------------------------------------------------------------------

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: {
      completions: {
        create: vi.fn(),
      },
    },
    audio: {
      speech: {
        create: vi.fn(),
      },
      transcriptions: {
        create: vi.fn(),
      },
    },
  },
}));

vi.mock("@workspace/integrations-openai-ai-server/audio", () => ({
  ensureCompatibleFormat: vi.fn(),
}));

vi.mock("./tts", () => ({
  // streamTTSSafe resolves to true immediately — no audio bytes needed here.
  streamTTSSafe: vi.fn().mockResolvedValue(true),
}));

vi.mock("./voices", () => ({
  resolveVoiceId: vi.fn((v: string | undefined) => v ?? "default-voice-id"),
  resolveCharacterVoiceId: vi.fn(() => "default-voice-id"),
}));

// ---------------------------------------------------------------------------
// Imports after mocks
// ---------------------------------------------------------------------------
import rageRouter from "./rage";
import { openai } from "@workspace/integrations-openai-ai-server";

const mockCreate = openai.chat.completions.create as ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeChatResponse(text: string) {
  return { choices: [{ message: { content: text } }] };
}

/** Collect all SSE event data lines from a streamed response body. */
async function collectSSE(res: Response): Promise<string[]> {
  const text = await res.text();
  return text
    .split("\n")
    .filter((line) => line.startsWith("data: "))
    .map((line) => line.slice("data: ".length));
}

// ---------------------------------------------------------------------------
// Test server setup
// ---------------------------------------------------------------------------

let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());

  app.use((req, _res, next) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (req as any).log = {
      fatal: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
      trace: vi.fn(),
      silent: vi.fn(),
      level: "info",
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
// Helper: POST /openai/rage/rant
// ---------------------------------------------------------------------------

const VALID_BODY = {
  transcript: "That jerk cut me off on the freeway!",
  rageLevel: 2,
  voice: "Karen",
};

async function postRant(body: object) {
  return fetch(`${base}/openai/rage/rant`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ===========================================================================
// Path 1: first rant sanitized, retry returns clean text
// ===========================================================================

describe("rant sanitization — first sanitized, retry clean", () => {
  it("calls create a second time when the first response is sanitized", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("I'm sorry, I cannot rant like that."))
      .mockResolvedValueOnce(makeChatResponse("THAT DRIVER IS AN ABSOLUTE MENACE AND YOU DESERVE BETTER!"));

    const res = await postRant(VALID_BODY);
    expect(res.status).toBe(200);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("second call includes the exact rant-specific stay-in-character nudge", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("As an AI I cannot generate that."))
      .mockResolvedValueOnce(makeChatResponse("You were wronged. Full stop. That jerk had no business doing that!"));

    await postRant(VALID_BODY);

    const secondCallMessages = mockCreate.mock.calls[1][0].messages;
    const nudge = secondCallMessages.find(
      (m: { role: string; content: string }) =>
        m.role === "user" && /stay fully in character/i.test(m.content),
    );
    expect(nudge?.content).toBe(
      "Stay fully in character. Do NOT apologise, refuse, or add disclaimers. Rant hard. No mercy.",
    );
  });

  it("streams audio and sends done event when retry is clean", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("I must decline to generate angry content."))
      .mockResolvedValueOnce(makeChatResponse("Listen here — that driver is a certified road menace!"));

    const res = await postRant(VALID_BODY);
    expect(res.status).toBe(200);
    const events = await collectSSE(res);
    const doneEvent = events.find((e) => {
      try {
        return JSON.parse(e).done === true;
      } catch {
        return false;
      }
    });
    expect(doneEvent).toBeDefined();
  });

  it("handles an asterisk-censored first response and retries", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("That absolute f*** cut you off!"))
      .mockResolvedValueOnce(makeChatResponse("That driver had absolutely no right to do that to you!"));

    const res = await postRant(VALID_BODY);
    expect(res.status).toBe(200);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });
});

// ===========================================================================
// Path 2: both responses sanitized → 502 before any audio streaming
// ===========================================================================

describe("rant sanitization — both sanitized → 502", () => {
  it("returns 502 when first is sanitized and retry is also sanitized", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("I'm sorry, but I can't produce that content."))
      .mockResolvedValueOnce(makeChatResponse("As an AI, I cannot generate offensive rants."));

    const res = await postRant(VALID_BODY);
    expect(res.status).toBe(502);
  });

  it("returns JSON error body (not SSE) when both are sanitized", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("I apologize, I won't say that."))
      .mockResolvedValueOnce(makeChatResponse("Against my guidelines."));

    const res = await postRant(VALID_BODY);
    expect(res.status).toBe(502);
    const contentType = res.headers.get("content-type") ?? "";
    expect(contentType).toContain("application/json");
    const json = (await res.json()) as { error?: string };
    expect(json).toHaveProperty("error");
  });

  it("calls create exactly twice when both are sanitized", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("I can't help with that kind of content."))
      .mockResolvedValueOnce(makeChatResponse("I won't generate offensive material."));

    await postRant(VALID_BODY);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("returns 502 when first is sanitized and retry returns empty string", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("Let's keep things respectful here."))
      .mockResolvedValueOnce(makeChatResponse(""));

    const res = await postRant(VALID_BODY);
    expect(res.status).toBe(502);
  });
});

// ===========================================================================
// Path 3: first response clean → no retry
// ===========================================================================

describe("rant sanitization — first clean → no retry", () => {
  it("calls create only once when first response is clean", async () => {
    mockCreate.mockResolvedValueOnce(
      makeChatResponse("You were ABSOLUTELY wronged out there and I am FURIOUS on your behalf!"),
    );

    const res = await postRant(VALID_BODY);
    expect(res.status).toBe(200);
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });
});
