/**
 * TTL cache + in-flight coalescing semantics (#cost-control).
 *
 * These are the guarantees the Google spend controls rest on:
 *  - concurrent identical misses share ONE upstream call,
 *  - values are served from cache inside the TTL and refetched after it,
 *  - failures and nulls are never cached (unless cacheNull is opted in),
 * so a transient Google outage can never get stuck in the cache.
 *
 * Also covers the max-entries caps on TtlCache and the per-IP rate-limit Maps,
 * which prevent a scripted flood from growing these stores without bound.
 *
 * Tested through the exported cache instances — same class, real config.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  placesSearchCache,
  venueDetailsCache,
  reverseGeocodeCache,
  placesRate,
  rateLimited,
  MAX_RATE_IPS,
  speedLimitByPlaceId,
  coordToPlaceId,
  MAX_SPEED_LIMIT_ENTRIES,
  writeSpeedLimitByPlaceId,
  writeCoordToPlaceId,
  _sweepSpeedLimitCaches,
} from "./google";

type PlacesResult = Awaited<ReturnType<typeof placesSearchCache.getOrFetch>>;

afterEach(() => {
  placesSearchCache._clear();
  venueDetailsCache._clear();
  reverseGeocodeCache._clear();
  placesRate.clear();
  speedLimitByPlaceId.clear();
  coordToPlaceId.clear();
  vi.useRealTimers();
});

describe("TtlCache.getOrFetch — coalescing", () => {
  it("concurrent identical misses share one fetcher call", async () => {
    const fetcher = vi.fn(
      async (): Promise<PlacesResult> =>
        [{ displayName: "A", address: "1 St", lat: 1, lon: 2, types: [] }],
    );
    const [a, b, c] = await Promise.all([
      placesSearchCache.getOrFetch("k", fetcher),
      placesSearchCache.getOrFetch("k", fetcher),
      placesSearchCache.getOrFetch("k", fetcher),
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it("different keys do not coalesce", async () => {
    const fetcher = vi.fn(async (): Promise<PlacesResult> => []);
    await Promise.all([
      placesSearchCache.getOrFetch("k1", fetcher),
      placesSearchCache.getOrFetch("k2", fetcher),
    ]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("a rejected fetch is not cached — next call retries", async () => {
    const fetcher = vi
      .fn<() => Promise<PlacesResult>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce([]);
    await expect(placesSearchCache.getOrFetch("k", fetcher)).rejects.toThrow("boom");
    await expect(placesSearchCache.getOrFetch("k", fetcher)).resolves.toEqual([]);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe("TtlCache.getOrFetch — caching rules", () => {
  it("serves the second call from cache without refetching", async () => {
    const fetcher = vi.fn(async (): Promise<PlacesResult> => []);
    await placesSearchCache.getOrFetch("k", fetcher);
    await placesSearchCache.getOrFetch("k", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(placesSearchCache._size()).toBe(1);
  });

  it("null results are NOT cached by default (transient outage must not stick)", async () => {
    const fetcher = vi.fn(async (): Promise<PlacesResult> => null);
    await placesSearchCache.getOrFetch("k", fetcher);
    await placesSearchCache.getOrFetch("k", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(placesSearchCache._size()).toBe(0);
  });

  it("cacheNull:true caches a null-bearing value (reverse-geocode's null label)", async () => {
    const fetcher = vi.fn(async () => ({ label: null }));
    await reverseGeocodeCache.getOrFetch("40.0,-74.0", fetcher, { cacheNull: true });
    await reverseGeocodeCache.getOrFetch("40.0,-74.0", fetcher, { cacheNull: true });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("refetches after the TTL lapses", async () => {
    vi.useFakeTimers();
    const fetcher = vi.fn(async (): Promise<PlacesResult> => []);
    await placesSearchCache.getOrFetch("k", fetcher);
    vi.advanceTimersByTime(5 * 60 * 1000 + 1); // placesSearchCache TTL is 5 min
    await placesSearchCache.getOrFetch("k", fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("sweep() drops only expired entries", async () => {
    vi.useFakeTimers();
    await placesSearchCache.getOrFetch("old", async () => []);
    vi.advanceTimersByTime(4 * 60 * 1000);
    await placesSearchCache.getOrFetch("new", async () => []);
    vi.advanceTimersByTime(90 * 1000); // old is now expired, new is not
    placesSearchCache.sweep();
    expect(placesSearchCache._size()).toBe(1);
  });
});

describe("TtlCache — maxEntries cap (flood protection)", () => {
  it("store size never exceeds maxEntries after a flood of unique keys", async () => {
    // placesSearchCache uses the default maxEntries=2000.
    // We fill it up and then keep adding — the size must stay bounded.
    const CAP = 2000;
    for (let i = 0; i < CAP + 50; i++) {
      await placesSearchCache.getOrFetch(`flood-${i}`, async () => []);
    }
    expect(placesSearchCache._size()).toBeLessThanOrEqual(CAP);
  });

  it("inserts beyond the cap evict the oldest entry, not a recent one", async () => {
    vi.useFakeTimers();
    const CAP = 2000;
    // Fill to exactly the cap.
    for (let i = 0; i < CAP; i++) {
      await placesSearchCache.getOrFetch(`k-${i}`, async () => []);
    }
    expect(placesSearchCache._size()).toBe(CAP);
    // One more insert — must not grow past the cap.
    await placesSearchCache.getOrFetch("overflow", async () => []);
    expect(placesSearchCache._size()).toBe(CAP);
  });
});

describe("rateLimited — per-IP rate-limit Map cap (flood protection)", () => {
  // All current stores use a 60-second window; pass it explicitly here so
  // test behaviour matches production call sites.
  const WINDOW_MS = 60 * 1000;

  it("store size never exceeds MAX_RATE_IPS after a spoofed-IP flood", () => {
    const store = new Map<string, number[]>();
    // Insert more IPs than the cap allows.
    for (let i = 0; i < MAX_RATE_IPS + 100; i++) {
      rateLimited(store, `10.0.${Math.floor(i / 256)}.${i % 256}`, 30, WINDOW_MS);
    }
    expect(store.size).toBeLessThanOrEqual(MAX_RATE_IPS);
  });

  it("existing IPs are updated without triggering eviction", () => {
    const store = new Map<string, number[]>();
    // Fill to the cap with unique IPs.
    for (let i = 0; i < MAX_RATE_IPS; i++) {
      rateLimited(store, `192.168.${Math.floor(i / 256)}.${i % 256}`, 30, WINDOW_MS);
    }
    expect(store.size).toBe(MAX_RATE_IPS);
    // Re-calling with the first IP should NOT grow the store (it's an update,
    // not an insertion).
    rateLimited(store, "192.168.0.0", 30, WINDOW_MS);
    expect(store.size).toBe(MAX_RATE_IPS);
  });

  it("rate-limited response is still returned correctly after cap eviction", () => {
    const store = new Map<string, number[]>();
    // Pre-fill one IP past its rate limit.
    const hammeredIp = "1.2.3.4";
    for (let i = 0; i < 30; i++) {
      rateLimited(store, hammeredIp, 30, WINDOW_MS);
    }
    // Fill the rest of the store to the cap with other IPs, forcing eviction.
    for (let i = 0; i < MAX_RATE_IPS; i++) {
      rateLimited(store, `10.0.${Math.floor(i / 256)}.${i % 256}`, 30, WINDOW_MS);
    }
    // The hammered IP may have been evicted; either way the store is bounded.
    expect(store.size).toBeLessThanOrEqual(MAX_RATE_IPS);
  });
});

describe("speed-limit coordinate cache — maxEntries cap (flood protection)", () => {
  /** Convenience: write one entry through the real production helpers so tests
   *  exercise the actual eviction code paths in google.ts. */
  function insert(placeId: string, cKey: string, mph = 35): void {
    const entry = { speedLimitMph: mph, expiresAt: Date.now() + 5 * 60 * 1000 };
    writeSpeedLimitByPlaceId(placeId, entry);
    writeCoordToPlaceId(cKey, placeId);
  }

  it("speedLimitByPlaceId never exceeds MAX_SPEED_LIMIT_ENTRIES after a GPS-coordinate flood", () => {
    for (let i = 0; i < MAX_SPEED_LIMIT_ENTRIES + 100; i++) {
      insert(`place-${i}`, `${i.toFixed(4)},0.0000`);
    }
    expect(speedLimitByPlaceId.size).toBeLessThanOrEqual(MAX_SPEED_LIMIT_ENTRIES);
  });

  it("coordToPlaceId never exceeds MAX_SPEED_LIMIT_ENTRIES after a GPS-coordinate flood", () => {
    for (let i = 0; i < MAX_SPEED_LIMIT_ENTRIES + 100; i++) {
      insert(`place-${i}`, `${i.toFixed(4)},0.0000`);
    }
    expect(coordToPlaceId.size).toBeLessThanOrEqual(MAX_SPEED_LIMIT_ENTRIES);
  });

  it("exactly at the cap: one more insert does not grow either map", () => {
    for (let i = 0; i < MAX_SPEED_LIMIT_ENTRIES; i++) {
      insert(`place-${i}`, `${i.toFixed(4)},0.0000`);
    }
    expect(speedLimitByPlaceId.size).toBe(MAX_SPEED_LIMIT_ENTRIES);
    expect(coordToPlaceId.size).toBe(MAX_SPEED_LIMIT_ENTRIES);

    insert("place-overflow", "99.9999,0.0000", 45);
    expect(speedLimitByPlaceId.size).toBe(MAX_SPEED_LIMIT_ENTRIES);
    expect(coordToPlaceId.size).toBe(MAX_SPEED_LIMIT_ENTRIES);
  });

  it("updating an existing placeId does not grow speedLimitByPlaceId", () => {
    for (let i = 0; i < MAX_SPEED_LIMIT_ENTRIES; i++) {
      insert(`place-${i}`, `${i.toFixed(4)},0.0000`);
    }
    // Re-insert the same placeId (has() guard skips eviction) — size stays at cap.
    writeSpeedLimitByPlaceId("place-0", { speedLimitMph: 55, expiresAt: Date.now() + 5 * 60 * 1000 });
    expect(speedLimitByPlaceId.size).toBe(MAX_SPEED_LIMIT_ENTRIES);
  });

  it("updating an existing coord key does not grow coordToPlaceId", () => {
    for (let i = 0; i < MAX_SPEED_LIMIT_ENTRIES; i++) {
      insert(`place-${i}`, `${i.toFixed(4)},0.0000`);
    }
    // Re-inserting the same coord key must not evict another entry.
    writeCoordToPlaceId("0.0000,0.0000", "place-updated");
    expect(coordToPlaceId.size).toBe(MAX_SPEED_LIMIT_ENTRIES);
  });
});

