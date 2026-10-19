/**
 * Route-level cost-control verification (#cost-control, task: cost/perf hardening).
 *
 * The caching.test.ts suite proves the TtlCache helper coalesces; these tests
 * prove the actual HTTP routes are wired through it — i.e. two concurrent
 * identical requests hitting the real Express router produce exactly ONE
 * upstream Google fetch, cached repeats produce ZERO, the per-IP limiter
 * guards fresh (paid) reads, and the call counters record upstream traffic.
 *
 * Strategy: mount the real router, stub globalThis.fetch with a slow,
 * counting mock so the second concurrent request lands while the first is
 * still in flight.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import mapsRouter, {
  placesSearchCache,
  venueDetailsCache,
  reverseGeocodeCache,
  placesRate,
  googleCallStats,
} from "./google";

let server: http.Server;
let base: string;

async function startServer() {
  const app = express();
  app.use(express.json());
  // no-op logger (pino-http not mounted in tests)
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
}

async function stopServer() {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

/** Slow JSON response — keeps the upstream "in flight" long enough for a
 *  concurrent request to coalesce onto it. */
function slowJson(body: unknown, ms = 60): Promise<globalThis.Response> {
  return new Promise((resolve) =>
    setTimeout(
      () =>
        resolve(
          new Response(JSON.stringify(body), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          }),
        ),
      ms,
    ),
  );
}

const PLACES_BODY = {
  places: [
    {
      displayName: { text: "Joe's Pizza" },
      formattedAddress: "7 Carmine St, New York, NY",
      location: { latitude: 40.7304, longitude: -74.0027 },
      types: ["restaurant"],
    },
  ],
};

const GEOCODE_BODY = {
  status: "OK",
  results: [
    {
      types: ["street_address"],
      formatted_address: "123 Main St, Springfield, IL, USA",
      address_components: [
        { long_name: "123", types: ["street_number"] },
        { long_name: "Main St", types: ["route"] },
      ],
    },
  ],
};

// Capture the real fetch BEFORE stubbing — client requests to the test server
// must use it, or they'd hit the mock and never reach the router.
const realFetch = globalThis.fetch.bind(globalThis);

const savedKey = process.env.GOOGLE_API_KEY;
const savedLegacy = process.env.GOOGLE_MAPS_API_KEY;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(async () => {
  process.env.GOOGLE_API_KEY = "test-key";
  delete process.env.GOOGLE_MAPS_API_KEY;
  placesSearchCache._clear();
  venueDetailsCache._clear();
  reverseGeocodeCache._clear();
  placesRate.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  await startServer();
});

afterEach(async () => {
  await stopServer();
  vi.unstubAllGlobals();
  if (savedKey === undefined) delete process.env.GOOGLE_API_KEY;
  else process.env.GOOGLE_API_KEY = savedKey;
  if (savedLegacy === undefined) delete process.env.GOOGLE_MAPS_API_KEY;
  else process.env.GOOGLE_MAPS_API_KEY = savedLegacy;
});

// The test-server binds 127.0.0.1 so Express reports the same req.ip for every
// request — real per-IP behavior, exercised as a single client would see it.

describe("POST /maps/places — route-level coalescing", () => {
  it("two concurrent identical searches produce ONE Google call", async () => {
    fetchMock.mockImplementation(() => slowJson(PLACES_BODY));
    const body = JSON.stringify({ query: "pizza", lat: 40.73, lon: -74.0 });
    const opts = { method: "POST", headers: { "Content-Type": "application/json" }, body };
    const [a, b] = (await Promise.all([
      realFetch(`${base}/maps/places`, opts).then((r) => r.json()),
      realFetch(`${base}/maps/places`, opts).then((r) => r.json()),
    ])) as Array<{ places: Array<{ displayName: string }> }>;
    // fetchMock counts BOTH our own client calls and upstream calls — filter
    // to Google's host to count only upstream traffic.
    const upstream = fetchMock.mock.calls.filter((c) => String(c[0]).includes("googleapis.com"));
    expect(upstream).toHaveLength(1);
    expect(a.places[0].displayName).toBe("Joe's Pizza");
    expect(b.places[0].displayName).toBe("Joe's Pizza");
  });

  it("a repeat search inside the TTL is served from cache — ZERO further Google calls", async () => {
    fetchMock.mockImplementation(() => slowJson(PLACES_BODY, 5));
    const body = JSON.stringify({ query: "pizza", lat: 40.73, lon: -74.0 });
    const opts = { method: "POST", headers: { "Content-Type": "application/json" }, body };
    await realFetch(`${base}/maps/places`, opts);
    const before = fetchMock.mock.calls.filter((c) => String(c[0]).includes("googleapis.com")).length;
    const r = await realFetch(`${base}/maps/places`, opts);
    expect(r.status).toBe(200);
    const after = fetchMock.mock.calls.filter((c) => String(c[0]).includes("googleapis.com")).length;
    expect(after).toBe(before);
  });
});

