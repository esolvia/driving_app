/**
 * Unit tests for the walking-ETA recalculation in POST /maps/directions.
 *
 * The OSRM public server only has a car engine — foot routing silently returns
 * car durations. The server-side fix overrides duration with distance / 1.4 m/s
 * when mode="walking". These tests assert that override is always applied and
 * can never be silently bypassed.
 *
 * Strategy:
 *   - Mount the real Express router (no live network).
 *   - Stub globalThis.fetch to return a fixed OSRM-shaped response with a
 *     known distance and a plausibly short car duration.
 *   - Drive / walk the same route and compare the returned durationSeconds.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import mapsRouter, { venueDetailsCache, placesRate } from "./google";

// ── tiny test-server harness ──────────────────────────────────────────────

let server: http.Server;
let base: string;

async function startServer() {
  const app = express();
  app.use(express.json());
  // pino-http is not installed in test; attach a no-op logger so the route
  // doesn't crash trying to call req.log.error / req.log.warn.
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

// ── OSRM mock factory ─────────────────────────────────────────────────────

/**
 * Build a minimal OSRM /route response with the given distance (meters) and
 * duration (seconds).  The geometry is an empty encoded polyline — fine for
 * tests that only care about the scalar fields.
 */
function makeOsrmResponse(distanceMeters: number, durationSeconds: number) {
  return {
    code: "Ok",
    routes: [
      {
        geometry: "",          // empty polyline → coords: []
        distance: distanceMeters,
        duration: durationSeconds,
        legs: [
          {
            distance: distanceMeters,
            duration: durationSeconds,
            steps: [
              {
                geometry: "",
                distance: distanceMeters,
                duration: durationSeconds,
                name: "Main St",
                maneuver: {
                  type: "depart",
                  modifier: undefined,
                  location: [-74.006, 40.7128],
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

// ── shared request helper ─────────────────────────────────────────────────

async function postDirections(mode: "driving" | "walking") {
  const r = await fetch(`${base}/maps/directions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fromLat: 40.7128,
      fromLon: -74.006,
      toLat: 40.7614,
      toLon: -73.9776,
      mode,
    }),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

// ── tests ─────────────────────────────────────────────────────────────────

describe("POST /maps/directions — walking ETA recalculation", () => {
  // A 2-mile (~3220 m) trip.  OSRM "car" duration is ~8 min (480 s).
  // Expected walking duration: 3220 / 1.4 ≈ 2300 s (~38 min).
  const DISTANCE_M = 3220;
  const CAR_DURATION_S = 480;

  beforeEach(async () => {
    await startServer();
    // These blocks test the OSRM fallback path — no Google key present.
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;

    const realFetch = globalThis.fetch.bind(globalThis);
    const osrmBody = JSON.stringify(makeOsrmResponse(DISTANCE_M, CAR_DURATION_S));

    // Only intercept OSRM calls; pass all other requests (to the local test
    // server) through to the real fetch so the express handler actually runs.
    // Google Routes is stubbed as unavailable so the OSRM fallback path runs
    // deterministically (GOOGLE_API_KEY may be set in the environment).
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (typeof url === "string" && url.includes("routes.googleapis.com")) {
          return Promise.resolve({
            ok: false,
            status: 403,
            json: async () => ({ error: { message: "Routes API not enabled" } }),
          } as unknown as Response);
        }
        if (typeof url === "string" && url.includes("project-osrm.org")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => JSON.parse(osrmBody),
          } as unknown as Response);
        }
        return realFetch(url, init);
      }),
    );
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await stopServer();
  });

  it("driving mode returns OSRM duration unchanged", async () => {
    const { status, body } = await postDirections("driving");
    expect(status).toBe(200);
    expect(body.durationSeconds).toBe(CAR_DURATION_S);
  });

  it("walking mode returns duration recalculated at pedestrian pace (distance / 1.4)", async () => {
    const { status, body } = await postDirections("walking");
    expect(status).toBe(200);
    const expectedWalkSecs = Math.round(DISTANCE_M / 1.4);
    expect(body.durationSeconds).toBe(expectedWalkSecs);
  });

  it("walking duration is significantly longer than driving duration for the same route", async () => {
    const [driving, walking] = await Promise.all([
      postDirections("driving"),
      postDirections("walking"),
    ]);
    expect(driving.status).toBe(200);
    expect(walking.status).toBe(200);
    const driveSecs = driving.body.durationSeconds as number;
    const walkSecs = walking.body.durationSeconds as number;
    // Walking must be at least 3× longer than the car-engine duration
    expect(walkSecs).toBeGreaterThan(driveSecs * 3);
  });

  it("walking duration for a 2-mile trip is in the 28–40 min pedestrian range", async () => {
    const { status, body } = await postDirections("walking");
    expect(status).toBe(200);
    const walkMins = (body.durationSeconds as number) / 60;
    expect(walkMins).toBeGreaterThanOrEqual(28);
    expect(walkMins).toBeLessThanOrEqual(40);
  });

  it("mode param absent defaults to driving (OSRM duration returned as-is)", async () => {
    // omit mode entirely — server should treat it as driving
    const r = await fetch(`${base}/maps/directions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fromLat: 40.7128,
        fromLon: -74.006,
        toLat: 40.7614,
        toLon: -73.9776,
      }),
    });
    const body = (await r.json()) as Record<string, unknown>;
    expect(r.status).toBe(200);
    expect(body.durationSeconds).toBe(CAR_DURATION_S);
  });

  it("walking distanceMeters is unchanged — only duration is overridden", async () => {
    const { body } = await postDirections("walking");
    expect(body.distanceMeters).toBe(DISTANCE_M);
  });

  it("walking mode rescales each step's durationSeconds to pedestrian pace", async () => {
    const { status, body } = await postDirections("walking");
    expect(status).toBe(200);
    const steps = body.steps as Array<{ durationSeconds: number; distanceMeters: number }>;
    expect(steps.length).toBeGreaterThan(0);
    // Every step must carry a durationSeconds field
    for (const step of steps) {
      expect(typeof step.durationSeconds).toBe("number");
    }
    // Sum of per-step durations should approximate the total durationSeconds.
    // Allow ±2 s for rounding across steps.
    const stepSum = steps.reduce((acc, s) => acc + s.durationSeconds, 0);
    const totalSecs = body.durationSeconds as number;
    expect(Math.abs(stepSum - totalSecs)).toBeLessThanOrEqual(2);
  });

  it("driving mode step durationSeconds matches OSRM car duration, not walking pace", async () => {
    const { status, body } = await postDirections("driving");
    expect(status).toBe(200);
    const steps = body.steps as Array<{ durationSeconds: number; distanceMeters: number }>;
    expect(steps.length).toBeGreaterThan(0);
    const stepSum = steps.reduce((acc, s) => acc + s.durationSeconds, 0);
    // Driving step sum should equal the raw OSRM duration, not the walking recalculation
    expect(stepSum).toBe(CAR_DURATION_S);
  });
});

// ── Alternative routes + walking mode ────────────────────────────────────────

/**
 * Build a minimal OSRM /route response with TWO routes (primary + alternative),
 * each with distinct distances and car durations.
 */
function makeOsrmAlternativesResponse(
  routes: Array<{ distanceMeters: number; durationSeconds: number }>,
) {
  return {
    code: "Ok",
    routes: routes.map(({ distanceMeters, durationSeconds }) => ({
      geometry: "",
      distance: distanceMeters,
      duration: durationSeconds,
      legs: [
        {
          distance: distanceMeters,
          duration: durationSeconds,
          steps: [
            {
              geometry: "",
              distance: distanceMeters,
              duration: durationSeconds,
              name: "Main St",
              maneuver: {
                type: "depart",
                modifier: undefined,
                location: [-74.006, 40.7128],
              },
            },
          ],
        },
      ],
    })),
  };
}

describe("POST /maps/directions — alternatives + walking ETA recalculation", () => {
  // Two distinct routes returned by the mock OSRM server.
  const ROUTE_A = { distanceMeters: 3220, durationSeconds: 480 };  // ~2 miles
  const ROUTE_B = { distanceMeters: 4500, durationSeconds: 650 };  // ~2.8 miles (longer alt)

  beforeEach(async () => {
    await startServer();
    // OSRM fallback path — no Google key present.
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;

    const realFetch = globalThis.fetch.bind(globalThis);
    const osrmBody = JSON.stringify(makeOsrmAlternativesResponse([ROUTE_A, ROUTE_B]));

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (typeof url === "string" && url.includes("routes.googleapis.com")) {
          return Promise.resolve({
            ok: false,
            status: 403,
            json: async () => ({ error: { message: "Routes API not enabled" } }),
          } as unknown as Response);
        }
        if (typeof url === "string" && url.includes("project-osrm.org")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => JSON.parse(osrmBody),
          } as unknown as Response);
        }
        return realFetch(url, init);
      }),
    );
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    await stopServer();
  });

  it("returns a routes array when alternatives is true", async () => {
    const r = await fetch(`${base}/maps/directions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fromLat: 40.7128, fromLon: -74.006,
        toLat: 40.7614,   toLon: -73.9776,
        alternatives: true,
        mode: "walking",
      }),
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { routes?: unknown[] };
    expect(Array.isArray(body.routes)).toBe(true);
    expect((body.routes as unknown[]).length).toBe(2);
  });

  it("every alternative route uses pedestrian pace (distance / 1.4), not car duration", async () => {
    const r = await fetch(`${base}/maps/directions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fromLat: 40.7128, fromLon: -74.006,
        toLat: 40.7614,   toLon: -73.9776,
        alternatives: true,
        mode: "walking",
      }),
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      routes: Array<{ distanceMeters: number; durationSeconds: number }>;
    };

    for (const route of body.routes) {
      const expectedSecs = Math.round(route.distanceMeters / 1.4);
      expect(route.durationSeconds).toBe(expectedSecs);
    }
  });

  it("primary walking alternative matches distance / 1.4", async () => {
    const r = await fetch(`${base}/maps/directions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fromLat: 40.7128, fromLon: -74.006,
        toLat: 40.7614,   toLon: -73.9776,
        alternatives: true,
        mode: "walking",
      }),
    });
    const body = (await r.json()) as {
      routes: Array<{ distanceMeters: number; durationSeconds: number }>;
    };
    const primary = body.routes[0]!;
    expect(primary.distanceMeters).toBe(ROUTE_A.distanceMeters);
    expect(primary.durationSeconds).toBe(Math.round(ROUTE_A.distanceMeters / 1.4));
    // Must NOT be the raw car duration
    expect(primary.durationSeconds).not.toBe(ROUTE_A.durationSeconds);
  });

  it("secondary walking alternative matches distance / 1.4", async () => {
    const r = await fetch(`${base}/maps/directions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fromLat: 40.7128, fromLon: -74.006,
        toLat: 40.7614,   toLon: -73.9776,
        alternatives: true,
        mode: "walking",
      }),
    });
    const body = (await r.json()) as {
      routes: Array<{ distanceMeters: number; durationSeconds: number }>;
    };
    const alt = body.routes[1]!;
    expect(alt.distanceMeters).toBe(ROUTE_B.distanceMeters);
    expect(alt.durationSeconds).toBe(Math.round(ROUTE_B.distanceMeters / 1.4));
    // Must NOT be the raw car duration
    expect(alt.durationSeconds).not.toBe(ROUTE_B.durationSeconds);
  });

  it("alternatives + driving mode returns raw OSRM durations unchanged", async () => {
    const r = await fetch(`${base}/maps/directions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fromLat: 40.7128, fromLon: -74.006,
        toLat: 40.7614,   toLon: -73.9776,
        alternatives: true,
        mode: "driving",
      }),
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      routes: Array<{ distanceMeters: number; durationSeconds: number }>;
    };
    expect(body.routes[0]!.durationSeconds).toBe(ROUTE_A.durationSeconds);
    expect(body.routes[1]!.durationSeconds).toBe(ROUTE_B.durationSeconds);
  });
});

// ── Google Routes first (traffic-aware directions) ────────────────────────────

describe("POST /maps/directions — Google Routes first", () => {
  // "_p~iF~ps|U_ulLnnqC" decodes to [38.5,-120.2] → [40.7,-120.95]
  const ENCODED = "_p~iF~ps|U_ulLnnqC";

  function makeGoogleRoutesResponse() {
    return {
      routes: [
        {
          duration: "1500s",        // traffic-aware
          staticDuration: "1200s",  // typical
          distanceMeters: 20000,
          description: "US-50 E",
          polyline: { encodedPolyline: ENCODED },
          legs: [
            {
              steps: [
                {
                  distanceMeters: 20000,
                  staticDuration: "1200s",
                  startLocation: { latLng: { latitude: 38.5, longitude: -120.2 } },
                  navigationInstruction: { maneuver: "TURN_LEFT", instructions: "Turn left onto US-50" },
                },
              ],
            },
          ],
        },
      ],
    };
  }

  function stubRoutesFetch(opts: { google?: { ok: boolean; status?: number; body?: unknown } | "throw"; osrmBody?: unknown }): FetchCall[] {
    const calls: FetchCall[] = [];
    const realFetch = globalThis.fetch.bind(globalThis);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (typeof url === "string" && url.includes("routes.googleapis.com")) {
          calls.push({ url, init });
          if (opts.google === "throw") return Promise.reject(new Error("network down"));
          const g = opts.google ?? { ok: false, status: 403 };
          return Promise.resolve({
            ok: g.ok,
            status: g.status ?? (g.ok ? 200 : 403),
            json: async () => g.body ?? {},
          } as unknown as Response);
        }
        if (typeof url === "string" && url.includes("project-osrm.org")) {
          calls.push({ url, init });
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => opts.osrmBody ?? makeOsrmResponse(3220, 480),
          } as unknown as Response);
        }
        return realFetch(url, init);
      }),
    );
    return calls;
  }

  beforeEach(async () => {
    await startServer();
    process.env.GOOGLE_API_KEY = "[REDACTED]";
  });

  afterEach(async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await stopServer();
  });

  it("returns Google traffic-aware durations and never calls OSRM on success", async () => {
    const calls = stubRoutesFetch({ google: { ok: true, body: makeGoogleRoutesResponse() } });
    const { status, body } = await postDirections("driving");
    expect(status).toBe(200);
    expect(body.durationSeconds).toBe(1200);           // static/typical
    expect(body.durationInTrafficSeconds).toBe(1500);  // live traffic
    expect(body.distanceMeters).toBe(20000);
    expect(body.summary).toBe("US-50 E");
    expect("arrivalSide" in body).toBe(true);
    const steps = body.steps as Array<Record<string, unknown>>;
    expect(steps[0]!.maneuver).toBe("left");
    expect(steps[0]!.instruction).toBe("Turn left onto US-50");
    expect(calls.some((c) => c.url.includes("project-osrm.org"))).toBe(false);
  });

  it("sends the key in headers with TRAFFIC_AWARE for driving", async () => {
    const calls = stubRoutesFetch({ google: { ok: true, body: makeGoogleRoutesResponse() } });
    await postDirections("driving");
    const call = calls.find((c) => c.url.includes("routes.googleapis.com"))!;
    expect(call.url).not.toContain("TEST_ROUTES_KEY");
    const headers = call.init?.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe("TEST_ROUTES_KEY");
    const reqBody = JSON.parse(String(call.init?.body)) as Record<string, unknown>;
    expect(reqBody.routingPreference).toBe("TRAFFIC_AWARE_OPTIMAL");
    expect(reqBody.travelMode).toBe("DRIVE");
  });

  it("uses WALK travel mode without routingPreference for walking", async () => {
    const calls = stubRoutesFetch({ google: { ok: true, body: makeGoogleRoutesResponse() } });
    await postDirections("walking");
    const call = calls.find((c) => c.url.includes("routes.googleapis.com"))!;
    const reqBody = JSON.parse(String(call.init?.body)) as Record<string, unknown>;
    expect(reqBody.travelMode).toBe("WALK");
    expect("routingPreference" in reqBody).toBe(false);
  });

  it("falls back to OSRM when Google Routes returns non-OK", async () => {
    const calls = stubRoutesFetch({ google: { ok: false, status: 403 } });
    const { status, body } = await postDirections("driving");
    expect(status).toBe(200);
    expect(body.durationSeconds).toBe(480); // OSRM car duration
    expect(calls.some((c) => c.url.includes("project-osrm.org"))).toBe(true);
  });

  it("falls back to OSRM when the Google request throws", async () => {
    stubRoutesFetch({ google: "throw" });
    const { status, body } = await postDirections("driving");
    expect(status).toBe(200);
    expect(body.durationSeconds).toBe(480);
  });

  it("falls back to OSRM when Google returns zero routes", async () => {
    const calls = stubRoutesFetch({ google: { ok: true, body: { routes: [] } } });
    const { status } = await postDirections("driving");
    expect(status).toBe(200);
    expect(calls.some((c) => c.url.includes("project-osrm.org"))).toBe(true);
  });

  it("returns { routes: [...] } with alternatives and requests computeAlternativeRoutes", async () => {
    const calls = stubRoutesFetch({ google: { ok: true, body: makeGoogleRoutesResponse() } });
    const r = await fetch(`${base}/maps/directions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ fromLat: 40.7128, fromLon: -74.006, toLat: 40.7614, toLon: -73.9776, alternatives: true, mode: "driving" }),
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as { routes: Array<Record<string, unknown>> };
    expect(Array.isArray(body.routes)).toBe(true);
    expect(body.routes[0]!.durationInTrafficSeconds).toBe(1500);
    const call = calls.find((c) => c.url.includes("routes.googleapis.com"))!;
    const reqBody = JSON.parse(String(call.init?.body)) as Record<string, unknown>;
    expect(reqBody.computeAlternativeRoutes).toBe(true);
  });
});

