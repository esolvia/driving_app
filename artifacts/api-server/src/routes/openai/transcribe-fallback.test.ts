/**
 * Tests for transcribeWithFallback — the gpt-4o-mini-transcribe → whisper-1
 * fallback used by the wake-word transcription endpoint.
 *
 * Covers:
 *  - Primary model succeeds → returns transcript, whisper-1 never called
 *  - Primary model returns HTTP 400 → falls back to whisper-1, logs error
 *  - Primary model returns HTTP 404 → falls back to whisper-1, logs error
 *  - Fallback log message contains the primary model name, fallback name, and HTTP status
 *  - Fallback log entry includes the original error object
 *  - whisper-1 result is returned when primary fails with 400/404
 *  - Primary model throws a non-400/404 error → re-thrown (no silent swallow)
 *  - Primary model throws a network error (no status) → re-thrown
 *  - whisper-1 is called with response_format "json"
 *  - Exported model-name constants match the values used in OpenAI calls
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, beforeAll, afterAll } from "vitest";

// ---------------------------------------------------------------------------
// Module mocks — declared before the import under test so Vitest hoists them.
// ---------------------------------------------------------------------------

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    audio: {
      transcriptions: {
        create: vi.fn(),
      },
      speech: {
        create: vi.fn(),
      },
    },
    chat: {
      completions: {
        create: vi.fn(),
      },
    },
  },
}));

vi.mock("./tts", () => ({
  streamTTSSafe: vi.fn().mockResolvedValue(true),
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

// ---------------------------------------------------------------------------
// Import the SUT and mocked client after vi.mock declarations.
// ---------------------------------------------------------------------------
import {
  transcribeWithFallback,
  TRANSCRIBE_PRIMARY_MODEL,
  TRANSCRIBE_FALLBACK_MODEL,
} from "./rage";
import { openai } from "@workspace/integrations-openai-ai-server";
import { TranscribeAudioBody } from "@workspace/api-zod";

const mockTranscriptionsCreate = openai.audio.transcriptions.create as ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Minimal pino-style logger that records error calls. */
function makeLogger() {
  const errors: Array<{ obj: object; msg: string }> = [];
  return {
    error(obj: object, msg: string) {
      errors.push({ obj, msg });
    },
    errors,
  };
}

/** Build a fake OpenAI transcription response. */
function makeTranscription(text: string) {
  return { text };
}

