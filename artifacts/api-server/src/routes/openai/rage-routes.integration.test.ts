/**
 * Router-level reachability coverage for every rage endpoint.
 *
 * Each request deliberately fails its route's body validation. A 400 proves
 * that the route was imported and mounted; a missing or broken route would
 * instead return 404 before validation can run. No provider calls are needed.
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
    // Keep the pino-style request shape expected after successful validation.
    req.log = {
      fatal: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
      trace: vi.fn(),
    } as unknown as typeof req.log;
    next();
  });
  app.use(rageRouter);
  return app;
}

describe("combined rage router", () => {
  it.each([
    "/openai/rage/messages",
    "/openai/rage/voice-messages",
    "/openai/rage/speak",
    "/openai/rage/quips",
    "/openai/rage/rant",
    "/openai/rage/transcribe",
  ])("mounts POST %s", async (path) => {
    const response = await request(createApp()).post(path).send({});

    expect(response.status).toBe(400);
  });
});