// ── Google-Places-first place search ──────────────────────────────────────────

/** Build a minimal Google Places (New) searchText response. */
function makeGooglePlacesResponse(
  places: Array<{ name: string; address?: string; lat: number; lon: number; types?: string[] }>,
) {
  return {
    places: places.map((p) => ({
      displayName: { text: p.name },
      formattedAddress: p.address ?? "",
      location: { latitude: p.lat, longitude: p.lon },
      types: p.types ?? [],
    })),
  };
}

/** Build a minimal Photon response. */
function makePhotonResponse(
  features: Array<{ name: string; lat: number; lon: number; city?: string }>,
) {
  return {
    features: features.map((f) => ({
      geometry: { coordinates: [f.lon, f.lat] }, // Photon: [lon, lat]
      properties: { name: f.name, city: f.city, osm_value: "restaurant" },
    })),
  };
}

type FetchCall = { url: string; init?: RequestInit };

/**
 * Stub fetch so places.googleapis.com and photon.komoot.io return the given
 * responses; local test-server requests pass through. Returns a call log.
 */
function stubPlacesFetch(opts: {
  google?: { ok: boolean; status?: number; body?: unknown } | "throw";
  photon?: { ok: boolean; status?: number; body?: unknown };
}): FetchCall[] {
  const calls: FetchCall[] = [];
  const realFetch = globalThis.fetch.bind(globalThis);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (typeof url === "string" && url.includes("places.googleapis.com")) {
        calls.push({ url, init });
        if (opts.google === "throw") return Promise.reject(new Error("network down"));
        const g = opts.google ?? { ok: false, status: 403 };
        return Promise.resolve({
          ok: g.ok,
          status: g.status ?? (g.ok ? 200 : 403),
          json: async () => g.body ?? {},
        } as unknown as Response);
      }
      if (typeof url === "string" && url.includes("photon.komoot.io")) {
        calls.push({ url, init });
        const p = opts.photon ?? { ok: true, body: { features: [] } };
        return Promise.resolve({
          ok: p.ok,
          status: p.status ?? (p.ok ? 200 : 500),
          json: async () => p.body ?? { features: [] },
        } as unknown as Response);
      }
      return realFetch(url, init);
    }),
  );
  return calls;
}

