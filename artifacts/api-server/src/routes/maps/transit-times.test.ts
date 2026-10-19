/**
 * Tests for scheduled transit departure/arrival time passthrough.
 *
 * Covers:
 *   - transitTimeText(): LocalizedText shape, plain-string tolerance,
 *     RFC3339 timestamp fallback with timezone, bad-tz fallback, missing data
 *   - POST /maps/directions (mode=transit): a realistic computeRoutes
 *     transitDetails response yields departureTimeText / arrivalTimeText /
 *     headwaySeconds on the step transit object
 *
 * No live network: fetch is stubbed for routes.googleapis.com.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import express from "express";
import http from "node:http";
import type { AddressInfo } from "node:net";
import mapsRouter, { transitTimeText } from "./google";

describe("transitTimeText", () => {
  it("returns LocalizedText text (documented Routes v2 shape)", () => {
    expect(
      transitTimeText({ time: { text: "3:42 PM" }, timeZone: "America/New_York" }, undefined),
    ).toBe("3:42 PM");
  });

  it("tolerates a plain string time", () => {
    expect(transitTimeText({ time: "3:42 PM" }, undefined)).toBe("3:42 PM");
  });

  it("falls back to formatting the RFC3339 stopDetails timestamp in the given timezone", () => {
    // 19:42 UTC == 3:42 PM America/New_York (EDT)
    const out = transitTimeText(
      { timeZone: "America/New_York" },
      "2026-08-13T19:42:00Z",
    );
    expect(out).toBe("3:42 PM");
  });

  it("falls back to UTC when the timezone id is invalid", () => {
    const out = transitTimeText({ timeZone: "Not/AZone" }, "2026-08-13T19:42:00Z");
    expect(out).toBe("7:42 PM");
  });

  it("returns undefined when nothing usable is present", () => {
    expect(transitTimeText(undefined, undefined)).toBeUndefined();
    expect(transitTimeText({ time: { text: "" } }, "not-a-date")).toBeUndefined();
  });
});

// ── integration: /maps/directions transit step ───────────────────────────────

let server: http.Server;
let base: string;

async function startServer() {
  const app = express();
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

/** Realistic computeRoutes TRANSIT response (shapes per Routes v2 reference). */
function makeTransitRoutesResponse() {
  return {
    routes: [
      {
        distanceMeters: 5200,
        duration: "1560s",
        staticDuration: "1560s",
        description: "M15 bus",
        polyline: { encodedPolyline: "_p~iF~ps|U_ulLnnqC" },
        legs: [
          {
            steps: [
              {
                distanceMeters: 4100,
                staticDuration: "1200s",
                startLocation: { latLng: { latitude: 40.7128, longitude: -74.006 } },
                travelMode: "TRANSIT",
                transitDetails: {
                  stopDetails: {
                    departureStop: { name: "Allen St/Grand St" },
                    arrivalStop: { name: "1 Av/E 57 St" },
                    departureTime: "2026-08-13T19:42:00Z",
                    arrivalTime: "2026-08-13T20:02:00Z",
                  },
                  localizedValues: {
                    departureTime: {
                      time: { text: "3:42 PM" },
                      timeZone: "America/New_York",
                    },
                    arrivalTime: {
                      time: { text: "4:02 PM" },
                      timeZone: "America/New_York",
                    },
                  },
                  headsign: "East Harlem 125 St",
                  headway: "600s",
                  stopCount: 12,
                  transitLine: {
                    name: "First/Second Avs",
                    nameShort: "M15",
                    color: "#4285f4",
                    vehicle: { type: "BUS" },
                  },
                },
              },
            ],
          },
        ],
      },
    ],
  };
}

describe("POST /maps/directions transit times", () => {
  const OLD_KEY = process.env.GOOGLE_API_KEY;

  beforeEach(async () => {
    process.env.GOOGLE_API_KEY = "[REDACTED]";
    await startServer();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    process.env.GOOGLE_API_KEY = OLD_KEY;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("passes departure timestamp, arrival time text, and headway through the step transit object", async () => {
    const realFetch = globalThis.fetch.bind(globalThis);
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation((url: string, init?: RequestInit) => {
        if (typeof url === "string" && url.includes("routes.googleapis.com")) {
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => makeTransitRoutesResponse(),
          } as unknown as Response);
        }
        return realFetch(url, init);
      }),
    );

    const r = await fetch(`${base}/maps/directions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        fromLat: 40.7128,
        fromLon: -74.006,
        toLat: 40.7614,
        toLon: -73.9776,
        mode: "transit",
      }),
    });
    expect(r.status).toBe(200);
    const body = (await r.json()) as {
      steps: Array<{ transit?: Record<string, unknown> }>;
    };
    const transit = body.steps[0]?.transit;
    expect(transit).toBeDefined();
    expect(transit).toMatchObject({
      lineName: "First/Second Avs",
      lineShortName: "M15",
      vehicleType: "BUS",
      departureStop: "Allen St/Grand St",
      arrivalStop: "1 Av/E 57 St",
      departureTimeText: "3:42 PM",
      departureTime: "2026-08-13T19:42:00Z",
      arrivalTimeText: "4:02 PM",
      headwaySeconds: 600,
      stopCount: 12,
    });
  });
});
