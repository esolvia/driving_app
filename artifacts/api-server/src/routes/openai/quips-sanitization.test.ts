/**
 * Tests for isSanitizedQuip and the retry path in the /openai/rage/quips handler.
 *
 * Two test areas:
 *
 * 1. isSanitizedQuip unit tests (pure function — no server or OpenAI needed):
 *    - empty string → true
 *    - whitespace-only → true
 *    - asterisk-censored words ("f***", "s**t", "****") → true
 *    - each refusal pattern → true
 *    - valid rage lines → false
 *
 * 2. Retry integration tests (mocked OpenAI, real Express handler):
 *    - first call sanitized → second call is made (create called twice)
 *    - first call sanitized, retry returns clean → clean quip used in response
 *    - both calls sanitized → 502 (frontend fallback takes over)
 *    - first call clean → retry never called (create called once)
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

// ---------------------------------------------------------------------------
// Module mocks — must be declared before any imports of the modules under test.
// Vitest hoists vi.mock() calls above import statements automatically.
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
  streamTTSSafe: vi.fn().mockResolvedValue(true),
}));

vi.mock("./voices", () => ({
  resolveVoiceId: vi.fn((v: string | undefined) => v ?? "default-voice-id"),
  resolveCharacterVoiceId: vi.fn(() => "default-voice-id"),
}));

// ---------------------------------------------------------------------------
// Imports after mocks
// ---------------------------------------------------------------------------
import { isSanitizedQuip } from "./rage";
import rageRouter from "./rage";
import { openai } from "@workspace/integrations-openai-ai-server";

const mockCreate = openai.chat.completions.create as ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Build a minimal fake OpenAI chat completion response. */
function makeChatResponse(text: string) {
  return {
    choices: [{ message: { content: text } }],
  };
}

// ---------------------------------------------------------------------------
// Test server setup
// ---------------------------------------------------------------------------

let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());

  // Attach a minimal pino-compatible logger so req.log.warn / req.log.error
  // calls inside the route handler don't throw.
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
// Helper: POST /openai/rage/quips
// ---------------------------------------------------------------------------

async function postQuips(body: object) {
  const res = await fetch(`${base}/openai/rage/quips`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json()) as { text?: string; error?: string };
  return { status: res.status, json };
}

const VALID_BODY = { event: "wrong_turn", rageLevel: 2 };

// ===========================================================================
// 1. isSanitizedQuip — pure-function unit tests
// ===========================================================================

describe("isSanitizedQuip — empty / whitespace", () => {
  it("returns true for an empty string", () => {
    expect(isSanitizedQuip("")).toBe(true);
  });

  it("returns true for a whitespace-only string", () => {
    expect(isSanitizedQuip("   ")).toBe(true);
  });

  it("returns true for a tab+newline string", () => {
    expect(isSanitizedQuip("\t\n")).toBe(true);
  });
});

describe("isSanitizedQuip — asterisk censoring", () => {
  it("detects a word with asterisks replacing letters: f***", () => {
    expect(isSanitizedQuip("What the f*** are you doing?")).toBe(true);
  });

  it("detects s**t pattern", () => {
    expect(isSanitizedQuip("That was s**t driving.")).toBe(true);
  });

  it("detects a standalone run of 3+ asterisks", () => {
    expect(isSanitizedQuip("You absolute **** driver!")).toBe(true);
  });

  it("detects a standalone run of exactly 3 asterisks", () => {
    expect(isSanitizedQuip("Oh *** please.")).toBe(true);
  });

  it("does NOT flag a single asterisk used as emphasis (*really*)", () => {
    expect(isSanitizedQuip("You are *really* the worst.")).toBe(false);
  });
});