async function postPlaces(body: Record<string, unknown> = {}) {
  const r = await fetch(`${base}/maps/places`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: "coffee", lat: 40.7128, lon: -74.006, ...body }),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

// The per-IP rate-limit map is module-level and never cleared between tests.
// Each describe block advances Date.now beyond the 60s window so hits recorded
// by earlier tests in this file have aged out.
let placesNowOffset = 0;
function freshRateWindow() {
  placesNowOffset += 10 * 60 * 1000; // +10 min per block — far past the 60s window
  const realNow = Date.now();
  const baseNow = realNow + placesNowOffset;
  let tick = 0;
  vi.spyOn(Date, "now").mockImplementation(() => baseNow + tick++);
}

describe("POST /maps/places — Google Places first", () => {
  const FAKE_KEY = "TEST_PLACES_KEY";

  beforeEach(async () => {
    await startServer();
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    process.env.GOOGLE_API_KEY = FAKE_KEY;
    freshRateWindow();
  });

  afterEach(async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await stopServer();
  });

  it("returns normalized Google results and never calls Photon on success", async () => {
    const calls = stubPlacesFetch({
      google: {
        ok: true,
        body: makeGooglePlacesResponse([
          { name: "Joe's Coffee", address: "123 Main St, New York", lat: 40.71, lon: -74.0, types: ["cafe", "food"] },
          { name: "Bean Bar", address: "456 Broadway", lat: 40.72, lon: -73.99, types: [] },
        ]),
      },
    });

    const { status, body } = await postPlaces();
    expect(status).toBe(200);
    const places = body.places as Array<Record<string, unknown>>;
    expect(places).toHaveLength(2);
    expect(places[0]).toEqual({
      displayName: "Joe's Coffee",
      address: "123 Main St, New York",
      lat: 40.71,
      lon: -74.0,
      types: ["cafe", "food"],
    });
    // Empty types array → normalized to ["place"]
    expect(places[1]!.types).toEqual(["place"]);

    expect(calls.some((c) => c.url.includes("places.googleapis.com"))).toBe(true);
    expect(calls.some((c) => c.url.includes("photon.komoot.io"))).toBe(false);
  });

  it("sends the API key in headers, never in the URL", async () => {
    const calls = stubPlacesFetch({
      google: { ok: true, body: makeGooglePlacesResponse([{ name: "X", lat: 1, lon: 2 }]) },
    });
    await postPlaces();
    const googleCall = calls.find((c) => c.url.includes("places.googleapis.com"))!;
    expect(googleCall.url).not.toContain(FAKE_KEY);
    const headers = googleCall.init?.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe(FAKE_KEY);
    expect(headers["X-Goog-FieldMask"]).toContain("places.displayName");
  });

  it("returns an empty list (never Photon) when Google returns non-OK", async () => {
    const calls = stubPlacesFetch({
      google: { ok: false, status: 403 },
      photon: { ok: true, body: makePhotonResponse([{ name: "Photon Cafe", lat: 40.7, lon: -74.0, city: "New York" }]) },
    });

    const { status, body } = await postPlaces();
    expect(status).toBe(200);
    expect(body.places as Array<Record<string, unknown>>).toHaveLength(0);
    expect(calls.some((c) => c.url.includes("photon.komoot.io"))).toBe(false);
  });

  it("returns an empty list when the Google request throws", async () => {
    stubPlacesFetch({ google: "throw" });

    const { status, body } = await postPlaces();
    expect(status).toBe(200);
    expect(body.places as Array<Record<string, unknown>>).toHaveLength(0);
  });

  it("returns an empty list when Google returns zero places", async () => {
    const calls = stubPlacesFetch({ google: { ok: true, body: { places: [] } } });

    const { status, body } = await postPlaces();
    expect(status).toBe(200);
    expect(body.places as Array<Record<string, unknown>>).toHaveLength(0);
    expect(calls.some((c) => c.url.includes("photon.komoot.io"))).toBe(false);
  });

  it("returns an empty list when Google results are malformed (missing displayName/location)", async () => {
    stubPlacesFetch({
      google: { ok: true, body: { places: [{ formattedAddress: "no name or location" }] } },
    });

    const { status, body } = await postPlaces();
    expect(status).toBe(200);
    expect(body.places as Array<Record<string, unknown>>).toHaveLength(0);
  });

  it("drops a Google place that has latitude but no longitude", async () => {
    stubPlacesFetch({
      google: {
        ok: true,
        body: { places: [{ displayName: { text: "Half Coords" }, location: { latitude: 40.7 } }] },
      },
    });

    const { status, body } = await postPlaces();
    expect(status).toBe(200);
    const places = body.places as Array<Record<string, unknown>>;
    // No place with an undefined lon may ever be returned
    for (const p of places) {
      expect(Number.isFinite(p.lat)).toBe(true);
      expect(Number.isFinite(p.lon)).toBe(true);
    }
    expect(places).toHaveLength(0);
  });

  it("drops Google places whose coordinates are null or non-numeric", async () => {
    stubPlacesFetch({
      google: {
        ok: true,
        body: {
          places: [
            { displayName: { text: "Null Coords" }, location: { latitude: null, longitude: null } },
            { displayName: { text: "String Coords" }, location: { latitude: "40.7", longitude: "-74.0" } },
          ],
        },
      },
    });

    const { status, body } = await postPlaces();
    expect(status).toBe(200);
    expect(body.places as Array<Record<string, unknown>>).toHaveLength(0);
  });

  it("drops only the malformed entry when Google returns a mix of valid and invalid places", async () => {
    stubPlacesFetch({
      google: {
        ok: true,
        body: {
          places: [
            { displayName: { text: "Valid Place" }, location: { latitude: 40.71, longitude: -74.0 }, types: ["cafe"] },
            { displayName: { text: "Broken Place" }, location: { latitude: 40.72 } }, // no longitude
          ],
        },
      },
    });

    const { status, body } = await postPlaces();
    expect(status).toBe(200);
    const places = body.places as Array<Record<string, unknown>>;
    expect(places).toHaveLength(1);
    expect(places[0]!.displayName).toBe("Valid Place");
    expect(places[0]!.lon).toBe(-74.0);
  });

  it("returns 502 when neither key env var is set — search is explicitly unavailable", async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    const calls = stubPlacesFetch({});

    const { status, body } = await postPlaces();
    expect(status).toBe(502);
    expect(typeof body.error).toBe("string");
    expect(calls.some((c) => c.url.includes("places.googleapis.com"))).toBe(false);
    expect(calls.some((c) => c.url.includes("photon.komoot.io"))).toBe(false);
  });

  it("uses the legacy GOOGLE_MAPS_API_KEY when GOOGLE_API_KEY is absent", async () => {
    delete process.env.GOOGLE_API_KEY;
    process.env.GOOGLE_MAPS_API_KEY = "LEGACY_KEY";
    const calls = stubPlacesFetch({
      google: { ok: true, body: makeGooglePlacesResponse([{ name: "Legacy", lat: 1, lon: 2 }]) },
    });
    const { status } = await postPlaces();
    expect(status).toBe(200);
    const googleCall = calls.find((c) => c.url.includes("places.googleapis.com"))!;
    expect((googleCall.init?.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("LEGACY_KEY");
  });
});

