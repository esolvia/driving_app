/**
 * Tests for the in-memory sliding-window rate limiter on
 * POST /api/companion/sample-quote.
 *
 * The OpenAI client and pg pool are mocked so the suite runs offline.
 * The rate-limiter state (sampleQuoteHits) is cleared between tests.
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
import { openai } from "@workspace/integrations-openai-ai-server";

// ── pg mock ────────────────────────────────────────────────────────────────
vi.mock("pg", () => {
  class FakePool {
    async query() { return { rows: [] }; }
    async end() {}
  }
  return { Pool: FakePool };
});

// ── OpenAI mock ────────────────────────────────────────────────────────────
vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: {
      completions: {
        create: vi.fn().mockResolvedValue({
          choices: [{ message: { content: "Typical Karen quote." } }],
        }),
      },
    },
    images: { generate: vi.fn() },
  },
}));

// Set SESSION_SECRET before importing the router
process.env.SESSION_SECRET = "[REDACTED]";

// ── import after mocks ─────────────────────────────────────────────────────
import companionRouter, { sampleQuoteHits } from "./companion.js";

// ── server setup ───────────────────────────────────────────────────────────
let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
  // Mirror the production trust-proxy setting so req.ip behaves correctly.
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
  // Reset the rate-limiter state between tests so they are independent.
  sampleQuoteHits.clear();
  vi.mocked(openai.chat.completions.create).mockClear();
});

// ── helpers ────────────────────────────────────────────────────────────────

async function sampleQuote(overrideIp?: string) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  // The test server has trust proxy:1, so X-Forwarded-For is respected.
  if (overrideIp) headers["x-forwarded-for"] = overrideIp;

  return fetch(`${base}/companion/sample-quote`, {
    method: "POST",
    headers,
    body: JSON.stringify({ character_type: "karen" }),
  });
}

// ── tests ──────────────────────────────────────────────────────────────────

describe("POST /api/companion/sample-quote rate limiter", () => {
  it("blocks the 21st rapid preview request from one IP before it reaches OpenAI", async () => {
    const results = await Promise.all(
      Array.from({ length: 21 }, () => sampleQuote("1.2.3.4")),
    );

    for (const r of results.slice(0, 20)) {
      expect(r.status).toBe(200);
    }
    expect(results[20]!.status).toBe(429);
    expect(results[20]!.headers.get("retry-after")).toMatch(/^[1-9]\d*$/);
    expect(openai.chat.completions.create).toHaveBeenCalledTimes(20);
  });

  it("includes a Retry-After header on 429", async () => {
    await Promise.all(
      Array.from({ length: 20 }, () => sampleQuote("9.10.11.12")),
    );
    const r = await sampleQuote("9.10.11.12");
    expect(r.status).toBe(429);
    const retryAfter = r.headers.get("retry-after");
    expect(retryAfter).toBeTruthy();
    const seconds = Number(retryAfter);
    expect(seconds).toBeGreaterThan(0);
    expect(seconds).toBeLessThanOrEqual(60);
  });

  it("returns a JSON body with error and retryAfter on 429", async () => {
    await Promise.all(
      Array.from({ length: 20 }, () => sampleQuote("13.14.15.16")),
    );
    const r = await sampleQuote("13.14.15.16");
    const body = await r.json() as { error: string; retryAfter: number };
    expect(body.error).toBeTruthy();
    expect(typeof body.retryAfter).toBe("number");
  });

  it("does NOT limit a different IP after the first IP is exhausted", async () => {
    await Promise.all(
      Array.from({ length: 20 }, () => sampleQuote("21.22.23.24")),
    );
    // A different IP should still be allowed
    const r = await sampleQuote("21.22.23.25");
    expect(r.status).toBe(200);
  });

  it("restores access after the window expires", async () => {
    // Import the unit-testable helper and the backing map directly
    const { sampleQuoteRateLimited } = await import("./companion.js");

    const ip = "30.31.32.33";
    const windowMs = 60_000;
    const now = Date.now();

    // Inject 20 timestamps that are just inside the window
    sampleQuoteHits.set(ip, Array.from({ length: 20 }, (_, i) => now - windowMs + i + 1));

    // Should be blocked (20 hits still in window)
    const blocked = sampleQuoteRateLimited(ip, now);
    expect(blocked.limited).toBe(true);

    // Advance time past the window — all timestamps now expired
    const futureNow = now + windowMs + 1;
    const allowed = sampleQuoteRateLimited(ip, futureNow);
    expect(allowed.limited).toBe(false);
  });
});
