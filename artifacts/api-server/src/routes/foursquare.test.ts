/**
 * Cache coverage for the Foursquare place-details proxy.
 *
 * The request's numeric latitude and longitude are parsed before the cache key
 * is assembled. Repeated taps with the same query values must reuse the cached
 * response, while a different coordinate must make a fresh upstream request.
 */
import { afterAll, beforeAll, afterEach, describe, expect, it, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";

process.env.FOURSQUARE_API_KEY = "[REDACTED]";

import foursquareRouter from "./foursquare.js";

let server: http.Server;
let base: string;

beforeAll(async () => {
  const app = express();
  app.use("/api", foursquareRouter);
  await new Promise<void>((resolve) => {
    server = app.listen(0, "127.0.0.1", () => resolve());
  });
  const { port } = server.address() as AddressInfo;
  base = `http://127.0.0.1:${port}/api`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("GET /api/foursquare/place-details cache", () => {
  it("serves a repeated tap from cache and refetches when coordinates change", async () => {
    const upstreamFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          results: [{
            name: "Cache Test Cafe",
            rating: 8.6,
            price: 2,
            categories: [{ name: "Coffee Shop" }],
            verified: true,
          }],
        }),
        { headers: { "content-type": "application/json" } },
      ),
    );
    const realFetch = global.fetch;
    vi.stubGlobal("fetch", async (url: string | URL | Request, init?: RequestInit) => {
      const urlString = url instanceof Request ? url.url : String(url);
      if (urlString.startsWith("https://api.foursquare.com/")) {
        return upstreamFetch();
      }
      return realFetch(url, init);
    });

    const samePlace = new URLSearchParams({
      name: "Cache Test Cafe",
      lat: "40.712800",
      lon: "-74.006000",
    });
    const first = await fetch(`${base}/foursquare/place-details?${samePlace}`);
    const second = await fetch(`${base}/foursquare/place-details?${samePlace}`);

    expect(first.status).toBe(200);
    expect(await first.json()).toEqual(await second.json());
    expect(upstreamFetch).toHaveBeenCalledTimes(1);

    const movedPlace = new URLSearchParams({
      name: "Cache Test Cafe",
      lat: "40.712801",
      lon: "-74.006000",
    });
    const third = await fetch(`${base}/foursquare/place-details?${movedPlace}`);

    expect(third.status).toBe(200);
    expect(upstreamFetch).toHaveBeenCalledTimes(2);
  });
});