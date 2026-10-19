/**
 * Tests for the per-IP rate limiter on POST /maps/places.
 *
 * The API server runs behind Replit's proxy; app.ts sets `trust proxy: 1`
 * so req.ip resolves to the real client IP from X-Forwarded-For instead of
 * the proxy address. This suite mirrors that setting and proves:
 *   - two distinct client IPs get independent 30/min buckets
 *   - a single IP exhausting its bucket gets a 429
 *
 * Google/Photon fetches are stubbed so the suite runs offline.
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

// routes/index.ts conditionally require()s a dev router when NODE_ENV isn't
// "production"; that module doesn't resolve under vitest. Force production
// mode BEFORE app.ts (and its route tree) is imported.
vi.hoisted(() => {
  process.env.NODE_ENV = "production";
});

// Import the REAL production app (app.ts) — including its `trust proxy`
// setting — so a regression there fails this test.
import app from "../../app";
import { placesRate } from "./google";

let server: http.Server;
let base: string;
// Real fetch, captured before stubbing, so test requests actually hit the server.
const realFetch = globalThis.fetch;

beforeAll(async () => {
  // Sanity-check the production wiring itself: app.ts must trust exactly
  // one proxy hop so req.ip resolves from X-Forwarded-For.
  expect(app.get("trust proxy")).toBe(1);

  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;

  // Stub all outbound fetches (Google Places / Photon) with an empty result.
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ features: [], places: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    ),
  );
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

beforeEach(() => {
  placesRate.clear();
});

async function searchPlaces(ip: string) {
  return realFetch(`${base}/maps/places`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": ip,
    },
    body: JSON.stringify({ query: "coffee" }),
  });
}

describe("POST /maps/places per-IP rate limiter", () => {
  it("keys the bucket on the forwarded client IP, not the proxy address", async () => {
    // Exhaust IP A's 30-request budget.
    for (let i = 0; i < 30; i++) {
      const r = await searchPlaces("1.2.3.4");
      expect(r.status).not.toBe(429);
    }
    const blocked = await searchPlaces("1.2.3.4");
    expect(blocked.status).toBe(429);

    // A different client IP must still have a fresh, independent bucket.
    const other = await searchPlaces("9.8.7.6");
    expect(other.status).not.toBe(429);

    // The limiter tracked two separate buckets, not one shared one.
    expect(placesRate.has("1.2.3.4")).toBe(true);
    expect(placesRate.has("9.8.7.6")).toBe(true);
  });

  it("returns 429 on the 31st request from the same IP", async () => {
    for (let i = 0; i < 30; i++) {
      await searchPlaces("5.6.7.8");
    }
    const r = await searchPlaces("5.6.7.8");
    expect(r.status).toBe(429);
    const body = (await r.json()) as { error?: string };
    expect(body.error).toMatch(/too many/i);
  });
});