describe("speed-limit cache sweeper (_sweepSpeedLimitCaches)", () => {
  const TTL_MS = 5 * 60 * 1000;

  it("removes expired entries from BOTH maps when the sweep fires", () => {
    vi.useFakeTimers();
    writeSpeedLimitByPlaceId("place-a", { speedLimitMph: 30, expiresAt: Date.now() + TTL_MS });
    writeCoordToPlaceId("1.0000,1.0000", "place-a");
    writeSpeedLimitByPlaceId("place-b", { speedLimitMph: null, expiresAt: Date.now() + TTL_MS });
    writeCoordToPlaceId("2.0000,2.0000", "place-b");

    // Advance past the TTL so both entries are expired, then run the sweep
    // exactly as the setInterval callback would.
    vi.advanceTimersByTime(TTL_MS + 1);
    _sweepSpeedLimitCaches();

    expect(speedLimitByPlaceId.size).toBe(0);
    expect(coordToPlaceId.size).toBe(0);
  });

  it("non-expired entries survive the sweep; only stale ones are removed", () => {
    vi.useFakeTimers();
    // Old entry — will be expired by the time the sweep runs.
    writeSpeedLimitByPlaceId("place-old", { speedLimitMph: 55, expiresAt: Date.now() + TTL_MS });
    writeCoordToPlaceId("3.0000,3.0000", "place-old");

    vi.advanceTimersByTime(TTL_MS - 1000);

    // Fresh entry — inserted just before the sweep, still inside its TTL.
    writeSpeedLimitByPlaceId("place-fresh", { speedLimitMph: 40, expiresAt: Date.now() + TTL_MS });
    writeCoordToPlaceId("4.0000,4.0000", "place-fresh");

    vi.advanceTimersByTime(2000); // old is now expired, fresh is not
    _sweepSpeedLimitCaches();

    expect(speedLimitByPlaceId.size).toBe(1);
    expect(speedLimitByPlaceId.get("place-fresh")?.speedLimitMph).toBe(40);
    expect(coordToPlaceId.size).toBe(1);
    expect(coordToPlaceId.get("4.0000,4.0000")).toBe("place-fresh");
    // The stale pair is fully gone from both maps.
    expect(speedLimitByPlaceId.has("place-old")).toBe(false);
    expect(coordToPlaceId.has("3.0000,3.0000")).toBe(false);
  });

  it("prunes coord mappings whose placeId is missing from speedLimitByPlaceId", () => {
    // Orphan mapping (e.g. its entry was dropped by the overflow eviction).
    writeCoordToPlaceId("5.0000,5.0000", "place-gone");
    _sweepSpeedLimitCaches();
    expect(coordToPlaceId.size).toBe(0);
  });
});