describe("GET /maps/venue-details — route-level coalescing + limiter exemption", () => {
  const qs = "name=Joe%27s%20Pizza&lat=40.7304&lon=-74.0027";

  it("two concurrent identical taps produce ONE Google searchText call", async () => {
    fetchMock.mockImplementation(() => slowJson(PLACES_BODY));
    const [a, b] = await Promise.all([
      realFetch(`${base}/maps/venue-details?${qs}`),
      realFetch(`${base}/maps/venue-details?${qs}`),
    ]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const upstream = fetchMock.mock.calls.filter((c) => String(c[0]).includes("googleapis.com"));
    expect(upstream).toHaveLength(1);
  });

  it("cached venue reads bypass the per-IP limiter (free reads never eat the paid budget)", async () => {
    fetchMock.mockImplementation(() => slowJson(PLACES_BODY, 5));
    // Prime the cache with one paid call.
    expect((await realFetch(`${base}/maps/venue-details?${qs}`)).status).toBe(200);
    // Exhaust the per-IP paid-call budget artificially.
    const now = Date.now();
    placesRate.set("127.0.0.1", Array.from({ length: 100 }, () => now));
    placesRate.set("::1", Array.from({ length: 100 }, () => now));
    placesRate.set("::ffff:127.0.0.1", Array.from({ length: 100 }, () => now));
    // Cached read still succeeds; a different (fresh, paid) venue is limited.
    expect((await realFetch(`${base}/maps/venue-details?${qs}`)).status).toBe(200);
    expect(
      (await realFetch(`${base}/maps/venue-details?name=Other%20Venue&lat=41.0&lon=-75.0`)).status,
    ).toBe(429);
  });
});

describe("GET /maps/reverse-geocode — route-level coalescing", () => {
  const qs = "lat=39.7817&lon=-89.6501";

  it("two concurrent identical lookups produce ONE Google geocode call", async () => {
    fetchMock.mockImplementation(() => slowJson(GEOCODE_BODY));
    const [a, b] = (await Promise.all([
      realFetch(`${base}/maps/reverse-geocode?${qs}`).then((r) => r.json()),
      realFetch(`${base}/maps/reverse-geocode?${qs}`).then((r) => r.json()),
    ])) as Array<{ label: string | null }>;
    const upstream = fetchMock.mock.calls.filter((c) => String(c[0]).includes("googleapis.com"));
    expect(upstream).toHaveLength(1);
    expect(a.label).toBeTruthy();
    expect(b.label).toEqual(a.label);
  });

  it("nearby coords in the same ~11m bucket share one call; a distant coord does not", async () => {
    fetchMock.mockImplementation(() => slowJson(GEOCODE_BODY, 5));
    await realFetch(`${base}/maps/reverse-geocode?lat=39.78171&lon=-89.65012`);
    await realFetch(`${base}/maps/reverse-geocode?lat=39.78169&lon=-89.65008`); // same 4-decimal bucket
    let upstream = fetchMock.mock.calls.filter((c) => String(c[0]).includes("googleapis.com"));
    expect(upstream).toHaveLength(1);
    await realFetch(`${base}/maps/reverse-geocode?lat=40.5&lon=-90.5`);
    upstream = fetchMock.mock.calls.filter((c) => String(c[0]).includes("googleapis.com"));
    expect(upstream).toHaveLength(2);
  });
});

describe("Google call counters (#cost-control observability)", () => {
  it("an upstream Google call increments the per-endpoint counter", async () => {
    fetchMock.mockImplementation(() => slowJson(GEOCODE_BODY, 5));
    const beforeCalls = [...googleCallStats.values()].reduce((s, v) => s + v.calls, 0);
    await realFetch(`${base}/maps/reverse-geocode?lat=38.1&lon=-88.1`);
    const geocodeStats = [...googleCallStats.entries()].find(([k]) =>
      k.includes("maps.googleapis.com/maps/api/geocode"),
    );
    expect(geocodeStats).toBeDefined();
    const afterCalls = [...googleCallStats.values()].reduce((s, v) => s + v.calls, 0);
    expect(afterCalls).toBe(beforeCalls + 1);
  });
});
