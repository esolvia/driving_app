/**
 * Integration smoke tests for GET /maps/google-stats.
 *
 * The endpoint is protected by requireAuth (Bearer JWT). These tests confirm:
 *   1. Missing Authorization header → 401
 *   2. Malformed / invalid token    → 401
 *   3. Valid Bearer JWT             → 200 with the expected shape
 *
 * SESSION_SECRET is set via vi.hoisted so it is captured by google.ts at
 * module-load time (static imports are hoisted above top-level statements
 * in Vitest's ESM transform).
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";

// ── Set SESSION_SECRET before google.ts captures it at module load ────────
const { TEST_SECRET } = vi.hoisted(() => {
  const TEST_SECRET = "google-stats-test-secret-min-32-chars!!";
  process.env.SESSION_SECRET = TEST_SECRET;
  return { TEST_SECRET };
});

import mapsRouter from "./google";

// ── Server harness ────────────────────────────────────────────────────────

let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  // Attach a no-op logger — pino-http is not mounted in tests.
  app.use((req, _res, next) => {
    (req as unknown as Record<string, unknown>).log = {
      error: () => {},
      warn: () => {},
      info: () => {},
    };
    next();
  });
  app.use("/api", mapsRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

// ── Helper ────────────────────────────────────────────────────────────────

function makeToken(userId = 1, secret = TEST_SECRET, expiresIn: string | number = "1h") {
  return jwt.sign({ userId }, secret, { expiresIn } as jwt.SignOptions);
}

async function getStats(authHeader?: string) {
  const headers: Record<string, string> = {};
  if (authHeader !== undefined) headers["Authorization"] = authHeader;
  const r = await fetch(`${base}/maps/google-stats`, { headers });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

// ── Tests ─────────────────────────────────────────────────────────────────

describe("GET /api/maps/google-stats — authentication", () => {
  it("returns 401 when the Authorization header is absent", async () => {
    const { status, body } = await getStats();
    expect(status).toBe(401);
    expect(body).toHaveProperty("error");
  });

  it("returns 401 when Authorization header is present but has no Bearer prefix", async () => {
    const token = makeToken();
    const { status, body } = await getStats(token); // raw token, no "Bearer "
    expect(status).toBe(401);
    expect(body).toHaveProperty("error");
  });

  it("returns 401 for a token signed with the wrong secret", async () => {
    const badToken = makeToken(1, "wrong-secret-that-is-long-enough-!!!");
    const { status, body } = await getStats(`Bearer ${badToken}`);
    expect(status).toBe(401);
    expect(typeof body.error).toBe("string");
  });

  it("returns 401 for a clearly invalid / garbage token string", async () => {
    const { status, body } = await getStats("Bearer not.a.real.jwt");
    expect(status).toBe(401);
    expect(body).toHaveProperty("error");
  });

  it("returns 401 for an expired token", async () => {
    // Sign with expiresIn 1 second and backdate by setting iat in the past via
    // a negative expiry.  jwt.sign supports numeric expiresIn (seconds).
    const expiredToken = jwt.sign(
      { userId: 1, iat: Math.floor(Date.now() / 1000) - 3600 },
      TEST_SECRET,
      { expiresIn: 1 } as jwt.SignOptions,
    );
    // The token's exp = iat + 1, which is already in the past.
    const { status } = await getStats(`Bearer ${expiredToken}`);
    expect(status).toBe(401);
  });
});

describe("GET /api/maps/google-stats — authenticated response shape", () => {
  it("returns 200 with a valid Bearer JWT", async () => {
    const token = makeToken();
    const { status } = await getStats(`Bearer ${token}`);
    expect(status).toBe(200);
  });

  it("response includes sinceBoot, lastWindowDeltas, rateLimitStreaks, and thresholds", async () => {
    const token = makeToken();
    const { status, body } = await getStats(`Bearer ${token}`);
    expect(status).toBe(200);
    expect(body).toHaveProperty("sinceBoot");
    expect(body).toHaveProperty("lastWindowDeltas");
    expect(body).toHaveProperty("rateLimitStreaks");
    expect(body).toHaveProperty("thresholds");
  });

  it("thresholds block contains warnRatioPct, minCallsPerWindow, and windowMs", async () => {
    const token = makeToken();
    const { body } = await getStats(`Bearer ${token}`);
    const thresholds = body.thresholds as Record<string, unknown>;
    expect(typeof thresholds.warnRatioPct).toBe("number");
    expect(typeof thresholds.minCallsPerWindow).toBe("number");
    expect(typeof thresholds.windowMs).toBe("number");
  });

  it("sinceBoot, lastWindowDeltas, and rateLimitStreaks are plain objects", async () => {
    const token = makeToken();
    const { body } = await getStats(`Bearer ${token}`);
    expect(typeof body.sinceBoot).toBe("object");
    expect(typeof body.lastWindowDeltas).toBe("object");
    expect(typeof body.rateLimitStreaks).toBe("object");
  });
});