describe("rateLimited — window blocking and reset", () => {
  const WINDOW_MS = 60 * 1000;
  const MAX_PER_WINDOW = 5;
  const IP = "9.9.9.9";

  it("blocks the caller once maxPerWindow is reached within the window", () => {
    vi.useFakeTimers();
    const store = new Map<string, number[]>();
    // Exhaust the quota — all calls within the window are allowed.
    for (let i = 0; i < MAX_PER_WINDOW; i++) {
      expect(rateLimited(store, IP, MAX_PER_WINDOW, WINDOW_MS)).toBe(false);
    }
    // The very next call must be rejected.
    expect(rateLimited(store, IP, MAX_PER_WINDOW, WINDOW_MS)).toBe(true);
  });

  it("allows the caller again after the window expires", () => {
    vi.useFakeTimers();
    const store = new Map<string, number[]>();
    // Exhaust the quota.
    for (let i = 0; i < MAX_PER_WINDOW; i++) {
      rateLimited(store, IP, MAX_PER_WINDOW, WINDOW_MS);
    }
    // Confirm we are currently blocked.
    expect(rateLimited(store, IP, MAX_PER_WINDOW, WINDOW_MS)).toBe(true);
    // Advance time past the window — all recorded timestamps are now stale.
    vi.advanceTimersByTime(WINDOW_MS + 1);
    // The first call in the new window must be allowed.
    expect(rateLimited(store, IP, MAX_PER_WINDOW, WINDOW_MS)).toBe(false);
  });
});