describe("POST /maps/places — per-IP rate limit", () => {
  beforeEach(async () => {
    await startServer();
    process.env.GOOGLE_API_KEY = "[REDACTED]";
    freshRateWindow();
  });

  afterEach(async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await stopServer();
  });

  it("allows 30 requests in a minute, rejects the 31st with 429", async () => {
    stubPlacesFetch({
      google: { ok: true, body: makeGooglePlacesResponse([{ name: "OK", lat: 1, lon: 2 }]) },
    });

    for (let i = 0; i < 30; i++) {
      const { status } = await postPlaces();
      expect(status).toBe(200);
    }

    const { status, body } = await postPlaces();
    expect(status).toBe(429);
    expect(typeof body.error).toBe("string");
  });

  it("rate-limited requests never reach Google", async () => {
    const calls = stubPlacesFetch({
      google: { ok: true, body: makeGooglePlacesResponse([{ name: "OK", lat: 1, lon: 2 }]) },
    });

    for (let i = 0; i < 30; i++) await postPlaces();
    const googleCallsBefore = calls.filter((c) => c.url.includes("places.googleapis.com")).length;

    const { status } = await postPlaces();
    expect(status).toBe(429);
    const googleCallsAfter = calls.filter((c) => c.url.includes("places.googleapis.com")).length;
    expect(googleCallsAfter).toBe(googleCallsBefore);
  });

  it("allows requests again after the 60s window has passed", async () => {
    stubPlacesFetch({
      google: { ok: true, body: makeGooglePlacesResponse([{ name: "OK", lat: 1, lon: 2 }]) },
    });

    for (let i = 0; i < 30; i++) await postPlaces();
    expect((await postPlaces()).status).toBe(429);

    // Advance the clock past the 60s window
    freshRateWindow();
    expect((await postPlaces()).status).toBe(200);
  });
});

