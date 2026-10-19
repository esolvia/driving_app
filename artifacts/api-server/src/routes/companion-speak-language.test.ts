/**
 * Tests for speak_language handling in the companion routes:
 *  - POST /api/companion/sample-quote forwards a supported speak_language
 *    into the system prompt (LANGUAGE block) and ignores unsupported codes.
 *  - PUT /api/companion/profile rejects unsupported speak_language codes.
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

// ── OpenAI mock ────────────────────────────────────────────────────────────
const createMock = vi.fn().mockResolvedValue({
  choices: [{ message: { content: "Sample quote." } }],
});
vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: { completions: { create: (...args: unknown[]) => createMock(...args) } },
    images: { generate: vi.fn() },
  },
}));

// companion.ts captures SESSION_SECRET at module load (static imports are
// hoisted above this statement), so reuse the pre-existing value when the
// environment already provides one; otherwise set a test secret.
const JWT_TEST_SECRET =
  process.env.SESSION_SECRET ?? "test-secret-at-least-32-chars-long";
process.env.SESSION_SECRET = JWT_TEST_SECRET;

// ── import after mocks ─────────────────────────────────────────────────────
import companionRouter, { sampleQuoteHits } from "./companion.js";
import jwt from "jsonwebtoken";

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

async function sampleQuote(body: Record<string, unknown>, ip = "50.60.70.80") {
  return fetch(`${base}/companion/sample-quote`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify(body),
  });
}

/** Extract the system prompt sent to OpenAI on the most recent call. */
function lastSystemPrompt(): string {
  const call = createMock.mock.calls.at(-1);
  const messages = (call?.[0] as any)?.messages ?? [];
  return messages.find((m: any) => m.role === "system")?.content ?? "";
}

// ── tests ──────────────────────────────────────────────────────────────────

describe("POST /api/companion/sample-quote speak_language", () => {
  it("injects the LANGUAGE block for a supported non-English code", async () => {
    const r = await sampleQuote({ character_type: "karen", speak_language: "es" });
    expect(r.status).toBe(200);
    const prompt = lastSystemPrompt();
    expect(prompt).toContain("LANGUAGE:");
    expect(prompt).toContain("Spanish");
  });

  it("omits the LANGUAGE block for English", async () => {
    const r = await sampleQuote({ character_type: "karen", speak_language: "en" });
    expect(r.status).toBe(200);
    expect(lastSystemPrompt()).not.toContain("LANGUAGE:");
  });

  it("omits the LANGUAGE block when speak_language is missing", async () => {
    const r = await sampleQuote({ character_type: "karen" });
    expect(r.status).toBe(200);
    expect(lastSystemPrompt()).not.toContain("LANGUAGE:");
  });

  it("falls back to English for an unsupported code", async () => {
    const r = await sampleQuote({ character_type: "karen", speak_language: "xx" });
    expect(r.status).toBe(200);
    expect(lastSystemPrompt()).not.toContain("LANGUAGE:");
  });
});

describe("PUT /api/companion/profile speak_language validation", () => {
  async function putProfile(body: Record<string, unknown>) {
    const token = await mintToken();
    return fetch(`${base}/companion/profile`, {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(body),
    });
  }

  it("rejects an unsupported language code with 400", async () => {
    const r = await putProfile({ speak_language: "klingon" });
    expect(r.status).toBe(400);
    const body = (await r.json()) as { error: string };
    expect(body.error).toMatch(/speak_language/);
  });

  it("accepts a supported language code", async () => {
    const r = await putProfile({ speak_language: "es" });
    // pg is mocked to return empty rows; anything but a 400 means
    // validation passed and the handler proceeded to persistence.
    expect(r.status).not.toBe(400);
  });
});

// ── auth token helper ──────────────────────────────────────────────────────
// Mint a token the requireAuth middleware in companion.ts accepts (signed
// with SESSION_SECRET, containing userId).
async function mintToken(): Promise<string> {
  return jwt.sign({ userId: 1 }, JWT_TEST_SECRET, {
    expiresIn: "5m",
  });
}
