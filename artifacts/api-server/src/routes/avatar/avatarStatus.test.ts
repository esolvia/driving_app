/**
 * Tests for POST /avatar/status — the liveness check the mobile app polls
 * every 30 s to detect expired LiveAvatar sessions.
 *
 * Strategy: mount the real Express router, inject fake sessions via the
 * `_sessionsForTest` export (no real WebSocket or LiveAvatar API needed),
 * and exercise the route through real HTTP.
 *
 * Covers:
 *  - Unknown session ID → { alive: false }
 *  - Known session with ws.readyState === WebSocket.OPEN (1) → { alive: true }
 *  - Known session with ws.readyState === WebSocket.CLOSED (3) → { alive: false }
 *  - Known session with ws.readyState === WebSocket.CLOSING (2) → { alive: false }
 *  - Missing / malformed body → 400
 *
 * Run: pnpm --filter @workspace/api-server run test
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  afterEach,
} from "vitest";
import http from "node:http";
import express from "express";
import avatarRouter, { _sessionsForTest } from "./liveavatar.js";

// ── minimal fake session shape ──────────────────────────────────────────────
// The status route only reads `session.ws.readyState`, so this is all we need.

function fakeSession(readyState: number) {
  return {
    sessionToken: "tok",
    ws: { readyState, send: () => {}, close: () => {}, addEventListener: () => {} } as unknown as WebSocket,
    connected: Promise.resolve(),
    speakChain: Promise.resolve(),
    keepAlive: setInterval(() => {}, 9_999_999) as ReturnType<typeof setInterval>,
    speakEndedWaiters: new Map<string, () => void>(),
  };
}

// ── HTTP test server ────────────────────────────────────────────────────────

let server: http.Server;
let base: string;

beforeAll(
  () =>
    new Promise<void>((resolve) => {
      const app = express();
      app.use(express.json());
      app.use("/api", avatarRouter);
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address() as import("net").AddressInfo;
        base = `http://127.0.0.1:${port}/api`;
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

afterEach(() => {
  // Clean up any sessions injected during a test so they don't leak.
  // Also clear the keepAlive timer so the process can exit cleanly.
  for (const [id, s] of _sessionsForTest) {
    clearInterval(s.keepAlive);
    _sessionsForTest.delete(id);
  }
});

// ── helpers ─────────────────────────────────────────────────────────────────

async function postStatus(body: unknown) {
  const res = await fetch(`${base}/avatar/status`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

// ── tests ───────────────────────────────────────────────────────────────────

describe("POST /avatar/status — unknown session", () => {
  it("returns { alive: false } for a session ID that was never created", async () => {
    const { status, body } = await postStatus({ sessionId: "does-not-exist" });
    expect(status).toBe(200);
    expect(body.alive).toBe(false);
  });

  it("returns { alive: false } for a randomly generated ID", async () => {
    const { body } = await postStatus({ sessionId: `ghost-${Math.random()}` });
    expect(body.alive).toBe(false);
  });
});

describe("POST /avatar/status — live session (ws OPEN)", () => {
  it("returns { alive: true } when the session's WebSocket is OPEN (readyState 1)", async () => {
    _sessionsForTest.set("live-session", fakeSession(WebSocket.OPEN)); // 1
    const { status, body } = await postStatus({ sessionId: "live-session" });
    expect(status).toBe(200);
    expect(body.alive).toBe(true);
  });
});

describe("POST /avatar/status — closed/closing WebSocket", () => {
  it("returns { alive: false } when ws.readyState is CLOSED (3)", async () => {
    _sessionsForTest.set("closed-session", fakeSession(WebSocket.CLOSED)); // 3
    const { body } = await postStatus({ sessionId: "closed-session" });
    expect(body.alive).toBe(false);
  });

  it("returns { alive: false } when ws.readyState is CLOSING (2)", async () => {
    _sessionsForTest.set("closing-session", fakeSession(WebSocket.CLOSING)); // 2
    const { body } = await postStatus({ sessionId: "closing-session" });
    expect(body.alive).toBe(false);
  });

  it("returns { alive: false } when ws.readyState is CONNECTING (0)", async () => {
    _sessionsForTest.set("connecting-session", fakeSession(WebSocket.CONNECTING)); // 0
    const { body } = await postStatus({ sessionId: "connecting-session" });
    expect(body.alive).toBe(false);
  });
});

describe("POST /avatar/status — input validation", () => {
  it("rejects a body with no sessionId with 400", async () => {
    const { status } = await postStatus({});
    expect(status).toBe(400);
  });

  it("rejects a body where sessionId is not a string with 400", async () => {
    const { status } = await postStatus({ sessionId: 42 });
    expect(status).toBe(400);
  });

  it("rejects an empty body with 400", async () => {
    const res = await fetch(`${base}/avatar/status`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    expect(res.status).toBe(400);
  });
});