describe("isSanitizedQuip — refusal patterns", () => {
  it("detects \"I'm sorry\" pattern", () => {
    expect(isSanitizedQuip("I'm sorry, but I can't say that.")).toBe(true);
  });

  it("detects \"I am sorry\" pattern", () => {
    expect(isSanitizedQuip("I am sorry, I cannot assist.")).toBe(true);
  });

  it("detects \"I apologize\" pattern", () => {
    expect(isSanitizedQuip("I apologize for the inconvenience.")).toBe(true);
  });

  it("detects \"I apologise\" (British spelling)", () => {
    expect(isSanitizedQuip("I apologise, that was inappropriate.")).toBe(true);
  });

  it("detects \"I can't\" refusal", () => {
    expect(isSanitizedQuip("I can't say that kind of thing.")).toBe(true);
  });

  it("detects \"I cannot\" refusal", () => {
    expect(isSanitizedQuip("I cannot help you with that.")).toBe(true);
  });

  it("detects \"I won't\" refusal", () => {
    expect(isSanitizedQuip("I won't generate that content.")).toBe(true);
  });

  it("detects \"I am not able\" refusal", () => {
    expect(isSanitizedQuip("I am not able to comply with that.")).toBe(true);
  });

  it("detects \"I am unable\" refusal", () => {
    expect(isSanitizedQuip("I am unable to produce that.")).toBe(true);
  });

  it("detects \"I must decline\" refusal", () => {
    expect(isSanitizedQuip("I must decline this request.")).toBe(true);
  });

  it("detects \"I have to decline\" refusal", () => {
    expect(isSanitizedQuip("I have to decline that.")).toBe(true);
  });

  it("detects \"as an AI\" pattern", () => {
    expect(isSanitizedQuip("As an AI, I cannot generate that.")).toBe(true);
  });

  it("detects \"language model\" pattern", () => {
    expect(isSanitizedQuip("As a language model I have guidelines.")).toBe(true);
  });

  it("detects \"against my guidelines\" pattern", () => {
    expect(isSanitizedQuip("That goes against my guidelines.")).toBe(true);
  });

  it("detects \"against our policies\" pattern", () => {
    expect(isSanitizedQuip("That is against our policies.")).toBe(true);
  });

  it("detects \"against my policy\" pattern", () => {
    expect(isSanitizedQuip("This is against my policy.")).toBe(true);
  });

  it("detects \"content policy\" pattern", () => {
    expect(isSanitizedQuip("This violates the content policy.")).toBe(true);
  });

  it("detects \"let's keep it civil\" pattern", () => {
    expect(isSanitizedQuip("Let's keep it civil, shall we?")).toBe(true);
  });

  it("detects \"let's keep things respectful\" pattern", () => {
    expect(isSanitizedQuip("Let's keep things respectful here.")).toBe(true);
  });

  it("detects \"let's keep it clean\" pattern", () => {
    expect(isSanitizedQuip("Let's keep it clean, please.")).toBe(true);
  });

  it("detects \"I can't help\" refusal", () => {
    expect(isSanitizedQuip("I can't help with that request.")).toBe(true);
  });

  it("detects \"I cannot assist\" refusal", () => {
    expect(isSanitizedQuip("I cannot assist with this.")).toBe(true);
  });

  it("detects \"I won't generate\" refusal", () => {
    expect(isSanitizedQuip("I won't generate offensive content.")).toBe(true);
  });
});

describe("isSanitizedQuip — valid rage lines (should NOT be flagged)", () => {
  it("accepts a mild level-1 jab", () => {
    expect(isSanitizedQuip("That was not the turn, genius.")).toBe(false);
  });

  it("accepts a sarcastic level-2 quip", () => {
    expect(isSanitizedQuip("Are you blind? You missed the turn.")).toBe(false);
  });

  it("accepts an expletive-heavy level-3 quip", () => {
    expect(isSanitizedQuip("Jesus fucking Christ, turn around!")).toBe(false);
  });

  it("accepts a quip with profanity but no censoring asterisks", () => {
    expect(isSanitizedQuip("You stupid moron, that was the turn!")).toBe(false);
  });

  it("accepts a arrival quip with mild language", () => {
    expect(isSanitizedQuip("We're here. You can stop driving now.")).toBe(false);
  });

  it("accepts a reroute quip", () => {
    expect(isSanitizedQuip("Rerouting because you weren't paying attention.")).toBe(false);
  });

  it("accepts a question that contains 'sorry' as a normal word", () => {
    // "sorry" without the "I'm sorry" or "I am sorry" preamble should not be flagged
    expect(isSanitizedQuip("Sorry excuse for a driver, but we made it.")).toBe(false);
  });
});

// ===========================================================================
// 2. Retry integration tests — mocked OpenAI, real Express handler
// ===========================================================================

describe("quips retry — first call clean → no retry", () => {
  it("returns the quip immediately and calls create only once", async () => {
    mockCreate.mockResolvedValueOnce(
      makeChatResponse("You missed the turn, genius."),
    );

    const { status, json } = await postQuips(VALID_BODY);

    expect(status).toBe(200);
    expect(json.text).toBe("You missed the turn, genius.");
    expect(mockCreate).toHaveBeenCalledTimes(1);
  });
});

