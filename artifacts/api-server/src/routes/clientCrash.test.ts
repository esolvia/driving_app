/**
 * Integration tests for the crash phone-home routes.
 *
 *   POST /api/client-crash    — open (rate-limited) crash delivery
 *   GET  /api/client-crashes  — auth-gated listing (Bearer JWT, SESSION_SECRET)
 *
 * Postgres is replaced with a lightweight mock so the suite runs offline.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";

vi.hoisted(() => {
  process.env.NODE_ENV = "production";
});

// ── pg mock ────────────────────────────────────────────────────────────────
type QueryHandler = (text: string, values?: any[]) => { rows: any[] };
let _pgQueryHandler: QueryHandler = () => ({ rows: [] });
const _pgCalls: Array<{ text: string; values: any[] }> = [];

vi.mock("pg", () => {
  class FakePool {
    async query(text: string, values?: any[]) {
      _pgCalls.push({ text, values: values ?? [] });
      return _pgQueryHandler(text, values);
    }
    async end() {}
  }
  return { Pool: FakePool, default: { Pool: FakePool } };
});

// SESSION_SECRET must be present before the router import (captured at load).
const SESSION_SECRET = "[REDACTED]";
process.env.SESSION_SECRET = SESSION_SECRET;

import app from "../app";
import { clientCrashRate } from "./clientCrash.js";

let server: http.Server;
let base: string;

beforeAll(async () => {
  expect(app.get("trust proxy")).toBe(1);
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
  _pgQueryHandler = (text) => {
    if (text.startsWith("INSERT INTO rr_client_crashes")) {
      return { rows: [{ id: "1", created_at: "2026-08-08T00:00:00Z" }] };
    }
    if (text.includes("FROM rr_client_crashes")) {
      return {
        rows: [
          {
            id: "1",
            message: "boom",
            stack: "Error: boom",
            is_fatal: true,
            source: "global-handler",
            platform: "android 14",
            os_version: "14",
            app_version: "1.0.0",
            extra: null,
            created_at: "2026-08-08T00:00:00Z",
          },
        ],
      };
    }
    return { rows: [] };
  };
  _pgCalls.length = 0;
  clientCrashRate.clear();
});

function token() {
  return jwt.sign({ sub: "ops" }, SESSION_SECRET, { expiresIn: "1h" });
}

describe("POST /api/client-crash", () => {
  it("accepts a crash report without auth", async () => {
    const r = await fetch(`${base}/client-crash`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ message: "boom", stack: "Error: boom", appVersion: "1.0.0" }),
    });
    expect(r.status).toBe(201);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body.id).toBe("1");
  });

  it("rejects a report with no message", async () => {
    const r = await fetch(`${base}/client-crash`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(r.status).toBe(400);
  });

  it("gives each forwarded client IP an independent 30-report budget", async () => {
    async function reportCrash(ip: string) {
      return fetch(`${base}/client-crash`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip },
        body: JSON.stringify({ message: "boom" }),
      });
    }

    for (let i = 0; i < 30; i++) {
      expect((await reportCrash("1.2.3.4")).status).toBe(201);
    }
    expect((await reportCrash("1.2.3.4")).status).toBe(429);

    expect((await reportCrash("9.8.7.6")).status).toBe(201);
    expect(clientCrashRate.has("1.2.3.4")).toBe(true);
    expect(clientCrashRate.has("9.8.7.6")).toBe(true);
  });
});

describe("GET /api/client-crashes", () => {
  it("rejects anonymous requests", async () => {
    const r = await fetch(`${base}/client-crashes`);
    expect(r.status).toBe(401);
  });

  it("rejects an invalid token", async () => {
    const r = await fetch(`${base}/client-crashes`, {
      headers: { authorization: "Bearer not-a-real-token" },
    });
    expect(r.status).toBe(401);
  });

  it("returns crashes for a valid token and bounds the limit", async () => {
    const r = await fetch(`${base}/client-crashes?limit=99999`, {
      headers: { authorization: `Bearer ${token()}` },
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { crashes: Array<Record<string, unknown>> };
    expect(body.crashes).toHaveLength(1);
    expect(body.crashes[0].message).toBe("boom");
    // limit is clamped to 200
    const listCall = _pgCalls.find((c) => c.text.includes("FROM rr_client_crashes"));
    expect(listCall?.values[0]).toBe(200);
  });
});