// ── Venue details (Google Places) ─────────────────────────────────────────────

const NULL_DETAILS = {
  rating: null,
  priceLevel: null,
  category: null,
  openNow: null,
  tel: null,
  website: null,
  photoRef: null,
};

/** Build a minimal Google Places (New) searchText response for venue details. */
function makeVenueDetailsResponse(place: {
  rating?: number;
  priceLevel?: string;
  category?: string;
  openNow?: boolean;
  tel?: string;
  website?: string;
  photoRef?: string;
}) {
  return {
    places: [
      {
        rating: place.rating,
        priceLevel: place.priceLevel,
        primaryTypeDisplayName: place.category !== undefined ? { text: place.category } : undefined,
        currentOpeningHours: place.openNow !== undefined ? { openNow: place.openNow } : undefined,
        nationalPhoneNumber: place.tel,
        websiteUri: place.website,
        photos: place.photoRef !== undefined ? [{ name: place.photoRef }] : undefined,
      },
    ],
  };
}

/**
 * Stub fetch so places.googleapis.com returns the given response; local
 * test-server requests pass through. Returns a call log.
 */
function stubVenueFetch(
  google: { ok: boolean; status?: number; body?: unknown } | "throw",
): FetchCall[] {
  const calls: FetchCall[] = [];
  const realFetch = globalThis.fetch.bind(globalThis);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (typeof url === "string" && url.includes("places.googleapis.com")) {
        calls.push({ url, init });
        if (google === "throw") return Promise.reject(new Error("network down"));
        return Promise.resolve({
          ok: google.ok,
          status: google.status ?? (google.ok ? 200 : 403),
          json: async () => google.body ?? {},
        } as unknown as Response);
      }
      return realFetch(url, init);
    }),
  );
  return calls;
}

async function getVenueDetails(
  params: Record<string, string> = { name: "Joe's Coffee", lat: "40.7128", lon: "-74.006" },
) {
  const qs = new URLSearchParams(params).toString();
  const r = await fetch(`${base}/maps/venue-details?${qs}`);
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

describe("GET /maps/venue-details — Google-first mapping", () => {
  const FAKE_KEY = "TEST_VENUE_KEY";

  beforeEach(async () => {
    await startServer();
    delete process.env.GOOGLE_MAPS_API_KEY;
    process.env.GOOGLE_API_KEY = FAKE_KEY;
    // The 1h venue cache (#cost-control) would serve test 1's response to
    // every later test (same name/coords); the shared places limiter also
    // accumulates hits across describes in this file.
    venueDetailsCache._clear();
    placesRate.clear();
  });

  afterEach(async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await stopServer();
  });

  it("converts Google's 1–5 star rating to the 0–10 scale (4.4 → 8.8)", async () => {
    stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 4.4 }) });
    const { status, body } = await getVenueDetails();
    expect(status).toBe(200);
    expect(body.rating).toBe(8.8);
  });

  it("rounds the doubled rating to one decimal place (4.35 → 8.7)", async () => {
    stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 4.35 }) });
    const { body } = await getVenueDetails();
    expect(body.rating).toBe(8.7);
  });

  it("a perfect 5-star rating maps to exactly 10, never above", async () => {
    stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 5 }) });
    const { body } = await getVenueDetails();
    expect(body.rating).toBe(10);
  });

  it("never returns the raw 1–5 rating unconverted (regression: displayed stars halved)", async () => {
    stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 3.0 }) });
    const { body } = await getVenueDetails();
    expect(body.rating).toBe(6);
    expect(body.rating).not.toBe(3);
  });

  it("non-numeric rating maps to null", async () => {
    stubVenueFetch({
      ok: true,
      body: { places: [{ rating: "4.4" }] },
    });
    const { body } = await getVenueDetails();
    expect(body.rating).toBeNull();
  });

  it.each([
    ["PRICE_LEVEL_INEXPENSIVE", 1],
    ["PRICE_LEVEL_MODERATE", 2],
    ["PRICE_LEVEL_EXPENSIVE", 3],
    ["PRICE_LEVEL_VERY_EXPENSIVE", 4],
  ])("maps priceLevel enum %s → %i", async (enumValue, expected) => {
    stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ priceLevel: enumValue }) });
    const { body } = await getVenueDetails();
    expect(body.priceLevel).toBe(expected);
  });

  it("unknown priceLevel enum (e.g. PRICE_LEVEL_FREE) maps to null, not NaN or a number", async () => {
    stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ priceLevel: "PRICE_LEVEL_FREE" }) });
    const { body } = await getVenueDetails();
    expect(body.priceLevel).toBeNull();
  });

  it("absent priceLevel maps to null", async () => {
    stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 4 }) });
    const { body } = await getVenueDetails();
    expect(body.priceLevel).toBeNull();
  });

  it("maps openNow, tel, website, and category through from the Google response", async () => {
    stubVenueFetch({
      ok: true,
      body: makeVenueDetailsResponse({
        rating: 4.2,
        priceLevel: "PRICE_LEVEL_MODERATE",
        category: "Coffee Shop",
        openNow: true,
        tel: "(212) 555-0100",
        website: "https://joescoffee.example.com",
        photoRef: "places/abc123/photos/xyz789",
      }),
    });
    const { status, body } = await getVenueDetails();
    expect(status).toBe(200);
    expect(body).toEqual({
      rating: 8.4,
      priceLevel: 2,
      category: "Coffee Shop",
      openNow: true,
      tel: "(212) 555-0100",
      website: "https://joescoffee.example.com",
      photoRef: "places/abc123/photos/xyz789",
    });
  });

  it("openNow=false passes through as false, not null", async () => {
    stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ openNow: false }) });
    const { body } = await getVenueDetails();
    expect(body.openNow).toBe(false);
  });

  it("missing openNow/tel/website map to null", async () => {
    stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 4 }) });
    const { body } = await getVenueDetails();
    expect(body.openNow).toBeNull();
    expect(body.tel).toBeNull();
    expect(body.website).toBeNull();
    expect(body.category).toBeNull();
  });

  it("sends the API key in headers (never the URL) with a tight 300m location bias", async () => {
    const calls = stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 4 }) });
    await getVenueDetails();
    const googleCall = calls.find((c) => c.url.includes("places.googleapis.com"))!;
    expect(googleCall.url).not.toContain(FAKE_KEY);
    const headers = googleCall.init?.headers as Record<string, string>;
    expect(headers["X-Goog-Api-Key"]).toBe(FAKE_KEY);
    const reqBody = JSON.parse(String(googleCall.init?.body)) as {
      textQuery: string;
      locationBias: { circle: { radius: number } };
    };
    expect(reqBody.textQuery).toBe("Joe's Coffee");
    expect(reqBody.locationBias.circle.radius).toBe(300);
  });

  it("degrades to all-null fields (200) when Google returns non-OK", async () => {
    stubVenueFetch({ ok: false, status: 403 });
    const { status, body } = await getVenueDetails();
    expect(status).toBe(200);
    expect(body).toEqual(NULL_DETAILS);
  });

  it("degrades to all-null fields when Google returns zero places", async () => {
    stubVenueFetch({ ok: true, body: { places: [] } });
    const { status, body } = await getVenueDetails();
    expect(status).toBe(200);
    expect(body).toEqual(NULL_DETAILS);
  });

  it("shares the 30-per-minute Places budget and blocks the 31st uncached lookup before Google", async () => {
    const calls = stubVenueFetch({
      ok: true,
      body: makeVenueDetailsResponse({ rating: 4 }),
    });

    // Unique names ensure every request misses the venue-details cache and
    // consumes the paid Google Places request budget.
    for (let i = 0; i < 30; i++) {
      const { status } = await getVenueDetails({
        name: `Quota Test Venue ${i}`,
        lat: "40.7128",
        lon: "-74.006",
      });
      expect(status).toBe(200);
    }

    const googleCallsBefore = calls.length;
    const { status, body } = await getVenueDetails({
      name: "Quota Test Venue Blocked",
      lat: "40.7128",
      lon: "-74.006",
    });

    expect(status).toBe(429);
    expect(typeof body.error).toBe("string");
    expect(calls).toHaveLength(googleCallsBefore);
  });

  it("degrades to all-null fields when the Google request throws", async () => {
    stubVenueFetch("throw");
    const { status, body } = await getVenueDetails();
    expect(status).toBe(200);
    expect(body).toEqual(NULL_DETAILS);
  });

  it("degrades to all-null fields without calling Google when no key is configured", async () => {
    delete process.env.GOOGLE_API_KEY;
    delete process.env.GOOGLE_MAPS_API_KEY;
    const calls = stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 4 }) });
    const { status, body } = await getVenueDetails();
    expect(status).toBe(200);
    expect(body).toEqual(NULL_DETAILS);
    expect(calls.some((c) => c.url.includes("places.googleapis.com"))).toBe(false);
  });

  it("uses the legacy GOOGLE_MAPS_API_KEY when GOOGLE_API_KEY is absent", async () => {
    delete process.env.GOOGLE_API_KEY;
    process.env.GOOGLE_MAPS_API_KEY = "[REDACTED]";
    const calls = stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 4 }) });
    const { status, body } = await getVenueDetails();
    expect(status).toBe(200);
    expect(body.rating).toBe(8);
    const googleCall = calls.find((c) => c.url.includes("places.googleapis.com"))!;
    expect((googleCall.init?.headers as Record<string, string>)["X-Goog-Api-Key"]).toBe("LEGACY_VENUE_KEY");
  });

  it("returns 400 when name, lat, or lon is missing or invalid", async () => {
    const calls = stubVenueFetch({ ok: true, body: makeVenueDetailsResponse({ rating: 4 }) });
    expect((await getVenueDetails({ lat: "40.7", lon: "-74.0" } as Record<string, string>)).status).toBe(400);
    expect((await getVenueDetails({ name: "X", lon: "-74.0" })).status).toBe(400);
    expect((await getVenueDetails({ name: "X", lat: "abc", lon: "-74.0" })).status).toBe(400);
    expect(calls.some((c) => c.url.includes("places.googleapis.com"))).toBe(false);
  });
});

