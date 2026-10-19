/**
 * Tests for GET /maps/hazards, POST /maps/hazards, DELETE /maps/hazards/:id.
 *
 * The DB is replaced by an in-memory HazardStore injected via _setStore so
 * tests run without a real Postgres connection.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import express from "express";
import { lte } from "drizzle-orm";

// Mock @workspace/db before importing hazards so the module initialiser never
// tries to open a real Postgres pool.
vi.mock("@workspace/db", () => ({
  db: {},
  hazardsTable: { createdAt: "created_at" },
}));
vi.mock("drizzle-orm", () => ({
  gt: vi.fn(),
  lt: vi.fn(),
  lte: vi.fn(),
  eq: vi.fn(),
  and: vi.fn(),
  or: vi.fn(),
  isNull: vi.fn(),
  sql: vi.fn(),
}));

import hazardsRouter, {
  _makeDbStore,
  _setStore,
  startCleanupJob,
  waitForCleanupJob,
  pruneOld,
  parseReportBody,
  haversineMeters,
  isRecentlyConfirmed,
  CONFIRM_IDEMPOTENCY_MS,
  type Hazard,
  type HazardStore,
} from "./hazards.js";

// ── in-memory store ───────────────────────────────────────────────────────

function makeMemoryStore(): HazardStore & { _data: Hazard[] } {
  const _data: Hazard[] = [];
  return {
    _data,
    async findSince(since: Date) {
      return _data.filter((h) => new Date(h.createdAt).getTime() > since.getTime());
    },
    async getById(id: string) {
      return _data.find((h) => h.id === id) ?? null;
    },
    async insert(h: Hazard) {
      _data.push({ ...h });
    },
    async incrementReports(id: string) {
      const idx = _data.findIndex((h) => h.id === id);
      if (idx === -1) return null;
      _data[idx] = { ..._data[idx]!, reports: _data[idx]!.reports + 1 };
      return _data[idx]!;
    },
    async confirm(id: string) {
      // Mirrors the production store contract: an atomic conditional reset
      // that fails (returns null) when the hazard was already confirmed
      // within CONFIRM_IDEMPOTENCY_MS.
      const idx = _data.findIndex((h) => h.id === id);
      if (idx === -1) return null;
      if (isRecentlyConfirmed(_data[idx]!)) return null;
      const now = new Date().toISOString();
      _data[idx] = { ..._data[idx]!, createdAt: now, lastConfirmedAt: now };
      return _data[idx]!;
    },
    async remove(id: string) {
      const idx = _data.findIndex((h) => h.id === id);
      if (idx !== -1) _data.splice(idx, 1);
    },
    async removeExpired(cutoff: Date) {
      const keep = _data.filter((h) => new Date(h.createdAt).getTime() > cutoff.getTime());
      _data.length = 0;
      _data.push(...keep);
    },
  };
}

// ── test server ───────────────────────────────────────────────────────────

let store: ReturnType<typeof makeMemoryStore>;
let server: http.Server;
let base: string;

beforeAll(async () => {
  store = makeMemoryStore();
  _setStore(store);

  const app = express();
  app.use(express.json());
  app.use("/api", hazardsRouter);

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
  store._data.length = 0; // clear between tests
});

// ── helpers ───────────────────────────────────────────────────────────────

async function post(body: unknown) {
  const r = await fetch(`${base}/maps/hazards`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

async function get(params: Record<string, string | number> = {}) {
  const qs = new URLSearchParams(
    Object.fromEntries(Object.entries(params).map(([k, v]) => [k, String(v)])),
  ).toString();
  const r = await fetch(`${base}/maps/hazards${qs ? `?${qs}` : ""}`);
  return (await r.json()) as { hazards: Hazard[] };
}

async function del(id: string) {
  const r = await fetch(`${base}/maps/hazards/${id}`, { method: "DELETE" });
  return (await r.json()) as { ok: boolean };
}

// ── GET tests ─────────────────────────────────────────────────────────────

describe("GET /maps/hazards", () => {
  it("returns empty array when no hazards exist", async () => {
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toEqual([]);
  });

  it("returns a hazard within the default 10km radius", async () => {
    await post({ kind: "camera", lat: 37.7749, lon: -122.4194 });
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toHaveLength(1);
    expect(hazards[0]!.kind).toBe("camera");
    expect(hazards[0]!.reports).toBe(1);
  });

  it("excludes hazards outside the requested radius", async () => {
    // ~111 km north — far outside default 10 km
    await post({ kind: "police", lat: 38.775, lon: -122.4194 });
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194, radius: 10000 });
    expect(hazards).toHaveLength(0);
  });

  it("respects a custom radius parameter", async () => {
    // ~200 m north
    await post({ kind: "hazard", lat: 37.7767, lon: -122.4194 });
    const wide = await get({ lat: 37.7749, lon: -122.4194, radius: 5000 });
    expect(wide.hazards).toHaveLength(1);
    const tight = await get({ lat: 37.7749, lon: -122.4194, radius: 50 });
    expect(tight.hazards).toHaveLength(0);
  });

  it("silently drops hazards older than 4 hours", async () => {
    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    const fresh = new Date().toISOString();
    store._data.push(
      { id: "old", kind: "camera", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: fiveHoursAgo },
      { id: "new", kind: "police", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: fresh },
    );
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toHaveLength(1);
    expect(hazards[0]!.id).toBe("new");
  });

  it("keeps hazards just under 4 hours old", async () => {
    const PRUNE_MS = 4 * 60 * 60 * 1000;
    const almostOld = new Date(Date.now() - (PRUNE_MS - 60_000)).toISOString();
    store._data.push(
      { id: "fresh-enough", kind: "hazard", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: almostOld },
    );
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toHaveLength(1);
  });

  it("drops a hazard exactly at the 4-hour cutoff", async () => {
    // pruneOld uses strict > so equal-to-cutoff is dropped
    const PRUNE_MS = 4 * 60 * 60 * 1000;
    const exactCutoff = new Date(Date.now() - PRUNE_MS).toISOString();
    store._data.push(
      { id: "boundary", kind: "camera", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: exactCutoff },
    );
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toHaveLength(0);
  });

  it("removes an expired hazard from the store on GET — not just from the response", async () => {
    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    store._data.push(
      { id: "stale-persist", kind: "camera", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: fiveHoursAgo },
    );

    // Confirm it is filtered from the response
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toHaveLength(0);

    // Critically: confirm it is also gone from the underlying store, not just the response
    expect(store._data.find((h) => h.id === "stale-persist")).toBeUndefined();
  });

  it("removes only expired hazards from the store on GET — fresh ones survive", async () => {
    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    const fresh = new Date().toISOString();
    store._data.push(
      { id: "old-one", kind: "camera", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: fiveHoursAgo },
      { id: "old-two", kind: "accident", lat: 37.7749, lon: -122.4194, reports: 2, createdAt: fiveHoursAgo },
      { id: "fresh-one", kind: "police", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: fresh },
    );

    await get({ lat: 37.7749, lon: -122.4194 });

    // Both stale entries must be gone from the store
    expect(store._data.find((h) => h.id === "old-one")).toBeUndefined();
    expect(store._data.find((h) => h.id === "old-two")).toBeUndefined();
    // Fresh entry must still be in the store
    expect(store._data.find((h) => h.id === "fresh-one")).toBeDefined();
    expect(store._data).toHaveLength(1);
  });
});

// ── POST / dedup tests ────────────────────────────────────────────────────

describe("POST /maps/hazards", () => {
  it("creates a new hazard and returns merged:false", async () => {
    const { status, body } = await post({ kind: "camera", lat: 37.7749, lon: -122.4194 });
    expect(status).toBe(200);
    expect(body.merged).toBe(false);
    const hazard = body.hazard as Hazard;
    expect(hazard.reports).toBe(1);
    expect(hazard.kind).toBe("camera");
    expect(typeof hazard.id).toBe("string");
    expect(hazard.id.length).toBeGreaterThan(0);
    expect(typeof hazard.createdAt).toBe("string");
  });

  it("deduplicates same kind within 200m — upvotes existing", async () => {
    await post({ kind: "camera", lat: 37.7749, lon: -122.4194 });
    // ~100 m away — within 200 m threshold
    const { body } = await post({ kind: "camera", lat: 37.7758, lon: -122.4194 });
    expect(body.merged).toBe(true);
    expect((body.hazard as Hazard).reports).toBe(2);
  });

  it("does NOT dedup different kinds at the same location", async () => {
    await post({ kind: "camera", lat: 37.7749, lon: -122.4194 });
    const { body } = await post({ kind: "police", lat: 37.7749, lon: -122.4194 });
    expect(body.merged).toBe(false);
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toHaveLength(2);
  });

  it("does NOT dedup same kind >200m apart", async () => {
    await post({ kind: "accident", lat: 37.7749, lon: -122.4194 });
    // ~300 m north
    const { body } = await post({ kind: "accident", lat: 37.7776, lon: -122.4194 });
    expect(body.merged).toBe(false);
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194, radius: 5000 });
    expect(hazards).toHaveLength(2);
  });

  it("persists to store so a subsequent GET retrieves it", async () => {
    await post({ kind: "closure", lat: 37.7749, lon: -122.4194, note: "Road closed" });
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toHaveLength(1);
    expect(hazards[0]!.note).toBe("Road closed");
  });

  it("does not merge with a stale hazard at the same location", async () => {
    const stale = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    store._data.push(
      { id: "stale", kind: "camera", lat: 37.7749, lon: -122.4194, reports: 5, createdAt: stale },
    );
    const { body } = await post({ kind: "camera", lat: 37.7749, lon: -122.4194 });
    expect(body.merged).toBe(false);
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toHaveLength(1);
    expect(hazards[0]!.reports).toBe(1);
  });

  it("rejects missing kind with 400", async () => {
    const { status, body } = await post({ lat: 37.7749, lon: -122.4194 });
    expect(status).toBe(400);
    expect(typeof body.error).toBe("string");
  });

  it("rejects invalid kind with 400", async () => {
    const { status } = await post({ kind: "flood", lat: 37.7749, lon: -122.4194 });
    expect(status).toBe(400);
  });

  it("rejects non-numeric lat/lon with 400", async () => {
    const { status } = await post({ kind: "camera", lat: "north", lon: -122.4194 });
    expect(status).toBe(400);
  });

  it("truncates note to 80 chars", async () => {
    const { body } = await post({
      kind: "hazard",
      lat: 37.7749,
      lon: -122.4194,
      note: "x".repeat(200),
    });
    expect((body.hazard as Hazard).note!.length).toBe(80);
  });
});

// ── CONFIRM tests ─────────────────────────────────────────────────────────

describe("POST /maps/hazards/:id/confirm", () => {
  async function confirm(id: string) {
    const r = await fetch(`${base}/maps/hazards/${id}/confirm`, { method: "POST" });
    return { status: r.status, body: (await r.json()) as Record<string, unknown> };
  }

  it("returns 500 without changing the stored hazard when confirm fails", async () => {
    const createdAt = new Date(Date.now() - 90 * 60 * 1000).toISOString();
    store._data.push({
      id: "confirm-write-failure",
      kind: "hazard",
      lat: 37.7749,
      lon: -122.4194,
      reports: 3,
      createdAt,
    });
    const before = structuredClone(store._data);
    const failingStore: HazardStore = {
      ...store,
      confirm: vi.fn().mockRejectedValue(new Error("database unavailable")),
    };
    _setStore(failingStore);

    try {
      const { status, body } = await confirm("confirm-write-failure");

      expect(status).toBe(500);
      expect(typeof body.error).toBe("string");
      expect(store._data).toEqual(before);
    } finally {
      _setStore(store);
    }
  });

  it("resets createdAt to now and returns the updated hazard", async () => {
    // Seed a hazard with an old createdAt
    const oldTs = new Date(Date.now() - 90 * 60 * 1000).toISOString(); // 90 min ago
    store._data.push({ id: "h1", kind: "camera", lat: 37.7749, lon: -122.4194, reports: 2, createdAt: oldTs });

    const before = new Date(oldTs).getTime();
    const t0 = Date.now();
    const { status, body } = await confirm("h1");

    expect(status).toBe(200);
    const hazard = body.hazard as Hazard;
    expect(hazard.id).toBe("h1");
    const newTs = new Date(hazard.createdAt).getTime();
    // createdAt must be reset to approximately now, not the old value
    expect(newTs).toBeGreaterThan(before);
    expect(newTs).toBeGreaterThanOrEqual(t0 - 1000); // allow 1s skew
  });

  it("preserves the report count after confirm — does not reset it to 1", async () => {
    // Seed a hazard that has been upvoted multiple times
    const oldTs = new Date(Date.now() - 60 * 60 * 1000).toISOString(); // 1 hour ago
    store._data.push({ id: "h5", kind: "hazard", lat: 37.7749, lon: -122.4194, reports: 5, createdAt: oldTs });

    const { status, body } = await confirm("h5");
    expect(status).toBe(200);
    const hazard = body.hazard as Hazard;
    expect(hazard.id).toBe("h5");
    // The confirm response must carry the original count, not a reset value
    expect(hazard.reports).toBe(5);

    // And the count must survive a round-trip through the feed
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    const fromFeed = hazards.find((h) => h.id === "h5");
    expect(fromFeed).toBeDefined();
    expect(fromFeed!.reports).toBe(5);
  });

  it("returns 404 for an unknown hazard id", async () => {
    const { status, body } = await confirm("nonexistent");
    expect(status).toBe(404);
    expect(typeof body.error).toBe("string");
  });

  it("confirmed hazard stays visible after what would have been expiry", async () => {
    // Seed a hazard that was reported 3.5 hours ago
    const almostExpired = new Date(Date.now() - 3.5 * 60 * 60 * 1000).toISOString();
    store._data.push({ id: "h2", kind: "police", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: almostExpired });

    // Confirm it — resets createdAt to now
    await confirm("h2");

    // It should now appear in the hazard feed (createdAt is fresh)
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards.some((h) => h.id === "h2")).toBe(true);
  });

  it("confirmed nearly-expired hazard survives the removeExpired sweep — not just visible in the response", async () => {
    // Seed a hazard ~3.9 hours old — still within the 4-hour window but close to the edge
    const nearlyExpired = new Date(Date.now() - 3.9 * 60 * 60 * 1000).toISOString();
    store._data.push({ id: "h3", kind: "camera", lat: 37.7749, lon: -122.4194, reports: 3, createdAt: nearlyExpired });

    // Confirm resets createdAt to now, extending the window
    const { status } = await confirm("h3");
    expect(status).toBe(200);

    // GET triggers removeExpired — the hazard must survive because createdAt was reset
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards.some((h) => h.id === "h3")).toBe(true);

    // Critically: also verify the hazard is still present in the underlying store,
    // not just filtered into the response before the sweep runs
    expect(store._data.find((h) => h.id === "h3")).toBeDefined();
  });

  it("double-confirm is idempotent — both return 200 with fresh createdAt and no duplication", async () => {
    // Seed a hazard close to expiry (~3.9 hours old)
    const nearlyExpired = new Date(Date.now() - 3.9 * 60 * 60 * 1000).toISOString();
    store._data.push({ id: "h5", kind: "hazard", lat: 37.7749, lon: -122.4194, reports: 2, createdAt: nearlyExpired });

    const t0 = Date.now();

    // First confirm — resets the window
    const first = await confirm("h5");
    expect(first.status).toBe(200);
    const firstHazard = first.body.hazard as Hazard;
    expect(firstHazard.id).toBe("h5");
    const firstTs = firstHazard.createdAt;
    expect(new Date(firstTs).getTime()).toBeGreaterThanOrEqual(t0 - 1000);

    // Second confirm immediately after (flaky-network retry) — idempotent:
    // returns 200 with the SAME createdAt, not a second reset
    const second = await confirm("h5");
    expect(second.status).toBe(200);
    const secondHazard = second.body.hazard as Hazard;
    expect(secondHazard.id).toBe("h5");
    expect(secondHazard.createdAt).toBe(firstTs);

    // Persisted record retains the first confirmation's timestamp
    expect(store._data.find((h) => h.id === "h5")!.createdAt).toBe(firstTs);

    // Feed after the second confirm: exactly one hazard, no duplication
    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards.filter((h) => h.id === "h5")).toHaveLength(1);
    expect(hazards).toHaveLength(1);
    expect(store._data.filter((h) => h.id === "h5")).toHaveLength(1);
  });

  it("a brand-new hazard (created seconds ago) still gets its first confirm — creation is not mistaken for confirmation", async () => {
    const { body } = await post({ kind: "camera", lat: 37.7749, lon: -122.4194 });
    const id = (body.hazard as Hazard).id;

    const t0 = Date.now();
    const { status, body: confirmBody } = await confirm(id);
    expect(status).toBe(200);
    const hazard = confirmBody.hazard as Hazard;
    // First confirm must actually register: lastConfirmedAt set, window reset
    expect(hazard.lastConfirmedAt).toBeDefined();
    expect(new Date(hazard.lastConfirmedAt!).getTime()).toBeGreaterThanOrEqual(t0 - 1000);
    expect(new Date(hazard.createdAt).getTime()).toBeGreaterThanOrEqual(t0 - 1000);
  });

  it("overlapping concurrent confirms both return 200 but only one resets the window", async () => {
    const nearlyExpired = new Date(Date.now() - 3.9 * 60 * 60 * 1000).toISOString();
    store._data.push({ id: "h6", kind: "closure", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: nearlyExpired });

    const [a, b] = await Promise.all([confirm("h6"), confirm("h6")]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);

    const hazardA = a.body.hazard as Hazard;
    const hazardB = b.body.hazard as Hazard;
    // Exactly one reset happened: both responses carry the same timestamps
    expect(hazardA.createdAt).toBe(hazardB.createdAt);
    expect(hazardA.lastConfirmedAt).toBe(hazardB.lastConfirmedAt);
    // And the persisted record matches
    const persisted = store._data.find((h) => h.id === "h6")!;
    expect(persisted.createdAt).toBe(hazardA.createdAt);
    expect(store._data.filter((h) => h.id === "h6")).toHaveLength(1);
  });

  it("hazard that expired before confirm arrived is swept normally — confirm loses the race", async () => {
    // Seed a hazard already past the 4-hour expiry window (5 hours old)
    const alreadyExpired = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    store._data.push({ id: "h4", kind: "accident", lat: 37.7749, lon: -122.4194, reports: 1, createdAt: alreadyExpired });

    // A GET request arrives before confirm — this triggers removeExpired and sweeps h4
    const { hazards: firstGet } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(firstGet.some((h) => h.id === "h4")).toBe(false);

    // Confirm now races in — but the hazard is already gone from the store
    const { status: confirmStatus, body: confirmBody } = await confirm("h4");
    expect(confirmStatus).toBe(404);
    expect(typeof confirmBody.error).toBe("string");

    // The store must remain empty — confirm must not resurrect a swept hazard
    expect(store._data.find((h) => h.id === "h4")).toBeUndefined();
  });
});

// ── DELETE tests ──────────────────────────────────────────────────────────

describe("DELETE /maps/hazards/:id", () => {
  it("removes the hazard from the store", async () => {
    const { body } = await post({ kind: "camera", lat: 37.7749, lon: -122.4194 });
    const id = (body.hazard as Hazard).id;

    const delResult = await del(id);
    expect(delResult.ok).toBe(true);

    const { hazards } = await get({ lat: 37.7749, lon: -122.4194 });
    expect(hazards).toHaveLength(0);
  });

  it("returns ok:true even for an unknown id (idempotent)", async () => {
    const result = await del("nonexistent-id");
    expect(result.ok).toBe(true);
  });
});

// ── pure helper unit tests ────────────────────────────────────────────────

describe("isRecentlyConfirmed", () => {
  const base: Hazard = { id: "x", kind: "camera", lat: 0, lon: 0, reports: 1, createdAt: new Date().toISOString() };

  it("is false for a hazard never confirmed — even one created just now", () => {
    expect(isRecentlyConfirmed(base)).toBe(false);
  });

  it("is true within the idempotency window, false after it", () => {
    const now = Date.now();
    expect(isRecentlyConfirmed({ ...base, lastConfirmedAt: new Date(now - 1000).toISOString() }, now)).toBe(true);
    expect(
      isRecentlyConfirmed({ ...base, lastConfirmedAt: new Date(now - CONFIRM_IDEMPOTENCY_MS - 1).toISOString() }, now),
    ).toBe(false);
  });
});

describe("pruneOld", () => {
  it("removes hazards older than 4 hours", () => {
    const old = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    const fresh = new Date().toISOString();
    const result = pruneOld([
      { id: "a", kind: "camera", lat: 0, lon: 0, reports: 1, createdAt: old },
      { id: "b", kind: "police", lat: 0, lon: 0, reports: 1, createdAt: fresh },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]!.id).toBe("b");
  });
});

describe("parseReportBody", () => {
  it("returns null for non-object input", () => {
    expect(parseReportBody(null)).toBeNull();
    expect(parseReportBody("string")).toBeNull();
  });

  it("returns null for invalid kind", () => {
    expect(parseReportBody({ kind: "flood", lat: 0, lon: 0 })).toBeNull();
  });

  it("returns null for non-numeric lat/lon", () => {
    expect(parseReportBody({ kind: "camera", lat: "x", lon: 0 })).toBeNull();
  });

  it("parses a valid body and truncates note", () => {
    const result = parseReportBody({ kind: "camera", lat: 1.0, lon: 2.0, note: "n".repeat(100) });
    expect(result).not.toBeNull();
    expect(result!.note!.length).toBe(80);
  });
});

describe("haversineMeters", () => {
  it("returns ~0 for identical points", () => {
    expect(haversineMeters(37.7749, -122.4194, 37.7749, -122.4194)).toBeCloseTo(0, 0);
  });

  it("returns ~111 km for 1 degree latitude", () => {
    expect(haversineMeters(0, 0, 1, 0)).toBeCloseTo(111195, -2);
  });
});

// ── background cleanup job tests ──────────────────────────────────────────

describe("database hazard cleanup", () => {
  it("deletes records created exactly at the expiry cutoff", async () => {
    const cutoff = new Date("2026-08-19T08:00:00.000Z");
    const predicate = { operator: "lte", cutoff };
    vi.mocked(lte).mockReturnValueOnce(predicate as never);
    const where = vi.fn().mockResolvedValue(undefined);
    const fakeDb = {
      execute: vi.fn().mockResolvedValue(undefined),
      delete: vi.fn().mockReturnValue({ where }),
    };

    await _makeDbStore(fakeDb as never).removeExpired(cutoff);

    expect(lte).toHaveBeenCalledWith("created_at", cutoff);
    expect(where).toHaveBeenCalledWith(predicate);
  });
});

describe("startCleanupJob", () => {
  afterEach(() => {
    vi.useRealTimers();
    store._data.length = 0;
  });

  it("removes expired hazards on the scheduled interval without an HTTP request", async () => {
    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    store._data.push({
      id: "stale-bg",
      kind: "camera",
      lat: 37.7749,
      lon: -122.4194,
      reports: 1,
      createdAt: fiveHoursAgo,
    });

    vi.useFakeTimers();
    const timer = startCleanupJob(1000); // 1-second interval for the test
    await vi.advanceTimersByTimeAsync(1001);
    clearInterval(timer);
    vi.useRealTimers();

    expect(store._data.find((h) => h.id === "stale-bg")).toBeUndefined();
    expect(store._data).toHaveLength(0);
  });

  it("waits for its configured interval and removes records at the four-hour cutoff", async () => {
    vi.useFakeTimers();
    const now = new Date("2026-08-19T12:00:00.000Z");
    vi.setSystemTime(now);
    const intervalMs = 250;
    const fourHoursMs = 4 * 60 * 60 * 1000;
    const sweepTime = now.getTime() + intervalMs;
    store._data.push(
      {
        id: "cutoff-bg",
        kind: "camera",
        lat: 0,
        lon: 0,
        reports: 1,
        createdAt: new Date(sweepTime - fourHoursMs).toISOString(),
      },
      {
        id: "inside-window-bg",
        kind: "police",
        lat: 0,
        lon: 0,
        reports: 1,
        createdAt: new Date(sweepTime - fourHoursMs + 1).toISOString(),
      },
    );

    const timer = startCleanupJob(intervalMs);
    await vi.advanceTimersByTimeAsync(intervalMs - 1);
    expect(store._data).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(1);
    clearInterval(timer);

    expect(store._data.map((h) => h.id)).toEqual(["inside-window-bg"]);
  });

  it("leaves fresh hazards untouched during background cleanup", async () => {
    const fresh = new Date().toISOString();
    store._data.push({
      id: "fresh-bg",
      kind: "police",
      lat: 37.7749,
      lon: -122.4194,
      reports: 1,
      createdAt: fresh,
    });

    vi.useFakeTimers();
    const timer = startCleanupJob(1000);
    await vi.advanceTimersByTimeAsync(1001);
    clearInterval(timer);
    vi.useRealTimers();

    expect(store._data.find((h) => h.id === "fresh-bg")).toBeDefined();
    expect(store._data).toHaveLength(1);
  });

  it("removes only expired hazards and keeps fresh ones in a mixed store", async () => {
    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    const fresh = new Date().toISOString();
    store._data.push(
      { id: "bg-stale-1", kind: "camera", lat: 0, lon: 0, reports: 1, createdAt: fiveHoursAgo },
      { id: "bg-stale-2", kind: "accident", lat: 0, lon: 0, reports: 2, createdAt: fiveHoursAgo },
      { id: "bg-fresh-1", kind: "police", lat: 0, lon: 0, reports: 1, createdAt: fresh },
    );

    vi.useFakeTimers();
    const timer = startCleanupJob(1000);
    await vi.advanceTimersByTimeAsync(1001);
    clearInterval(timer);
    vi.useRealTimers();

    expect(store._data.find((h) => h.id === "bg-stale-1")).toBeUndefined();
    expect(store._data.find((h) => h.id === "bg-stale-2")).toBeUndefined();
    expect(store._data.find((h) => h.id === "bg-fresh-1")).toBeDefined();
    expect(store._data).toHaveLength(1);
  });

  it("fires multiple times across consecutive intervals", async () => {
    vi.useFakeTimers();
    const timer = startCleanupJob(1000);

    // Seed stale records before the first tick
    const fiveHoursAgo = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    store._data.push({ id: "round-1", kind: "hazard", lat: 0, lon: 0, reports: 1, createdAt: fiveHoursAgo });

    await vi.advanceTimersByTimeAsync(1001); // first tick clears round-1
    expect(store._data.find((h) => h.id === "round-1")).toBeUndefined();

    // Seed more stale records before the second tick
    store._data.push({ id: "round-2", kind: "jerk", lat: 0, lon: 0, reports: 1, createdAt: fiveHoursAgo });
    await vi.advanceTimersByTimeAsync(1000); // second tick clears round-2
    expect(store._data.find((h) => h.id === "round-2")).toBeUndefined();

    clearInterval(timer);
    vi.useRealTimers();
  });
  it("finishes an in-flight sweep before shutdown can close the store", async () => {
    let releaseSweep!: () => void;
    const sweepStarted = new Promise<void>((resolve) => {
      const originalRemoveExpired = store.removeExpired;
      _setStore({
        ...store,
        removeExpired: async (cutoff) => {
          resolve();
          await new Promise<void>((release) => {
            releaseSweep = release;
          });
          await originalRemoveExpired(cutoff);
        },
      });
    });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    vi.useFakeTimers();
    const timer = startCleanupJob(1000);
    vi.advanceTimersByTime(1000);
    await sweepStarted;
    clearInterval(timer);

    let finished = false;
    const drain = waitForCleanupJob(timer).then(() => {
      finished = true;
    });
    await Promise.resolve();
    expect(finished).toBe(false);

    releaseSweep();
    await drain;

    expect(finished).toBe(true);
    expect(errorSpy).not.toHaveBeenCalledWith(
      "Hazard cleanup job error",
      expect.anything(),
    );
    errorSpy.mockRestore();
    _setStore(store);
    vi.useRealTimers();
  });

  it("reports store failures and continues running later cleanup ticks", async () => {
    const cleanupError = new Error("database unavailable during hazard sweep");
    const removeExpired = vi
      .fn<NonNullable<HazardStore["removeExpired"]>>()
      .mockRejectedValueOnce(cleanupError)
      .mockResolvedValueOnce(undefined);
    const failingStore: HazardStore = { ...makeMemoryStore(), removeExpired };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    _setStore(failingStore);
    vi.useFakeTimers();
    const timer = startCleanupJob(1000);
    try {
      await vi.advanceTimersByTimeAsync(1001);

      expect(errorSpy).toHaveBeenCalledWith("Hazard cleanup job error", cleanupError);
      expect(removeExpired).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(1000);
      expect(removeExpired).toHaveBeenCalledTimes(2);
    } finally {
      clearInterval(timer);
      vi.useRealTimers();
      errorSpy.mockRestore();
      _setStore(store);
    }
  });
});
