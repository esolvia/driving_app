/**
 * Confirms the camera lookup limiter sees the real client address behind
 * Replit's proxy rather than placing every driver in one shared bucket.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";

vi.hoisted(() => {
  process.env.NODE_ENV = "production";
});

import app from "../../app";
import { cameraRate } from "./cameras";

let server: http.Server;
let base: string;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  expect(app.get("trust proxy")).toBe(1);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;

  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ elements: [] }), {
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
  cameraRate.clear();
});

async function lookupCameras(ip: string) {
  const query = new URLSearchParams({
    minLat: "40",
    minLon: "-74",
    maxLat: "40.1",
    maxLon: "-73.9",
  });
  return realFetch(`${base}/maps/cameras?${query}`, {
    headers: { "x-forwarded-for": ip },
  });
}

describe("GET /maps/cameras per-IP rate limiter", () => {
  it("gives each forwarded client IP an independent 60-request budget", async () => {
    for (let i = 0; i < 60; i++) {
      expect((await lookupCameras("1.2.3.4")).status).toBe(200);
    }
    expect((await lookupCameras("1.2.3.4")).status).toBe(429);

    expect((await lookupCameras("9.8.7.6")).status).toBe(200);
    expect(cameraRate.has("1.2.3.4")).toBe(true);
    expect(cameraRate.has("9.8.7.6")).toBe(true);
  });
});