// ── Speed-limit cache ─────────────────────────────────────────────────────────

/**
 * Build a minimal Google Roads API speedLimits response.
 * placeId lets us verify the two-level cache lookup.
 */
function makeRoadsResponse(speedLimit: number, placeId: string, units = "MPH") {
  return {
    speedLimits: [{ placeId, speedLimit, units }],
  };
}

async function getSpeedLimit(lat: number, lon: number): Promise<Response> {
  return fetch(`${base}/maps/speed-limit?lat=${lat}&lon=${lon}`);
}

describe("GET /maps/speed-limit — in-memory cache", () => {
  // Use a reserved key sentinel — real value must never appear in tests
  const FAKE_API_KEY = "[REDACTED]";

  // Each describe block uses unique coordinates so module-level Maps don't
  // bleed across parallel describe blocks (the Maps are never cleared between tests).

  beforeEach(async () => {
    await startServer();
    process.env.GOOGLE_MAPS_API_KEY = FAKE_API_KEY;
  });

  afterEach(async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await stopServer();
  });

  // ── Test 1: same coordinates → upstream called only once ──────────────────

  it("calls upstream fetch only once for repeated identical coordinates", async () => {
    // Unique coords so this test's cache entry doesn't collide with others
    const LAT = 37.7749;
    const LON = -122.4194;

    const realFetch = globalThis.fetch.bind(globalThis);
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (typeof url === "string" && url.includes("roads.googleapis.com")) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => makeRoadsResponse(65, "place-sf-market-st"),
        } as unknown as Response);
      }
      // Pass test-server requests through unchanged
      return realFetch(url, init);
    });
    vi.stubGlobal("fetch", fetchMock);

    const r1 = await getSpeedLimit(LAT, LON);
    const r2 = await getSpeedLimit(LAT, LON);

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);

    const b1 = (await r1.json()) as { speedLimitMph: number };
    const b2 = (await r2.json()) as { speedLimitMph: number };
    expect(b1.speedLimitMph).toBe(65);
    expect(b2.speedLimitMph).toBe(65);

    // Roads API should have been called exactly once; the second response came from cache
    const roadsCalls = fetchMock.mock.calls.filter(
      ([url]) => typeof url === "string" && url.includes("roads.googleapis.com"),
    );
    expect(roadsCalls).toHaveLength(1);
  });

  // ── Test 2: cache expires after TTL ──────────────────────────────────────

  it("re-fetches upstream after the 5-minute TTL has elapsed", async () => {
    const LAT = 34.0522;
    const LON = -118.2437; // LA — unique coords for this test

    const realFetch = globalThis.fetch.bind(globalThis);
    let callCount = 0;
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (typeof url === "string" && url.includes("roads.googleapis.com")) {
        callCount++;
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => makeRoadsResponse(50, `place-la-${callCount}`),
        } as unknown as Response);
      }
      return realFetch(url, init);
    });
    vi.stubGlobal("fetch", fetchMock);

    // First request — populates cache
    const r1 = await getSpeedLimit(LAT, LON);
    expect(r1.status).toBe(200);
    expect(callCount).toBe(1);

    // Advance Date.now past the 5-minute TTL (300 001 ms)
    const originalNow = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(originalNow + 300_001);

    // Second request — cache entry is expired, must re-fetch
    const r2 = await getSpeedLimit(LAT, LON);
    expect(r2.status).toBe(200);
    expect(callCount).toBe(2);
  });

  // ── Test 3: distinct coordinate pairs get independent cache entries ────────

  it("caches each distinct coordinate pair independently", async () => {
    const COORD_A = { lat: 47.6062, lon: -122.3321 }; // Seattle
    const COORD_B = { lat: 25.7617, lon: -80.1918 };  // Miami

    const realFetch = globalThis.fetch.bind(globalThis);
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (typeof url === "string" && url.includes("roads.googleapis.com")) {
        // Return different speed limits depending on which coords are requested
        const speedLimit = url.includes("47.6062") ? 30 : 55;
        const placeId = url.includes("47.6062") ? "place-seattle" : "place-miami";
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => makeRoadsResponse(speedLimit, placeId),
        } as unknown as Response);
      }
      return realFetch(url, init);
    });
    vi.stubGlobal("fetch", fetchMock);

    // Fetch both locations
    const rA1 = await getSpeedLimit(COORD_A.lat, COORD_A.lon);
    const rB1 = await getSpeedLimit(COORD_B.lat, COORD_B.lon);

    expect(rA1.status).toBe(200);
    expect(rB1.status).toBe(200);

    const bA1 = (await rA1.json()) as { speedLimitMph: number };
    const bB1 = (await rB1.json()) as { speedLimitMph: number };

    // Each location returns its own speed limit
    expect(bA1.speedLimitMph).toBe(30);
    expect(bB1.speedLimitMph).toBe(55);

    // Fetch again — both should be served from cache (no new upstream calls)
    const roadCallsBefore = fetchMock.mock.calls.filter(
      ([url]) => typeof url === "string" && url.includes("roads.googleapis.com"),
    ).length;

    const rA2 = await getSpeedLimit(COORD_A.lat, COORD_A.lon);
    const rB2 = await getSpeedLimit(COORD_B.lat, COORD_B.lon);

    const roadsCallsAfter = fetchMock.mock.calls.filter(
      ([url]) => typeof url === "string" && url.includes("roads.googleapis.com"),
    ).length;

    // No additional upstream calls — both served from their independent cache entries
    expect(roadsCallsAfter).toBe(roadCallsBefore);

    // Values are still correct
    expect(((await rA2.json()) as { speedLimitMph: number }).speedLimitMph).toBe(30);
    expect(((await rB2.json()) as { speedLimitMph: number }).speedLimitMph).toBe(55);
  });
});

