/**
 * Integration test: request context must survive the complete quip pipeline.
 *
 * The prompt selector has focused tests of its own. These tests mount the real
 * quip router, mock only OpenAI, and inspect the system message passed to
 * OpenAI so a future route change cannot drop context after prompt selection.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as http from "node:http";
import express from "express";

const mockCreate = vi.hoisted(() =>
  vi.fn(async (_request: unknown) => ({
    choices: [{ message: { content: "That was quite a maneuver." } }],
  })),
);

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

import rageRouter from "./rage";

let server: http.Server;
let baseUrl: string;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const app = express();
      app.use(express.json());
      app.use((req, _res, next) => {
        req.log = {
          level: "info",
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
        const address = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${address.port}/api`;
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
});

async function postQuip(body: object): Promise<number> {
  const response = await fetch(`${baseUrl}/openai/rage/quips`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  await response.text();
  return response.status;
}

function systemMessage(): string {
  expect(mockCreate).toHaveBeenCalledTimes(1);
  const request = mockCreate.mock.calls[0]![0] as {
    messages: Array<{ role: string; content: string }>;
  };
  const message = request.messages.find((entry) => entry.role === "system");
  expect(message).toBeDefined();
  return message!.content;
}

describe("/openai/rage/quips — request context reaches OpenAI", () => {
  it("forwards normal-mode context in the system message", async () => {
    const context = "NORMAL_CONTEXT: driver is anxious about a job interview at 3 PM";

    expect(
      await postQuip({
        event: "speeding",
        rageLevel: 2,
        context,
        badDayMode: false,
      }),
    ).toBe(200);

    expect(systemMessage()).toContain(context);
  });

  it("forwards bad-day-mode context in the system message", async () => {
    const context = "BAD_DAY_CONTEXT: driver just received upsetting family news";

    expect(
      await postQuip({
        event: "wrong_turn",
        rageLevel: 2,
        context,
        badDayMode: true,
      }),
    ).toBe(200);

    expect(systemMessage()).toContain(context);
  });
});