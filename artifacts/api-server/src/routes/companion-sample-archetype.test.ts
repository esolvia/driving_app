/**
 * Tests that POST /api/companion/sample-quote actually honors the
 * character_type sent by the wizard preview:
 *
 *  - every valid archetype is accepted and echoed back
 *  - each archetype produces a DISTINCT system prompt (no stale Karen
 *    default silently overriding the picker selection)
 *  - a missing / non-string character_type falls back to Karen gracefully
 *  - an unknown or empty-string character_type is rejected with 400
 *    (never a crash)
 *
 * The OpenAI client and pg pool are mocked so the suite runs offline.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  vi,
} from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

// ── pg mock ────────────────────────────────────────────────────────────────
vi.mock("pg", () => {
  class FakePool {
    async query() { return { rows: [] }; }
    async end() {}
  }
  return { Pool: FakePool };
});

// ── OpenAI mock — records every call so we can inspect the system prompt ──
const createMock = vi.fn().mockResolvedValue({
  choices: [{ message: { content: "A sample quote." } }],
});
vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: { completions: { create: (...args: any[]) => createMock(...args) } },
    images: { generate: vi.fn() },
  },
}));

// Set SESSION_SECRET before importing the router
process.env.SESSION_SECRET = "[REDACTED]";

// ── import after mocks ─────────────────────────────────────────────────────
import companionRouter, { sampleQuoteHits } from "./companion.js";
import { VALID_CHARACTER_TYPES } from "./openai/persona.js";

// ── server setup ───────────────────────────────────────────────────────────
let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.set("trust proxy", 1);
  app.use(express.json());
  app.use("/api", companionRouter);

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
  sampleQuoteHits.clear();
  createMock.mockClear();
});

// ── helpers ────────────────────────────────────────────────────────────────

type SampleQuoteResponse = {
  quote?: string;
  character_type?: string;
  companion_name?: string;
  error?: string;
};

let ipCounter = 0;
async function sampleQuote(body: unknown) {
  // Fresh IP per request so the rate limiter never interferes.
  ipCounter += 1;
  return fetch(`${base}/companion/sample-quote`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": `10.0.${Math.floor(ipCounter / 250)}.${ipCounter % 250}`,
    },
    body: JSON.stringify(body),
  });
}

/** System prompt string of the most recent OpenAI call. */
function lastSystemPrompt(): string {
  const call = createMock.mock.calls.at(-1);
  expect(call).toBeDefined();
  const messages = call![0].messages as { role: string; content: string }[];
  const sys = messages.find((m) => m.role === "system");
  expect(sys).toBeDefined();
  return sys!.content;
}

// ── tests ──────────────────────────────────────────────────────────────────

describe("POST /api/companion/sample-quote — archetype wiring", () => {
  it("accepts every valid archetype and echoes it back", async () => {
    for (const type of VALID_CHARACTER_TYPES) {
      const r = await sampleQuote({ character_type: type });
      expect(r.status, `archetype ${type}`).toBe(200);
      const data = (await r.json()) as SampleQuoteResponse;
      expect(data.character_type, `archetype ${type}`).toBe(type);
    }
  });

  it("builds a DISTINCT system prompt for each archetype (no stale Karen default)", async () => {
    const prompts = new Map<string, string>();
    for (const type of VALID_CHARACTER_TYPES) {
      const r = await sampleQuote({ character_type: type });
      expect(r.status).toBe(200);
      prompts.set(type, lastSystemPrompt());
    }
    // Every archetype must yield a unique prompt — if two collide, the
    // picker selection is being silently ignored somewhere.
    const unique = new Set(prompts.values());
    expect(unique.size).toBe(VALID_CHARACTER_TYPES.length);
    // And specifically: no non-Karen archetype may reuse the Karen prompt.
    const karen = prompts.get("karen")!;
    for (const [type, prompt] of prompts) {
      if (type === "karen") continue;
      expect(prompt, `archetype ${type} got the Karen prompt`).not.toBe(karen);
    }
  });

  it("falls back to the neutral persona (never Karen) when character_type is missing", async () => {
    const r = await sampleQuote({});
    expect(r.status).toBe(200);
    const data = (await r.json()) as SampleQuoteResponse;
    expect(data.character_type).toBe("buddy");
  });

  it("falls back to the neutral persona (never Karen) when character_type is not a string", async () => {
    const r = await sampleQuote({ character_type: 42 });
    expect(r.status).toBe(200);
    const data = (await r.json()) as SampleQuoteResponse;
    expect(data.character_type).toBe("buddy");
  });

  it("rejects an empty-string character_type with 400 (no crash)", async () => {
    const r = await sampleQuote({ character_type: "" });
    expect(r.status).toBe(400);
    const data = (await r.json()) as SampleQuoteResponse;
    expect(String(data.error)).toContain("character_type");
  });

  it("rejects an unknown character_type with 400 (no crash)", async () => {
    const r = await sampleQuote({ character_type: "villain" });
    expect(r.status).toBe(400);
  });
});
