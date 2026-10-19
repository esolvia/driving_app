/**
 * Integration test: the grudge hint must survive the full HTTP quip pipeline.
 *
 * selectQuipPrompts is unit-tested elsewhere, but if grudgeLevel were dropped
 * or zeroed anywhere between the POST body and the prompt builder, the grudge
 * addenda would silently never fire for real drivers. Here we mount the REAL
 * router, mock only the OpenAI client, POST to /api/openai/rage/quips, and
 * assert the forwarded prompt messages contain the grudge addendum text.
 *
 * Covers:
 *  - wrong_turn at grudgeLevel 4 → level-4 wrong_turn addendum forwarded
 *  - speeding at grudgeLevel 5 → level-5 speeding addendum forwarded
 *  - arrival at grudgeLevel 5 → level-5 arrival addendum forwarded
 *  - control: wrong_turn at grudgeLevel 0 → no addendum forwarded
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import * as http from "node:http";

const mockCreate = vi.hoisted(() =>
  vi.fn(async (_req: unknown) => ({
    choices: [{ message: { content: "You did WHAT back there?" } }],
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

import express from "express";
import rageRouter from "./rage";

let server: http.Server;
let baseUrl: string;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const app = express();
      app.use(express.json());
      app.use(
        (
          req: express.Request & { log?: object },
          _res: express.Response,
          next: express.NextFunction,
        ) => {
          req.log = {
            info: () => {},
            warn: () => {},
            error: () => {},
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

beforeEach(() => {
  mockCreate.mockClear();
});

async function postQuip(body: unknown): Promise<number> {
  const res = await fetch(`${baseUrl}/openai/rage/quips`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  await res.text();
  return res.status;
}

/** All message contents forwarded to OpenAI on the first completion call. */
function forwardedText(): string {
  expect(mockCreate).toHaveBeenCalled();
  const args = mockCreate.mock.calls[0]![0] as unknown as {
    messages: Array<{ role: string; content: string }>;
  };
  return args.messages.map((m) => m.content).join("\n");
}

describe("/openai/rage/quips — grudge addenda reach the AI", () => {
  it("wrong_turn at grudgeLevel 4 forwards the level-4 wrong_turn addendum", async () => {
    const status = await postQuip({
      event: "wrong_turn",
      rageLevel: 2,
      grudgeLevel: 4,
    });
    expect(status).toBe(200);
    expect(forwardedText()).toContain(
      "this is a pattern, not a one-off. Make the shame personal and historical.",
    );
  });

  it("speeding at grudgeLevel 5 forwards the level-5 speeding addendum", async () => {
    const status = await postQuip({
      event: "speeding",
      rageLevel: 3,
      grudgeLevel: 5,
    });
    expect(status).toBe(200);
    expect(forwardedText()).toContain(
      "GRUDGE LEVEL 5: You have begged this driver to slow down across many trips.",
    );
  });

  it("arrival at grudgeLevel 5 forwards the level-5 arrival addendum", async () => {
    const status = await postQuip({
      event: "arrival",
      rageLevel: 1,
      grudgeLevel: 5,
    });
    expect(status).toBe(200);
    expect(forwardedText()).toContain(
      "GRUDGE LEVEL 5: Before the (reluctant) acknowledgement that they made it",
    );
  });

  it("control: wrong_turn at grudgeLevel 0 forwards NO grudge addendum", async () => {
    const status = await postQuip({
      event: "wrong_turn",
      rageLevel: 2,
      grudgeLevel: 0,
    });
    expect(status).toBe(200);
    const text = forwardedText();
    expect(text).not.toContain("GRUDGE LEVEL 5");
    expect(text).not.toContain("this is a pattern, not a one-off");
  });
});
