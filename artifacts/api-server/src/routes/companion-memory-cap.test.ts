/**
 * Boundary coverage for the five-trip free companion-memory allowance.
 *
 * The route has to distinguish a sixth regular trip from a founding member's
 * sixth trip using the signed JWT claim; this test exercises that boundary
 * through the actual Express middleware and route handler.
 */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import jwt from "jsonwebtoken";

const memoryStore = new Map<number, { memory_summary: string; trip_count: number }>();

vi.mock("pg", () => {
  class FakePool {
    async query(sql: string, params: unknown[] = []) {
      const text = sql.replace(/\s+/g, " ").trim();
      if (/^(CREATE|ALTER|BEGIN|COMMIT|ROLLBACK|SELECT pg_advisory_xact_lock)/i.test(text)) {
        return { rows: [] };
      }
      if (/SELECT .*FROM rr_companion_memory/i.test(text)) {
        const row = memoryStore.get(Number(params[0]));
        return { rows: row ? [{ ...row }] : [] };
      }
      if (/INSERT INTO rr_companion_memory/i.test(text)) {
        const userId = Number(params[0]);
        const summary = String(params[1]);
        const increment = Number(params[2]);
        const current = memoryStore.get(userId);
        const trip_count = (current?.trip_count ?? 0) + increment;
        memoryStore.set(userId, { memory_summary: summary, trip_count });
        return { rows: [{ trip_count }] };
      }
      return { rows: [] };
    }

    async connect() {
      return { query: this.query.bind(this), release() {} };
    }
  }
  return { Pool: FakePool };
});

const createMock = vi.hoisted(() => vi.fn());
vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: { chat: { completions: { create: createMock } } },
}));

const JWT_TEST_SECRET = vi.hoisted(() => {
  const secret = "test-secret-at-least-32-chars-long";
  process.env.SESSION_SECRET = secret;
  return secret;
});

import companionRouter from "./companion.js";

let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api", companionRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  memoryStore.clear();
  createMock.mockReset();
  createMock.mockResolvedValue({
    choices: [{ message: { content: "ABOUT THEM:\n- Likes long drives.\n\nOPEN THREADS:" } }],
  });
});

async function postSixthTrip(userId: number, isFoundingMember: boolean) {
  const token = jwt.sign({ userId, isFoundingMember }, JWT_TEST_SECRET, { expiresIn: "5m" });
  const response = await fetch(`${base}/companion/memory/update`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ turns: [{ role: "user", content: "Remember this drive." }] }),
  });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}

describe("POST /companion/memory/update five-trip free-memory cap", () => {
  it("allows a non-founding user's fifth trip", async () => {
    memoryStore.set(100, { memory_summary: "Existing memory", trip_count: 4 });

    const { status, body } = await postSixthTrip(100, false);

    expect(status).toBe(200);
    expect(body.tripCount).toBe(5);
    expect(memoryStore.get(100)?.trip_count).toBe(5);
    expect(createMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a non-founding user's sixth trip with MEMORY_CAP_REACHED", async () => {
    memoryStore.set(101, { memory_summary: "Existing memory", trip_count: 5 });

    const { status, body } = await postSixthTrip(101, false);

    expect(status).toBe(402);
    expect(body.code).toBe("MEMORY_CAP_REACHED");
    expect(memoryStore.get(101)?.trip_count).toBe(5);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("allows a founding member's sixth trip when the JWT carries isFoundingMember", async () => {
    memoryStore.set(202, { memory_summary: "Existing memory", trip_count: 5 });

    const { status, body } = await postSixthTrip(202, true);

    expect(status).toBe(200);
    expect(body.tripCount).toBe(6);
    expect(memoryStore.get(202)?.trip_count).toBe(6);
    expect(createMock).toHaveBeenCalledTimes(1);
  });
});