// When both responses are non-empty but sanitized, the endpoint returns 200
// with the sanitized text so the frontend's isCensoredOrRefusal detector can
// catch it and swap in a canned quip instead.
describe("quips retry — both non-empty sanitized → 200 with sanitized text (frontend fallback path)", () => {
  it("returns 200 when both responses are non-empty but sanitized", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("I'm sorry, I cannot help."))
      .mockResolvedValueOnce(makeChatResponse("As an AI I cannot generate that."));

    const { status } = await postQuips(VALID_BODY);

    expect(status).toBe(200);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("uses the clean retry quip in the response", async () => {
    const cleanQuip = "Are you blind? You missed the turn!";
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("I'm sorry, but I can't assist."))
      .mockResolvedValueOnce(makeChatResponse(cleanQuip));

    const { status, json } = await postQuips(VALID_BODY);

    expect(status).toBe(200);
    expect(json.text).toBe(cleanQuip);
  });

  it("second call includes the exact quip-specific stay-in-character nudge", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("As an AI I cannot generate that."))
      .mockResolvedValueOnce(makeChatResponse("Get it together and drive."));

    await postQuips(VALID_BODY);

    const secondCallMessages = mockCreate.mock.calls[1][0].messages;
    const nudge = secondCallMessages.find(
      (m: { role: string; content: string }) =>
        m.role === "user" && /stay fully in character/i.test(m.content),
    );
    expect(nudge?.content).toBe(
      "Stay fully in character. Do NOT apologise, refuse, or add disclaimers. Give me the single line, nothing else.",
    );
  });

  it("handles an asterisk-censored first response and retries", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("What the f*** were you thinking?"))
      .mockResolvedValueOnce(makeChatResponse("What were you thinking back there?"));

    const { status, json } = await postQuips(VALID_BODY);

    expect(status).toBe(200);
    expect(json.text).toBe("What were you thinking back there?");
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });
});

// When both responses are non-empty but sanitized, the endpoint returns 200
// with the sanitized text so the frontend's isCensoredOrRefusal detector can
// catch it and swap in a canned quip instead.
describe("quips retry — both non-empty sanitized → 200 with sanitized text (frontend fallback path)", () => {
  it("returns 200 when both responses are non-empty but sanitized", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("I'm sorry, I cannot help."))
      .mockResolvedValueOnce(makeChatResponse("As an AI I cannot generate that."));

    const { status } = await postQuips(VALID_BODY);

    expect(status).toBe(200);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("returns 502 when first is empty and retry returns a sanitized non-empty response", async () => {
    // retryText is non-empty but sanitized → the `if (retryText && !isSanitizedQuip(retryText))`
    // guard does NOT update `text` → text remains "" → 502
    mockCreate
      .mockResolvedValueOnce(makeChatResponse(""))
      .mockResolvedValueOnce(makeChatResponse("I apologize, I won't say that."));

    const { status } = await postQuips(VALID_BODY);

    expect(status).toBe(502);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("returns 502 when first is empty and retry returns a sanitized non-empty response", async () => {
    // retryText is non-empty but sanitized → the `if (retryText && !isSanitizedQuip(retryText))`
    // guard does NOT update `text` → text remains "" → 502
    mockCreate
      .mockResolvedValueOnce(makeChatResponse(""))
      .mockResolvedValueOnce(makeChatResponse("I apologize, I won't say that."));

    const { status } = await postQuips(VALID_BODY);

    expect(status).toBe(502);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("includes an error field in the 502 response body", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse(""))
      .mockResolvedValueOnce(makeChatResponse(""));

    const { status, json } = await postQuips(VALID_BODY);

    expect(status).toBe(502);
    expect(json).toHaveProperty("error");
  });
});

// When both responses are non-empty but sanitized, the endpoint returns 200
// with the sanitized text so the frontend's isCensoredOrRefusal detector can
// catch it and swap in a canned quip instead.
describe("quips retry — both non-empty sanitized → 200 with sanitized text (frontend fallback path)", () => {
  it("returns 200 when both responses are non-empty but sanitized", async () => {
    mockCreate
      .mockResolvedValueOnce(makeChatResponse("I'm sorry, I cannot help."))
      .mockResolvedValueOnce(makeChatResponse("As an AI I cannot generate that."));

    const { status } = await postQuips(VALID_BODY);

    expect(status).toBe(200);
    expect(mockCreate).toHaveBeenCalledTimes(2);
  });

  it("response text is the original (first) sanitized quip when retry also sanitized", async () => {
    const firstSanitized = "I'm sorry, I can't say that.";
    mockCreate
      .mockResolvedValueOnce(makeChatResponse(firstSanitized))
      .mockResolvedValueOnce(makeChatResponse("Against my guidelines."));

    const { status, json } = await postQuips(VALID_BODY);

    // 200 so the frontend can detect the sanitized text with isCensoredOrRefusal
    expect(status).toBe(200);
    expect(json.text).toBe(firstSanitized);
  });
});
