/**
 * Tests for the Google Routes (computeRoutes) integration in POST /maps/directions.
 *
 * Covers:
 *   - Google success → traffic-aware driving response in the legacy shape
 *   - Walking mode → WALK travelMode, real Google durations (no 1.4 m/s fake)
 *   - Alternatives → routes array from Google
 *   - Google failure (API not enabled / error) → OSRM fallback
 *   - Per-IP rate limit (30/min, same policy as /maps/places)
 *
 * No live network: fetch is stubbed for routes.googleapis.com and
 * project-osrm.org; local test-server requests pass through.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import mapsRouter from "./google";

let server: http.Server;
let base: string;

async function startServer() {
  const app = express();
  // Match api-server's deployed topology: Replit supplies one trusted ingress
  // hop, so req.ip is the rightmost X-Forwarded-For value. Do not trust all
  // proxy hops here; that would let a caller choose the limiter bucket.
  app.set("trust proxy", 1);
  app.use(express.json());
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

// ── Google Routes mock factory ────────────────────────────────────────────

/** Minimal computeRoutes response. duration is traffic-aware; staticDuration is not. */
function makeGoogleRoutesResponse(
  routes: Array<{
    distanceMeters: number;
    staticSeconds: number;
    trafficSeconds: number;
    description?: string;
  }>,
) {
  return {
    routes: routes.map((r) => ({
      distanceMeters: r.distanceMeters,
      duration: `${r.trafficSeconds}s`,
      staticDuration: `${r.staticSeconds}s`,
      description: r.description ?? "I-95",
      // "_p~iF~ps|U_ulLnnqC" — the classic Google example polyline (2 points)
      polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" },
      legs: [
        {
          steps: [
            {
              distanceMeters: r.distanceMeters,
              staticDuration: `${r.staticSeconds}s`,
              navigationInstruction: {
                maneuver: "TURN_LEFT",
                instructions: "Turn left onto Main St",
              },
              startLocation: { latLng: { latitude: 40.7128, longitude: -74.006 } },
            },
          ],
        },
      ],
    })),
  };
}

function makeOsrmResponse(
  distanceMeters: number,
  durationSeconds: number,
  alternatives: Array<{ distanceMeters: number; durationSeconds: number }> = [],
) {
  const makeRoute = (distance: number, duration: number) => ({
    geometry: "_p~iF~ps|U_ulLnnqC",
    distance,
    duration,
    legs: [
      {
        distance,
        duration,
        steps: [
          {
            geometry: "_p~iF~ps|U_ulLnnqC",
            distance,
            duration,
            name: "Main St",
            maneuver: { type: "depart", modifier: undefined, location: [-74.006, 40.7128] },
          },
        ],
      },
    ],
  });
  return {
    code: "Ok",
    routes: [
      makeRoute(distanceMeters, durationSeconds),
      ...alternatives.map((route) => makeRoute(route.distanceMeters, route.durationSeconds)),
    ],
  };
}

type FetchStub = ReturnType<typeof vi.fn>;

/** Stub fetch: googleHandler / osrmHandler decide the upstream responses. */
function stubUpstreams(opts: {
  google: (init?: RequestInit) => { ok: boolean; status: number; body: unknown };
  osrm?: () => { ok: boolean; status: number; body: unknown };
}): FetchStub {
  const realFetch = globalThis.fetch.bind(globalThis);
  const stub = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    if (typeof url === "string" && url.includes("routes.googleapis.com")) {
      const r = opts.google(init);
      return Promise.resolve({
        ok: r.ok,
        status: r.status,
        json: async () => r.body,
      } as unknown as Response);
    }
    if (typeof url === "string" && url.includes("project-osrm.org")) {
      const r = opts.osrm?.() ?? { ok: true, status: 200, body: makeOsrmResponse(3220, 480) };
      return Promise.resolve({
        ok: r.ok,
        status: r.status,
        json: async () => r.body,
      } as unknown as Response);
    }
    return realFetch(url, init);
  });
  vi.stubGlobal("fetch", stub);
  return stub;
}

