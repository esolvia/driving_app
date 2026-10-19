/**
 * HTTP validation coverage for POST /openai/rage/rant.
 *
 * These checks exercise the Express route itself, ensuring schema failures
 * are returned to callers as 400 responses before any provider is invoked.
 */
import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: { completions: { create: vi.fn() } },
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
  streamTTSSafe: vi.fn(),
  streamDuoTTSSafe: vi.fn(),
}));

vi.mock("./voices", () => ({
  resolveVoiceId: vi.fn(),
  resolveCharacterVoiceId: vi.fn(),
}));

import rageRouter from "./rage";

function createApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    // The handler only logs after successful validation, but retain the shape
    // used in production so this stays a representative Express integration.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (req as any).log = {
      fatal: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
      trace: vi.fn(),
      silent: vi.fn(),
    };
    next();
  });
  app.use(rageRouter);
  return app;
}

describe("POST /openai/rage/rant HTTP validation", () => {
  it("returns 400 when transcript is missing", async () => {
    const response = await request(createApp())
      .post("/openai/rage/rant")
      .send({ rageLevel: 2 });

    expect(response.status).toBe(400);
  });

  it("returns 400 when rageLevel is outside the accepted range", async () => {
    const response = await request(createApp())
      .post("/openai/rage/rant")
      .send({ transcript: "They cut me off.", rageLevel: 99 });

    expect(response.status).toBe(400);
  });
});