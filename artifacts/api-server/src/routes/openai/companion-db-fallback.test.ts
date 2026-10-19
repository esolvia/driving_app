/**
 * A companion-profile outage must not take down active navigation. These tests
 * mount the real rage router, make both companion lookups fail, and prove each
 * generation route still serves the explicitly selected Karen persona.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import * as http from "node:http";
import jwt from "jsonwebtoken";

const TEST_SECRET = vi.hoisted(() => {
  process.env.SESSION_SECRET = process.env.SESSION_SECRET ?? "test-session-secret";
  return process.env.SESSION_SECRET;
});

const mockCreate = vi.hoisted(() =>
  vi.fn(async (request: { stream?: boolean }) => {
    if (request.stream) {
      return (async function* () {
        yield { choices: [{ delta: { content: "Karen is still navigating." } }] };
      })();
    }
    return { choices: [{ message: { content: "Karen recovered from the outage." } }] };
  }),
);

const mockStreamTTS = vi.hoisted(() =>
  vi.fn(async (_text, _voice, emit) => {
    emit(Buffer.alloc(8));
    return true;
  }),
);

vi.mock("../companion", () => ({
  getCompanionProfile: vi.fn(async () => {
    throw new Error("database unavailable");
  }),
  getCompanionMemory: vi.fn(async () => {
    throw new Error("database unavailable");
  }),
}));

vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    audio: {
      speech: { create: vi.fn() },
      transcriptions: { create: vi.fn() },
    },
    chat: { completions: { create: mockCreate } },
  },
}));

vi.mock("@workspace/integrations-openai-ai-server/audio", () => ({
  ensureCompatibleFormat: vi.fn(),
}));

vi.mock("./tts", () => ({
  streamTTSSafe: mockStreamTTS,
  streamDuoTTSSafe: vi.fn(),
}));

import rageRouter from "./rage";
import { CHARACTER_VOICE_QUARTETS } from "./voices";

let server: http.Server;
let baseUrl: string;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.log = {
          fatal: () => {},
          info: () => {},
          warn: () => {},
          error: () => {},
          debug: () => {},
          trace: () => {},
          silent: () => {},
        } as unknown as typeof req.log;
        next();
      });
      app.use("/api", rageRouter);
      server = http.createServer(app);
      server.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${port}/api`;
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

beforeEach(() => {
  mockCreate.mockClear();
  mockStreamTTS.mockClear();
});

function karenAuthHeader(): Record<string, string> {
  return {
    Authorization: `Bearer ${jwt.sign({ userId: 42 }, TEST_SECRET)}`,
  };
}

async function post(path: string, body: object) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...karenAuthHeader() },
    body: JSON.stringify({ ...body, characterHint: "karen" }),
  });
}

function expectKarenPrompt() {
  expect(mockCreate).toHaveBeenCalledTimes(1);
  const request = mockCreate.mock.calls[0]![0] as {
    messages: Array<{ role: string; content: string }>;
  };
  expect(request.messages[0]).toMatchObject({ role: "system" });
  const prompt = request.messages[0]!.content;
  expect(prompt).toContain('You are "Road Rage"');
  expect(prompt).toContain("permanently furious");
  expect(prompt).not.toContain("CHARACTER INTEGRITY");
}

describe("rage routes — Karen fallback when companion DB is unavailable", () => {
  it("/messages streams a Karen response instead of returning 500", async () => {
    const response = await post("/openai/rage/messages", {
      content: "That driver just cut me off.",
      rageLevel: 2,
    });

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toContain("Karen is still navigating.");
    expectKarenPrompt();
  });

  it("/quips returns a Karen response instead of returning 500", async () => {
    const response = await post("/openai/rage/quips", {
      event: "wrong_turn",
      rageLevel: 2,
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      text: "Karen recovered from the outage.",
    });
    expectKarenPrompt();
  });

  it("/rant streams a Karen response instead of returning 500", async () => {
    const response = await post("/openai/rage/rant", {
      transcript: "Someone nearly sideswiped me.",
      rageLevel: 3,
    });

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toContain('"done":true');
    expectKarenPrompt();
  });

  it("/speak streams Karen's voice instead of returning 500", async () => {
    const response = await post("/openai/rage/speak", {
      text: "Turn left in 500 feet.",
    });

    expect(response.status).toBe(200);
    await expect(response.text()).resolves.toContain('"done":true');
    expect(mockStreamTTS).toHaveBeenCalledTimes(1);
    expect(mockStreamTTS.mock.calls[0]![1]).toBe(
      CHARACTER_VOICE_QUARTETS.karen!.whiteFemale,
    );
  });
});