// ── Speed-limit graceful degradation (Roads API down) ───────────────────────
//
// The driving UI polls this endpoint continuously — a flaky Roads API must
// NEVER surface as a 500. Every failure path (non-ok upstream, missing key,
// network throw) must return 200 { speedLimitMph: null }.

describe("GET /maps/speed-limit — graceful degradation when Roads API is down", () => {
  // Unique coords per test — the module-level caches are never cleared.
  beforeEach(async () => {
    await startServer();
    process.env.GOOGLE_MAPS_API_KEY = "[REDACTED]";
    delete process.env.GOOGLE_API_KEY;
  });

  afterEach(async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.GOOGLE_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await stopServer();
  });

  it("returns 200 with speedLimitMph: null when the Roads API responds non-ok", async () => {
    const realFetch = globalThis.fetch.bind(globalThis);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (typeof url === "string" && url.includes("roads.googleapis.com")) {
          return Promise.resolve({
            ok: false,
            status: 403,
            json: async () => ({ error: { message: "Roads API not enabled" } }),
          } as unknown as Response);
        }
        return realFetch(url, init);
      }),
    );

    const r = await getSpeedLimit(51.5074, -0.1278); // London
    expect(r.status).toBe(200);
    expect(((await r.json()) as { speedLimitMph: number | null }).speedLimitMph).toBeNull();
  });

  it("returns 200 with speedLimitMph: null when no Google key is configured", async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    delete process.env.GOOGLE_API_KEY;

    const realFetch = globalThis.fetch.bind(globalThis);
    const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => realFetch(url, init));
    vi.stubGlobal("fetch", fetchMock);

    const r = await getSpeedLimit(48.8566, 2.3522); // Paris
    expect(r.status).toBe(200);
    expect(((await r.json()) as { speedLimitMph: number | null }).speedLimitMph).toBeNull();

    // Early exit — Roads API must never have been called without a key
    const roadsCalls = fetchMock.mock.calls.filter(
      ([url]) => typeof url === "string" && url.includes("roads.googleapis.com"),
    );
    expect(roadsCalls).toHaveLength(0);
  });

  it("returns 200 with speedLimitMph: null when fetch throws a network error", async () => {
    const realFetch = globalThis.fetch.bind(globalThis);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (typeof url === "string" && url.includes("roads.googleapis.com")) {
          // googleFetch retries once with backoff, then rethrows — the route's
          // catch block must still degrade to null.
          return Promise.reject(new Error("ECONNRESET: network down"));
        }
        return realFetch(url, init);
      }),
    );

    const r = await getSpeedLimit(35.6762, 139.6503); // Tokyo
    expect(r.status).toBe(200);
    expect(((await r.json()) as { speedLimitMph: number | null }).speedLimitMph).toBeNull();
  }, 15_000);
});

// ── Speed-limit KPH → MPH conversion ─────────────────────────────────────────
//
// The Roads API can return metric results ({ speedLimit: 100, units: "KPH" }).
// The route converts with Math.round(speedLimit / 1.60934). If the divisor or
// the units branch is ever wrong, the HUD shows a wildly wrong limit (100 MPH
// on a 100 KPH road) with no visible error — these tests lock the conversion.

describe("GET /maps/speed-limit — KPH → MPH conversion", () => {
  const FAKE_API_KEY = "[REDACTED]";

  beforeEach(async () => {
    await startServer();
    process.env.GOOGLE_MAPS_API_KEY = FAKE_API_KEY;
  });

  afterEach(async () => {
    delete process.env.GOOGLE_MAPS_API_KEY;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await stopServer();
  });

  function stubRoads(speedLimit: number, placeId: string, units: string) {
    const realFetch = globalThis.fetch.bind(globalThis);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (typeof url === "string" && url.includes("roads.googleapis.com")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => makeRoadsResponse(speedLimit, placeId, units),
          } as unknown as Response);
        }
        return realFetch(url, init);
      }),
    );
  }

  it("converts a 100 KPH limit to 62 MPH (Math.round(100 / 1.60934))", async () => {
    // Unique coords (Toronto) — module-level caches persist across tests.
    stubRoads(100, "place-toronto-kph", "KPH");
    const r = await getSpeedLimit(43.6532, -79.3832);
    expect(r.status).toBe(200);
    const body = (await r.json()) as { speedLimitMph: number };
    expect(body.speedLimitMph).toBe(62);
    expect(body.speedLimitMph).toBe(Math.round(100 / 1.60934));
  });

  it("converts a 50 KPH urban limit to 31 MPH", async () => {
    stubRoads(50, "place-montreal-kph", "KPH"); // unique coords (Montreal)
    const r = await getSpeedLimit(45.5019, -73.5674);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { speedLimitMph: number }).speedLimitMph).toBe(31);
  });

  it("passes MPH values through unchanged — no double-conversion", async () => {
    stubRoads(65, "place-denver-mph", "MPH"); // unique coords (Denver)
    const r = await getSpeedLimit(39.7392, -104.9903);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { speedLimitMph: number }).speedLimitMph).toBe(65);
  });

  it("treats an unknown units string as metric (only exact 'MPH' passes through)", async () => {
    // Guards the branch direction: units !== "MPH" must convert, so a Google
    // enum drift (e.g. "KM_H") can never surface a raw metric number as MPH.
    stubRoads(100, "place-berlin-kmh", "KM_H"); // unique coords (Berlin)
    const r = await getSpeedLimit(52.52, 13.405);
    expect(r.status).toBe(200);
    expect(((await r.json()) as { speedLimitMph: number }).speedLimitMph).toBe(62);
  });
});