async function postDirections(extra: Record<string, unknown> = {}, forwardedFor?: string) {
  const r = await fetch(`${base}/maps/directions`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(forwardedFor ? { "x-forwarded-for": forwardedFor } : {}),
    },
    body: JSON.stringify({
      fromLat: 40.7128,
      fromLon: -74.006,
      toLat: 40.7614,
      toLon: -73.9776,
      ...extra,
    }),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

const FAKE_KEY = "TEST_ROUTES_KEY";

describe("POST /maps/directions — Google Routes first", () => {
  beforeEach(async () => {
    await startServer();
    process.env.GOOGLE_API_KEY = FAKE_KEY;
  });

  afterEach(async () => {
    delete process.env.GOOGLE_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await stopServer();
  });

  it("uses Google Routes when available — legacy response shape with traffic ETA", async () => {
    const stub = stubUpstreams({
      google: () => ({
        ok: true,
        status: 200,
        body: makeGoogleRoutesResponse([
          { distanceMeters: 5000, staticSeconds: 600, trafficSeconds: 900 },
        ]),
      }),
    });

    const { status, body } = await postDirections();
    expect(status).toBe(200);
    expect(body.distanceMeters).toBe(5000);
    expect(body.durationSeconds).toBe(600);           // staticDuration
    expect(body.durationInTrafficSeconds).toBe(900);  // traffic-aware duration
    expect(Array.isArray(body.coords)).toBe(true);
    expect((body.coords as unknown[]).length).toBeGreaterThan(0);
    const steps = body.steps as Array<Record<string, unknown>>;
    expect(steps.length).toBe(1);
    expect(steps[0]!.instruction).toBe("Turn left onto Main St");
    expect(steps[0]!.maneuver).toBe("left"); // mapped to OSRM-style modifier
    expect(typeof steps[0]!.lat).toBe("number");
    expect(typeof steps[0]!.lon).toBe("number");

    // OSRM must not have been called
    const osrmCalls = stub.mock.calls.filter(
      ([url]) => typeof url === "string" && (url as string).includes("project-osrm.org"),
    );
    expect(osrmCalls).toHaveLength(0);
  });

  it("driving requests use TRAFFIC_AWARE; walking uses WALK without routingPreference", async () => {
    const seenBodies: Array<Record<string, unknown>> = [];
    stubUpstreams({
      google: (init) => {
        seenBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return {
          ok: true,
          status: 200,
          body: makeGoogleRoutesResponse([
            { distanceMeters: 1300, staticSeconds: 1100, trafficSeconds: 1100 },
          ]),
        };
      },
    });

    await postDirections(); // driving
    await postDirections({ mode: "walking" });

    expect(seenBodies[0]!.travelMode).toBe("DRIVE");
    expect(seenBodies[0]!.routingPreference).toBe("TRAFFIC_AWARE_OPTIMAL");
    expect(seenBodies[1]!.travelMode).toBe("WALK");
    expect(seenBodies[1]!.routingPreference).toBeUndefined();
  });

  it("walking mode returns Google's real duration — NOT distance / 1.4", async () => {
    stubUpstreams({
      google: () => ({
        ok: true,
        status: 200,
        body: makeGoogleRoutesResponse([
          { distanceMeters: 1400, staticSeconds: 1200, trafficSeconds: 1200 },
        ]),
      }),
    });

    const { status, body } = await postDirections({ mode: "walking" });
    expect(status).toBe(200);
    expect(body.durationSeconds).toBe(1200);
    // The old fake pace would have produced 1400 / 1.4 = 1000
    expect(body.durationSeconds).not.toBe(1000);
  });

  it("alternatives=true returns a routes array from Google", async () => {
    stubUpstreams({
      google: () => ({
        ok: true,
        status: 200,
        body: makeGoogleRoutesResponse([
          { distanceMeters: 5000, staticSeconds: 600, trafficSeconds: 700, description: "I-95" },
          { distanceMeters: 6200, staticSeconds: 720, trafficSeconds: 780, description: "US-1" },
        ]),
      }),
    });

    const { status, body } = await postDirections({ alternatives: true });
    expect(status).toBe(200);
    const routes = body.routes as Array<Record<string, unknown>>;
    expect(routes).toHaveLength(2);
    expect(routes[0]!.summary).toBe("I-95");
    expect(routes[1]!.summary).toBe("US-1");
    expect(routes[1]!.durationInTrafficSeconds).toBe(780);
  });

  it("falls back to OSRM when Google Routes quota is exhausted (429)", async () => {
    const stub = stubUpstreams({
      google: () => ({
        ok: false,
        status: 429,
        body: {
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message: "Quota exceeded for quota metric 'ComputeRoutes requests'",
          },
        },
      }),
      osrm: () => ({
        ok: true,
        status: 200,
        body: makeOsrmResponse(3220, 480, [{ distanceMeters: 4100, durationSeconds: 610 }]),
      }),
    });

    const { status, body } = await postDirections({ alternatives: true });
    expect(status).toBe(200);
    const routes = body.routes as Array<Record<string, unknown>>;
    expect(routes).toHaveLength(2);
    expect(routes[0]).toMatchObject({
      distanceMeters: 3220,
      durationSeconds: 480,
      steps: [{
        instruction: "Head on Main St",
        distanceMeters: 3220,
        durationSeconds: 480,
        lat: 40.7128,
        lon: -74.006,
      }],
    });
    const coords = routes[0]!.coords as Array<[number, number]>;
    expect(coords.length).toBeGreaterThan(0);
    expect(coords.every(
      (point) => Array.isArray(point)
        && point.length === 2
        && point.every(Number.isFinite),
    )).toBe(true);
    expect(routes[1]).toMatchObject({ distanceMeters: 4100, durationSeconds: 610 });

    const osrmCalls = stub.mock.calls.filter(
      ([url]) => typeof url === "string" && (url as string).includes("project-osrm.org"),
    );
    expect(osrmCalls).toHaveLength(1);
  });

  it("falls back to OSRM when the Google Routes request rejects", async () => {
    const realFetch = globalThis.fetch.bind(globalThis);
    const stub = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (typeof url === "string" && url.includes("routes.googleapis.com")) {
        return Promise.reject(new TypeError("Google Routes quota connection reset"));
      }
      if (typeof url === "string" && url.includes("project-osrm.org")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => makeOsrmResponse(2800, 360),
        } as Response);
      }
      return realFetch(url, init);
    });
    vi.stubGlobal("fetch", stub);

    const { status, body } = await postDirections();
    expect(status).toBe(200);
    expect(body).toMatchObject({
      distanceMeters: 2800,
      durationSeconds: 360,
      steps: [{
        instruction: "Head on Main St",
        lat: 40.7128,
        lon: -74.006,
      }],
    });
    const coords = body.coords as Array<[number, number]>;
    expect(coords.length).toBeGreaterThan(0);
    expect(coords.every(
      (point) => Array.isArray(point)
        && point.length === 2
        && point.every(Number.isFinite),
    )).toBe(true);
  });

  it("falls back to OSRM when Google returns an empty routes payload", async () => {
    stubUpstreams({
      google: () => ({ ok: true, status: 200, body: { routes: [] } }),
      osrm: () => ({ ok: true, status: 200, body: makeOsrmResponse(2000, 300) }),
    });

    const { status, body } = await postDirections();
    expect(status).toBe(200);
    expect(body.distanceMeters).toBe(2000);
  });

  it("skips Google entirely when no key is configured", async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    const stub = stubUpstreams({
      google: () => ({ ok: true, status: 200, body: {} }),
      osrm: () => ({ ok: true, status: 200, body: makeOsrmResponse(1000, 120) }),
    });

    const { status, body } = await postDirections();
    expect(status).toBe(200);
    expect(body.distanceMeters).toBe(1000);
    const googleCalls = stub.mock.calls.filter(
      ([url]) => typeof url === "string" && (url as string).includes("routes.googleapis.com"),
    );
    expect(googleCalls).toHaveLength(0);
  });
});

