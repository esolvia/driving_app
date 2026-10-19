/**
 * Integration tests for the companion-memory API using a stateful pg mock.
 * They cover truncation, reset fencing, and the free-memory entitlement cap.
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
const epochStore = new Map<number, number>();
const connectDelay = vi.hoisted(() => ({
  enabled: false,
  started: null as (() => void) | null,
  wait: null as Promise<void> | null,
}));

vi.mock("pg", () => {
  class FakePool {
    async query(sql: string, params: unknown[] = []) {
      const text = sql.replace(/\s+/g, " ").trim();

      if (/^(CREATE|ALTER)/i.test(text) || text.startsWith("--")) {
        return { rows: [] };
      }

      if (/SELECT reset_epoch FROM rr_companion_memory_epoch/i.test(text)) {
        const reset_epoch = epochStore.get(Number(params[0]));
        return { rows: reset_epoch === undefined ? [] : [{ reset_epoch }] };
      }

      if (/INSERT INTO rr_companion_memory_epoch/i.test(text)) {
        const userId = Number(params[0]);
        const reset_epoch = (epochStore.get(userId) ?? 0) + 1;
        epochStore.set(userId, reset_epoch);
        return { rows: [{ reset_epoch }] };
      }

      if (/SELECT \* FROM rr_companion_profile/i.test(text)) {
        return { rows: [{ user_id: Number(params[0]) }] };
      }

      if (/SELECT .*FROM rr_companion_memory/i.test(text)) {
        const row = memoryStore.get(Number(params[0]));
        return { rows: row ? [{ ...row }] : [] };
      }

      if (/INSERT INTO rr_companion_memory/i.test(text)) {
        const userId = Number(params[0]);
        const summary = String(params[1]);
        const increment = Number(params[2] ?? 1);
        const trip_count = (memoryStore.get(userId)?.trip_count ?? 0) + increment;
        memoryStore.set(userId, { memory_summary: summary, trip_count });
        return { rows: [{ trip_count }] };
      }

      if (/DELETE FROM rr_companion_memory/i.test(text)) {
        memoryStore.delete(Number(params[0]));
        return { rows: [] };
      }

      return { rows: [] };
    }

    async connect() {
      if (connectDelay.enabled) {
        connectDelay.enabled = false;
        connectDelay.started?.();
        await connectDelay.wait;
      }
      return { query: this.query.bind(this), release() {} };
    }

    async end() {}
  }

  return { Pool: FakePool };
});

const createMock = vi.hoisted(() => vi.fn());
vi.mock("@workspace/integrations-openai-ai-server", () => ({
  openai: {
    chat: { completions: { create: createMock } },
    images: { generate: vi.fn() },
  },
}));

const verifyRevenueCatPremiumMock = vi.hoisted(() => vi.fn());
vi.mock("../lib/revenuecat.js", () => ({
  hasActiveRevenueCatPremiumEntitlement: verifyRevenueCatPremiumMock,
}));

const JWT_TEST_SECRET = vi.hoisted(() => {
  const secret = process.env.SESSION_SECRET ?? "test-secret-at-least-32-chars-long";
  process.env.SESSION_SECRET = secret;
  return secret;
});

import companionRouter, {
  getCompanionMemory,
  MAX_SUMMARY_CHARS,
} from "./companion.js";

let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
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
  memoryStore.clear();
  epochStore.clear();
  connectDelay.enabled = false;
  connectDelay.started = null;
  connectDelay.wait = null;
  createMock.mockReset();
  verifyRevenueCatPremiumMock.mockReset();
  verifyRevenueCatPremiumMock.mockResolvedValue(false);
});

type UpdateOptions = {
  resetEpoch?: number;
  isPremium?: boolean;
  isFoundingMember?: boolean;
  source?: "interview" | "correction";
  turns?: Array<{ role: "user" | "assistant"; content: string }>;
};

function tokenFor(userId: number, options: UpdateOptions = {}): string {
  return jwt.sign(
    {
      userId,
      isPremium: options.isPremium ?? false,
      isFoundingMember: options.isFoundingMember ?? false,
    },
    JWT_TEST_SECRET,
    { expiresIn: "5m" },
  );
}

async function postMemoryUpdate(userId: number, options: UpdateOptions = {}) {
  const res = await fetch(`${base}/companion/memory/update`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${tokenFor(userId, options)}`,
    },
    body: JSON.stringify({
      turns: options.turns ?? [
        { role: "user", content: "My daughter Riley has the flu." },
        { role: "assistant", content: "Oh no, hope she feels better!" },
      ],
      resetEpoch: options.resetEpoch ?? 0,
      source: options.source,
    }),
  });
  return { status: res.status, body: (await res.json()) as any };
}

function buildOverlongSummary(): string {
  const about = [
    "ABOUT THEM:",
    "- Name is Dana; married to Sam, two kids (Riley and Max).",
    "- Works as an ER nurse; commutes to St. Mary's most mornings.",
  ];
  const threads = Array.from({ length: 160 }, (_, i) =>
    `- Thread ${i + 1}: Waiting to hear about life event ${i + 1} (2026-08-08 — unresolved, ask next trip)`,
  );
  return [...about, "", "OPEN THREADS:", ...threads].join("\n");
}

const overlong = buildOverlongSummary();
const overlongLines = overlong.split("\n");
const shortSummary =
  "ABOUT THEM:\n- Name is Dana.\n\nOPEN THREADS:\n- Riley has the flu (2026-08-08 — ask how she's feeling)";

describe("POST /companion/memory/update summary persistence", () => {
  it("stores a line-complete truncated summary and returns it", async () => {
    createMock.mockResolvedValue({ choices: [{ message: { content: overlong } }] });

    const { status, body } = await postMemoryUpdate(7);
    expect(status).toBe(200);
    expect(body.updated).toBe(true);
    expect(body.tripCount).toBe(1);

    const stored = memoryStore.get(7)!.memory_summary;
    expect(body.summary).toBe(stored);
    expect(stored.length).toBeLessThanOrEqual(MAX_SUMMARY_CHARS + 1);
    expect(stored.endsWith("…")).toBe(true);

    const lines = stored.split("\n");
    expect(lines.at(-1)).toBe("…");
    for (const line of lines.slice(0, -1)) {
      expect(overlongLines).toContain(line);
    }
    expect(lines).toContain("ABOUT THEM:");
    expect(lines).toContain("OPEN THREADS:");
  });

  it("returns exactly the summary embedded in future prompts", async () => {
    createMock.mockResolvedValue({ choices: [{ message: { content: overlong } }] });

    const { status, body } = await postMemoryUpdate(11);
    expect(status).toBe(200);
    expect(await getCompanionMemory(11)).toBe(body.summary);
    expect((await getCompanionMemory(11))!.split("\n").at(-1)).toBe("…");
  });

  it("does not alter a short summary", async () => {
    createMock.mockResolvedValue({ choices: [{ message: { content: shortSummary } }] });

    const { status, body } = await postMemoryUpdate(21);
    expect(status).toBe(200);
    expect(body.summary).toBe(shortSummary);
    expect(await getCompanionMemory(21)).toBe(shortSummary);
  });
});

describe("POST /companion/memory/update permanent resolved life events", () => {
  it("keeps an old recovery in ABOUT THEM through four unrelated later trips", async () => {
    const userId = 71;
    const recovery =
      "Daughter Emma had the flu in early August and recovered (2026-08-10).";
    memoryStore.set(userId, {
      memory_summary: `ABOUT THEM:\n- ${recovery}\n\nOPEN THREADS:`,
      trip_count: 0,
    });

    const unrelatedTrips = [
      "Traffic was light today and I took the parkway.",
      "I stopped for fuel and washed the windshield.",
      "The downtown garage was crowded this afternoon.",
      "I tried a different route home because of construction.",
    ];

    createMock.mockImplementation(async (request: any) => {
      const userPrompt = String(request.messages?.[1]?.content ?? "");
      expect(userPrompt).toContain(recovery);

      const tripNumber = createMock.mock.calls.length;
      const drivingTrivia = Array.from(
        { length: 45 },
        (_, index) =>
          `- Driving detail ${tripNumber}.${index + 1}: routine navigation trivia that may be compressed first.`,
      );
      return {
        choices: [{
          message: {
            content: [
              "ABOUT THEM:",
              `- ${recovery}`,
              ...drivingTrivia,
              "",
              "OPEN THREADS:",
            ].join("\n"),
          },
        }],
      };
    });

    for (const conversation of unrelatedTrips) {
      const { status, body } = await postMemoryUpdate(userId, {
        turns: [
          { role: "user", content: conversation },
          { role: "assistant", content: "Got it." },
        ],
      });
      expect(status).toBe(200);
      expect(body.summary).toContain(`ABOUT THEM:\n- ${recovery}`);
      expect(body.summary).not.toMatch(/OPEN THREADS:\s*\n- .*Emma/i);
    }

    expect(createMock).toHaveBeenCalledTimes(4);
    for (const [request] of createMock.mock.calls) {
      const systemPrompt = String(request.messages?.[0]?.content ?? "");
      expect(systemPrompt).toContain("DATED LIFE EVENTS in ABOUT THEM");
      expect(systemPrompt).toContain(
        "remove or compress frequent destinations, driving habits, and navigation chatter before any dated life event",
      );
    }

    const stored = memoryStore.get(userId);
    expect(stored?.trip_count).toBe(4);
    expect(stored?.memory_summary).toContain(`ABOUT THEM:\n- ${recovery}`);
    expect(await getCompanionMemory(userId)).toContain(recovery);
  });
});

describe("companion-memory reset fencing", () => {
  it("deletes only the authenticated user's summary and reports the new epoch", async () => {
    memoryStore.set(31, { memory_summary: "Driver likes jazz.", trip_count: 4 });
    memoryStore.set(32, { memory_summary: "Driver likes hiking.", trip_count: 2 });

    const reset = await fetch(`${base}/companion/memory`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${tokenFor(31)}` },
    });

    expect(reset.status).toBe(200);
    expect(await reset.json()).toEqual({ cleared: true, resetEpoch: 1 });
    expect(memoryStore.has(31)).toBe(false);
    expect(memoryStore.get(32)).toEqual({ memory_summary: "Driver likes hiking.", trip_count: 2 });
  });

  it("fences a delayed update that started before a reset", async () => {
    createMock.mockResolvedValue({ choices: [{ message: { content: shortSummary } }] });
    let markConnectStarted!: () => void;
    const connectStarted = new Promise<void>((resolve) => {
      markConnectStarted = resolve;
    });
    let releaseConnect!: () => void;
    connectDelay.wait = new Promise<void>((resolve) => {
      releaseConnect = resolve;
    });
    connectDelay.started = markConnectStarted;
    connectDelay.enabled = true;

    const delayedUpdate = postMemoryUpdate(41);
    await connectStarted;

    const reset = await fetch(`${base}/companion/memory`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${tokenFor(41)}` },
    });
    expect(reset.status).toBe(200);
    expect(await reset.json()).toEqual({ cleared: true, resetEpoch: 1 });

    releaseConnect();
    await expect(delayedUpdate).resolves.toMatchObject({
      status: 200,
      body: { updated: false, stale: true, resetEpoch: 1 },
    });
    expect(memoryStore.has(41)).toBe(false);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("returns the saved summary and reset epoch with the companion profile", async () => {
    memoryStore.set(51, { memory_summary: "Driver likes chess.", trip_count: 3 });
    epochStore.set(51, 8);

    const response = await fetch(`${base}/companion/profile`, {
      headers: { authorization: `Bearer ${tokenFor(51)}` },
    });

    expect(response.status).toBe(200);
    const profileBody = (await response.json()) as {
      memory: { summary: string | null; tripCount: number; resetEpoch: number };
    };
    expect(profileBody.memory).toEqual({
      summary: "Driver likes chess.",
      tripCount: 3,
      resetEpoch: 8,
    });
  });
});

describe("POST /companion/memory/update premium memory cap", () => {
  beforeEach(() => {
    createMock.mockResolvedValue({ choices: [{ message: { content: shortSummary } }] });
  });

  it("allows a RevenueCat subscriber past the free cap", async () => {
    memoryStore.set(32, { memory_summary: shortSummary, trip_count: 5 });
    verifyRevenueCatPremiumMock.mockResolvedValue(true);

    const { status, body } = await postMemoryUpdate(32);

    expect(status).toBe(200);
    expect(body.tripCount).toBe(6);
    expect(verifyRevenueCatPremiumMock).toHaveBeenCalledWith(32);
  });

  it("does not trust a stale premium JWT after entitlement ends", async () => {
    memoryStore.set(34, { memory_summary: shortSummary, trip_count: 5 });

    const { status, body } = await postMemoryUpdate(34, { isPremium: true });

    expect(status).toBe(402);
    expect(body.code).toBe("MEMORY_CAP_REACHED");
    expect(verifyRevenueCatPremiumMock).toHaveBeenCalledWith(34);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("keeps founding members uncapped without a RevenueCat lookup", async () => {
    memoryStore.set(35, { memory_summary: shortSummary, trip_count: 5 });

    const { status, body } = await postMemoryUpdate(35, { isFoundingMember: true });

    expect(status).toBe(200);
    expect(body.tripCount).toBe(6);
    expect(verifyRevenueCatPremiumMock).not.toHaveBeenCalled();
  });

  it("returns a retryable error when RevenueCat is unavailable", async () => {
    memoryStore.set(33, { memory_summary: shortSummary, trip_count: 5 });
    verifyRevenueCatPremiumMock.mockRejectedValue(new Error("RevenueCat unavailable"));

    const { status, body } = await postMemoryUpdate(33);

    expect(status).toBe(503);
    expect(body.code).toBe("SUBSCRIPTION_VERIFICATION_UNAVAILABLE");
    expect(createMock).not.toHaveBeenCalled();
  });
});