/** Build an API-style error with a given HTTP status. */
function makeApiError(status: number, message = "API error") {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

beforeEach(() => {
  mockTranscriptionsCreate.mockReset();
});

// ---------------------------------------------------------------------------
// Exported constants
// ---------------------------------------------------------------------------

describe("transcription model constants", () => {
  it("primary model is gpt-4o-mini-transcribe", () => {
    expect(TRANSCRIBE_PRIMARY_MODEL).toBe("gpt-4o-mini-transcribe");
  });

  it("fallback model is whisper-1", () => {
    expect(TRANSCRIBE_FALLBACK_MODEL).toBe("whisper-1");
  });
});

// ---------------------------------------------------------------------------
// Request schema — malformed transcription requests must never reach OpenAI.
// ---------------------------------------------------------------------------

describe("TranscribeAudioBody", () => {
  it("rejects a body with no audio field", () => {
    expect(TranscribeAudioBody.safeParse({}).success).toBe(false);
  });

  it("rejects a non-string audio field", () => {
    expect(TranscribeAudioBody.safeParse({ audio: 1234 }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Happy path — primary model succeeds
// ---------------------------------------------------------------------------

describe("transcribeWithFallback — primary model succeeds", () => {
  it("returns the transcript when the primary model succeeds", async () => {
    mockTranscriptionsCreate.mockResolvedValueOnce(makeTranscription("Hey Karen turn left"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const result = await transcribeWithFallback(file, makeLogger());

    expect(result).toBe("Hey Karen turn left");
  });

  it("trims surrounding whitespace from the primary transcript", async () => {
    mockTranscriptionsCreate.mockResolvedValueOnce(makeTranscription("  Hey Karen  "));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const result = await transcribeWithFallback(file, makeLogger());

    expect(result).toBe("Hey Karen");
  });

  it("calls transcriptions.create exactly once when the primary succeeds", async () => {
    mockTranscriptionsCreate.mockResolvedValueOnce(makeTranscription("Hi"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await transcribeWithFallback(file, makeLogger());

    expect(mockTranscriptionsCreate).toHaveBeenCalledTimes(1);
  });

  it("calls the primary model by name", async () => {
    mockTranscriptionsCreate.mockResolvedValueOnce(makeTranscription("Hi"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await transcribeWithFallback(file, makeLogger());

    expect(mockTranscriptionsCreate.mock.calls[0]![0].model).toBe(TRANSCRIBE_PRIMARY_MODEL);
  });

  it("does not log any error when the primary succeeds", async () => {
    mockTranscriptionsCreate.mockResolvedValueOnce(makeTranscription("Hi"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect(log.errors).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Fallback path — primary returns HTTP 400
// ---------------------------------------------------------------------------

describe("transcribeWithFallback — primary returns 400, whisper-1 fallback fires", () => {
  it("returns the whisper-1 transcript when primary fails with 400", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400, "model not supported"))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const result = await transcribeWithFallback(file, makeLogger());

    expect(result).toBe("Hey Karen");
  });

  it("calls transcriptions.create twice when primary fails with 400", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await transcribeWithFallback(file, makeLogger());

    expect(mockTranscriptionsCreate).toHaveBeenCalledTimes(2);
  });

  it("calls whisper-1 as the fallback model on 400", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await transcribeWithFallback(file, makeLogger());

    expect(mockTranscriptionsCreate.mock.calls[1]![0].model).toBe(TRANSCRIBE_FALLBACK_MODEL);
  });

  it("logs exactly one error when primary fails with 400", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect(log.errors).toHaveLength(1);
  });

  it("log message mentions the primary model name on 400", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect(log.errors[0]!.msg).toContain(TRANSCRIBE_PRIMARY_MODEL);
  });

  it("log message mentions the fallback model name on 400", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect(log.errors[0]!.msg).toContain(TRANSCRIBE_FALLBACK_MODEL);
  });

  it("log message includes the HTTP status code on 400", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect(log.errors[0]!.msg).toContain("400");
  });

  it("log object includes the original error on 400", async () => {
    const primaryErr = makeApiError(400, "model not supported");
    mockTranscriptionsCreate
      .mockRejectedValueOnce(primaryErr)
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect((log.errors[0]!.obj as { err: unknown }).err).toBe(primaryErr);
  });

  it("log message mentions 'wake-word' so outages are searchable in logs", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect(log.errors[0]!.msg).toContain("wake-word");
  });
});

// ---------------------------------------------------------------------------
// Fallback path — primary returns HTTP 404
// ---------------------------------------------------------------------------

describe("transcribeWithFallback — primary returns 404, whisper-1 fallback fires", () => {
  it("returns the whisper-1 transcript when primary fails with 404", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(404, "model not found"))
      .mockResolvedValueOnce(makeTranscription("Hey Karen go home"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const result = await transcribeWithFallback(file, makeLogger());

    expect(result).toBe("Hey Karen go home");
  });

  it("logs exactly one error when primary fails with 404", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(404))
      .mockResolvedValueOnce(makeTranscription("Hey Karen go home"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect(log.errors).toHaveLength(1);
  });

  it("log message includes HTTP 404 when primary is not found", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(404))
      .mockResolvedValueOnce(makeTranscription("Hey Karen go home"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect(log.errors[0]!.msg).toContain("404");
  });

  it("log object includes the original error on 404", async () => {
    const primaryErr = makeApiError(404, "model not found");
    mockTranscriptionsCreate
      .mockRejectedValueOnce(primaryErr)
      .mockResolvedValueOnce(makeTranscription("Hey Karen go home"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log);

    expect((log.errors[0]!.obj as { err: unknown }).err).toBe(primaryErr);
  });
});

// ---------------------------------------------------------------------------
// Non-400/404 errors are re-thrown — not silently swallowed
// ---------------------------------------------------------------------------

describe("transcribeWithFallback — non-400/404 errors are re-thrown", () => {
  it("re-throws a 500 server error without calling whisper-1", async () => {
    mockTranscriptionsCreate.mockRejectedValueOnce(makeApiError(500, "internal server error"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await expect(transcribeWithFallback(file, makeLogger())).rejects.toThrow("internal server error");
    expect(mockTranscriptionsCreate).toHaveBeenCalledTimes(1);
  });

  it("re-throws a 429 rate-limit error without calling whisper-1", async () => {
    mockTranscriptionsCreate.mockRejectedValueOnce(makeApiError(429, "rate limit exceeded"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await expect(transcribeWithFallback(file, makeLogger())).rejects.toThrow("rate limit exceeded");
    expect(mockTranscriptionsCreate).toHaveBeenCalledTimes(1);
  });

  it("re-throws a network error (no status property) without calling whisper-1", async () => {
    mockTranscriptionsCreate.mockRejectedValueOnce(new TypeError("fetch failed"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await expect(transcribeWithFallback(file, makeLogger())).rejects.toThrow("fetch failed");
    expect(mockTranscriptionsCreate).toHaveBeenCalledTimes(1);
  });

  it("does not log an error when re-throwing a non-400/404 error", async () => {
    mockTranscriptionsCreate.mockRejectedValueOnce(makeApiError(503, "service unavailable"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    const log = makeLogger();
    await transcribeWithFallback(file, log).catch(() => {});

    expect(log.errors).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Fallback call uses response_format "json"
// ---------------------------------------------------------------------------

describe("transcribeWithFallback — API call options", () => {
  it("calls the primary with response_format json", async () => {
    mockTranscriptionsCreate.mockResolvedValueOnce(makeTranscription("test"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await transcribeWithFallback(file, makeLogger());

    expect(mockTranscriptionsCreate.mock.calls[0]![0].response_format).toBe("json");
  });

  it("calls whisper-1 with response_format json on fallback", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await transcribeWithFallback(file, makeLogger());

    expect(mockTranscriptionsCreate.mock.calls[1]![0].response_format).toBe("json");
  });

  it("passes the File object to the primary model", async () => {
    mockTranscriptionsCreate.mockResolvedValueOnce(makeTranscription("test"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await transcribeWithFallback(file, makeLogger());

    expect(mockTranscriptionsCreate.mock.calls[0]![0].file).toBe(file);
  });

  it("passes the same File object to the fallback model", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(404))
      .mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const file = new File([], "clip.wav", { type: "audio/wav" });
    await transcribeWithFallback(file, makeLogger());

    expect(mockTranscriptionsCreate.mock.calls[1]![0].file).toBe(file);
  });
});

// ---------------------------------------------------------------------------
// Live route contract — POST /openai/rage/transcribe delegates to
// transcribeWithFallback (behavioral, not source-grep: the fallback firing on
// a 400 proves the route goes through the helper, not an inline OpenAI call).
// ---------------------------------------------------------------------------

import * as http from "node:http";
import express from "express";
import rageRouter from "./rage";

describe("POST /openai/rage/transcribe — live route delegates to transcribeWithFallback", () => {
  let server: http.Server;
  let baseUrl: string;
  const routeLogger = makeLogger();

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
              debug: () => {},
              error: routeLogger.error.bind(routeLogger),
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

  async function postTranscribe(): Promise<{ status: number; body: unknown }> {
    const audio = Buffer.alloc(4000, 0x01).toString("base64");
    const res = await fetch(`${baseUrl}/openai/rage/transcribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ audio }),
    });
    return { status: res.status, body: await res.json() };
  }

  async function postMalformedTranscribe(
    body: unknown,
  ): Promise<{ status: number; body: unknown }> {
    const res = await fetch(`${baseUrl}/openai/rage/transcribe`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  }

  it.each([
    ["audio is missing", {}],
    ["audio is not a string", { audio: 1234 }],
  ])("returns 400 when %s", async (_label, malformedBody) => {
    const { status, body } = await postMalformedTranscribe(malformedBody);

    expect(status).toBe(400);
    expect(body).toHaveProperty("error");
    expect(mockTranscriptionsCreate).not.toHaveBeenCalled();
  });

  it("returns the primary transcript when the primary model succeeds", async () => {
    mockTranscriptionsCreate.mockResolvedValueOnce(makeTranscription("Hey Karen"));

    const { status, body } = await postTranscribe();

    expect(status).toBe(200);
    expect(body).toEqual({ text: "Hey Karen" });
    expect(mockTranscriptionsCreate).toHaveBeenCalledTimes(1);
    expect(mockTranscriptionsCreate.mock.calls[0]![0].model).toBe(TRANSCRIBE_PRIMARY_MODEL);
  });

  it("falls back to whisper-1 when the primary returns 400 — proving the route uses transcribeWithFallback", async () => {
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(400, "model not supported"))
      .mockResolvedValueOnce(makeTranscription("Hey Karen go home"));

    const { status, body } = await postTranscribe();

    expect(status).toBe(200);
    expect(body).toEqual({ text: "Hey Karen go home" });
    expect(mockTranscriptionsCreate).toHaveBeenCalledTimes(2);
    expect(mockTranscriptionsCreate.mock.calls[1]![0].model).toBe(TRANSCRIBE_FALLBACK_MODEL);
  });

  it("wake-word fallback log fires through the live route", async () => {
    const before = routeLogger.errors.length;
    mockTranscriptionsCreate
      .mockRejectedValueOnce(makeApiError(404, "model not found"))
      .mockResolvedValueOnce(makeTranscription("hello"));

    await postTranscribe();

    const newErrors = routeLogger.errors.slice(before);
    expect(newErrors.some((e) => e.msg.includes("wake-word"))).toBe(true);
  });

  it("returns 500 when the primary fails with a non-fallback error", async () => {
    mockTranscriptionsCreate.mockRejectedValueOnce(makeApiError(500, "boom"));

    const { status } = await postTranscribe();

    expect(status).toBe(500);
  });
});