// ── Rate limit — kept LAST: it exhausts the per-IP window for this process ──

describe("POST /maps/directions — per-IP rate limit", () => {
  beforeEach(async () => {
    await startServer();
    process.env.GOOGLE_API_KEY = FAKE_KEY;
    // Jump the clock forward 10 minutes so hits recorded by earlier describe
    // blocks (same module-level Map, same IP) are outside the 60s window.
    const realNow = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(realNow + 10 * 60 * 1000);
  });

  afterEach(async () => {
    delete process.env.GOOGLE_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await stopServer();
  });

  it("returns 429 after 30 requests within a minute", async () => {
    stubUpstreams({
      google: () => ({
        ok: true,
        status: 200,
        body: makeGoogleRoutesResponse([
          { distanceMeters: 5000, staticSeconds: 600, trafficSeconds: 700 },
        ]),
      }),
    });

    let last = 0;
    for (let i = 0; i < 30; i++) {
      const { status } = await postDirections();
      last = status;
    }
    expect(last).toBe(200);

    const { status, body } = await postDirections();
    expect(status).toBe(429);
    expect(String(body.error)).toMatch(/too many/i);
  });

  it("uses each forwarded client IP's own bucket without trusting a caller-supplied earlier hop", async () => {
    stubUpstreams({
      google: () => ({
        ok: true,
        status: 200,
        body: makeGoogleRoutesResponse([
          { distanceMeters: 5000, staticSeconds: 600, trafficSeconds: 700 },
        ]),
      }),
    });

    // In X-Forwarded-For, the proxy appends its immediate peer on the right.
    // With trust proxy: 1, the rightmost address is the only trusted client
    // identity; the left address must not let a caller escape its own bucket.
    for (let i = 0; i < 30; i++) {
      const { status } = await postDirections({}, `198.51.100.${i}, 203.0.113.7`);
      expect(status).toBe(200);
    }
    const { status: blocked } = await postDirections({}, "192.0.2.99, 203.0.113.7");
    expect(blocked).toBe(429);

    // A different client behind the same Replit ingress retains a fresh bucket.
    const { status: otherClient } = await postDirections({}, "203.0.113.8");
    expect(otherClient).toBe(200);
  });
});