// ── GOOGLE_MANEUVER_MAP ↔ mobile HUD arrowDir() contract ─────────────────────
//
// The mobile HUD (artifacts/road-rage-mobile/components/NavigationHUD.tsx)
// picks a turn-arrow shape via arrowDir() substring matching, and shows a
// lane-guidance strip via laneGuidance(). A rename on either side (e.g.
// "slight left" vs "slight-left") silently degrades arrows to generic
// left/right — these tests lock the server's emitted strings to the exact
// logic the HUD uses. If arrowDir()/laneGuidance() ever change in
// NavigationHUD.tsx, update the mirrors below to match.

import { GOOGLE_MANEUVER_MAP } from "./google";

type ArrowDir =
  | "left" | "slight-left" | "sharp-left"
  | "right" | "slight-right" | "sharp-right"
  | "straight" | "uturn" | "arrive";

/** Exact mirror of arrowDir() in NavigationHUD.tsx. */
function arrowDirMirror(maneuver: string): ArrowDir {
  const m = maneuver.toLowerCase();
  if (m.includes("uturn"))        return "uturn";
  if (m.includes("sharp-left"))   return "sharp-left";
  if (m.includes("sharp-right"))  return "sharp-right";
  if (m.includes("slight-left"))  return "slight-left";
  if (m.includes("slight-right")) return "slight-right";
  if (m.includes("left"))         return "left";
  if (m.includes("right"))        return "right";
  if (m.includes("arrive"))       return "arrive";
  return "straight";
}

/** Exact mirror of laneGuidance() in NavigationHUD.tsx. */
function laneGuidanceMirror(maneuver: string): string | null {
  if (maneuver.includes("left")) return "← STAY LEFT";
  if (maneuver.includes("right")) return "STAY RIGHT →";
  if (maneuver === "uturn") return "↩ U-TURN AHEAD";
  if (maneuver === "merge") return "⟵ MERGE";
  if (maneuver === "ramp") return "➡ TAKE RAMP";
  if (maneuver === "roundabout") return "⟳ ROUNDABOUT";
  return null;
}

describe("GOOGLE_MANEUVER_MAP → mobile HUD arrow shapes", () => {
  // For every Google Routes maneuver enum the server maps, the exact arrow
  // shape the HUD must render. A drift like "slight left" (space) would fall
  // through to the generic "left" branch and fail here.
  const EXPECTED_ARROW: Record<string, ArrowDir> = {
    TURN_LEFT: "left",
    TURN_RIGHT: "right",
    TURN_SLIGHT_LEFT: "slight-left",
    TURN_SLIGHT_RIGHT: "slight-right",
    TURN_SHARP_LEFT: "sharp-left",
    TURN_SHARP_RIGHT: "sharp-right",
    UTURN_LEFT: "uturn",
    UTURN_RIGHT: "uturn",
    MERGE: "straight",          // no dedicated arrow — lane strip handles it
    RAMP_LEFT: "left",
    RAMP_RIGHT: "right",
    FORK_LEFT: "left",
    FORK_RIGHT: "right",
    ROUNDABOUT_LEFT: "straight", // lane strip shows ⟳ ROUNDABOUT
    ROUNDABOUT_RIGHT: "straight",
    STRAIGHT: "straight",
    NAME_CHANGE: "straight",
    FERRY: "straight",
    FERRY_TRAIN: "straight",
    DEPART: "straight",
    DESTINATION: "arrive",
    DESTINATION_LEFT: "arrive",
    DESTINATION_RIGHT: "arrive",
  };

  it("covers exactly the enums the server maps (no untested drift)", () => {
    expect(Object.keys(EXPECTED_ARROW).sort()).toEqual(
      Object.keys(GOOGLE_MANEUVER_MAP).sort(),
    );
  });

  for (const [gEnum, expected] of Object.entries(EXPECTED_ARROW)) {
    it(`${gEnum} renders as "${expected}"`, () => {
      const emitted = GOOGLE_MANEUVER_MAP[gEnum]!;
      expect(emitted).toBeDefined();
      expect(arrowDirMirror(emitted)).toBe(expected);
    });
  }

  it("slight-left is never degraded to a hard left (the original drift bug)", () => {
    expect(arrowDirMirror(GOOGLE_MANEUVER_MAP.TURN_SLIGHT_LEFT!)).toBe("slight-left");
    expect(arrowDirMirror(GOOGLE_MANEUVER_MAP.TURN_SLIGHT_RIGHT!)).toBe("slight-right");
    expect(arrowDirMirror(GOOGLE_MANEUVER_MAP.TURN_SHARP_LEFT!)).toBe("sharp-left");
    expect(arrowDirMirror(GOOGLE_MANEUVER_MAP.TURN_SHARP_RIGHT!)).toBe("sharp-right");
  });

  it("all emitted strings are lowercase (arrowDir lowercases but laneGuidance does not)", () => {
    for (const v of Object.values(GOOGLE_MANEUVER_MAP)) {
      expect(v).toBe(v.toLowerCase());
    }
  });

  describe("laneGuidance keywords", () => {
    it("MERGE triggers the merge lane strip", () => {
      expect(laneGuidanceMirror(GOOGLE_MANEUVER_MAP.MERGE!)).toBe("⟵ MERGE");
    });

    it("roundabouts trigger the roundabout lane strip", () => {
      expect(laneGuidanceMirror(GOOGLE_MANEUVER_MAP.ROUNDABOUT_LEFT!)).toBe("⟳ ROUNDABOUT");
      expect(laneGuidanceMirror(GOOGLE_MANEUVER_MAP.ROUNDABOUT_RIGHT!)).toBe("⟳ ROUNDABOUT");
    });

    it("ramps and forks trigger the stay-left/right lane strip", () => {
      expect(laneGuidanceMirror(GOOGLE_MANEUVER_MAP.RAMP_LEFT!)).toBe("← STAY LEFT");
      expect(laneGuidanceMirror(GOOGLE_MANEUVER_MAP.RAMP_RIGHT!)).toBe("STAY RIGHT →");
      expect(laneGuidanceMirror(GOOGLE_MANEUVER_MAP.FORK_LEFT!)).toBe("← STAY LEFT");
      expect(laneGuidanceMirror(GOOGLE_MANEUVER_MAP.FORK_RIGHT!)).toBe("STAY RIGHT →");
    });
  });
});
