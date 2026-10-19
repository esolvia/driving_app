/**
 * Community hazard reports — speed cameras & road hazards.
 * Persisted to Postgres via the shared @workspace/db drizzle instance.
 */
import { Router, type IRouter } from "express";
import { db as defaultDb, hazardsTable } from "@workspace/db";
import { gt, lt, lte, eq, and, or, isNull, sql } from "drizzle-orm";
import type { NodePgDatabase } from "drizzle-orm/node-postgres";

const router: IRouter = Router();

// ── types ──────────────────────────────────────────────────────────────────

type HazardKind = "camera" | "accident" | "police" | "hazard" | "closure" | "jerk";

export interface Hazard {
  id: string;
  kind: HazardKind;
  lat: number;
  lon: number;
  note?: string;
  reports: number;
  createdAt: string; // ISO string, for API surface compatibility
  /** ISO string of the most recent driver confirmation, if any. */
  lastConfirmedAt?: string;
}

// ── injectable store (default = real DB) ──────────────────────────────────

export interface HazardStore {
  /** Return all hazards created after `since`. */
  findSince(since: Date): Promise<Hazard[]>;
  /** Return a single hazard by id, or null if not found. */
  getById(id: string): Promise<Hazard | null>;
  /** Insert a new hazard record. */
  insert(h: Hazard): Promise<void>;
  /** Increment the reports count for an existing hazard; return updated record. */
  incrementReports(id: string): Promise<Hazard | null>;
  /**
   * Atomically reset createdAt/lastConfirmedAt to now for an existing hazard
   * (extends its expiry window) — but ONLY if it was not already confirmed
   * within CONFIRM_IDEMPOTENCY_MS. Returns the updated record, or null when
   * the hazard doesn't exist OR the idempotency condition was not met (the
   * caller distinguishes the two via getById).
   */
  confirm(id: string): Promise<Hazard | null>;
  /** Delete a hazard by id. */
  remove(id: string): Promise<void>;
  /** Permanently delete all hazards created on or before `cutoff`. */
  removeExpired(cutoff: Date): Promise<void>;
}

/** @internal Exported only so tests can verify the real database predicates. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function _makeDbStore(db: NodePgDatabase<any>): HazardStore {
  // Additive migration, applied lazily on first use (follows the project's
  // CREATE-IF-NOT-EXISTS-on-first-use pattern): existing deployments created
  // before the confirm-idempotency change lack the last_confirmed_at column.
  let schemaReady: Promise<void> | null = null;
  function ensureSchema(): Promise<void> {
    if (!schemaReady) {
      schemaReady = db
        .execute(sql`ALTER TABLE hazards ADD COLUMN IF NOT EXISTS last_confirmed_at timestamptz`)
        .then(() => undefined)
        .catch((err) => {
          schemaReady = null;
          throw err;
        });
    }
    return schemaReady;
  }

  return {
    async findSince(since: Date): Promise<Hazard[]> {
      await ensureSchema();
      const rows = await db
        .select()
        .from(hazardsTable)
        .where(gt(hazardsTable.createdAt, since));
      return rows.map(rowToHazard);
    },

    async getById(id: string): Promise<Hazard | null> {
      await ensureSchema();
      const rows = await db
        .select()
        .from(hazardsTable)
        .where(eq(hazardsTable.id, id));
      return rows.length > 0 ? rowToHazard(rows[0]!) : null;
    },

    async insert(h: Hazard): Promise<void> {
      await ensureSchema();
      await db.insert(hazardsTable).values({
        id: h.id,
        kind: h.kind,
        lat: h.lat,
        lon: h.lon,
        note: h.note ?? null,
        reports: h.reports,
        createdAt: new Date(h.createdAt),
        lastConfirmedAt: h.lastConfirmedAt ? new Date(h.lastConfirmedAt) : null,
      });
    },

    async incrementReports(id: string): Promise<Hazard | null> {
      await ensureSchema();
      const rows = await db
        .select()
        .from(hazardsTable)
        .where(eq(hazardsTable.id, id));
      if (rows.length === 0) return null;
      const row = rows[0]!;
      const newCount = row.reports + 1;
      await db
        .update(hazardsTable)
        .set({ reports: newCount })
        .where(eq(hazardsTable.id, id));
      return rowToHazard({ ...row, reports: newCount });
    },

    async confirm(id: string): Promise<Hazard | null> {
      await ensureSchema();
      const now = new Date();
      const threshold = new Date(now.getTime() - CONFIRM_IDEMPOTENCY_MS);
      // Single atomic conditional UPDATE: only resets the window when the
      // hazard was NOT already confirmed within the idempotency window, so
      // concurrent duplicate confirms cannot both reset it.
      const rows = await db
        .update(hazardsTable)
        .set({ createdAt: now, lastConfirmedAt: now })
        .where(
          and(
            eq(hazardsTable.id, id),
            or(
              isNull(hazardsTable.lastConfirmedAt),
              lt(hazardsTable.lastConfirmedAt, threshold),
            ),
          ),
        )
        .returning();
      return rows.length > 0 ? rowToHazard(rows[0]!) : null;
    },

    async remove(id: string): Promise<void> {
      await ensureSchema();
      await db.delete(hazardsTable).where(eq(hazardsTable.id, id));
    },

    async removeExpired(cutoff: Date): Promise<void> {
      await ensureSchema();
      await db.delete(hazardsTable).where(lte(hazardsTable.createdAt, cutoff));
    },
  };
}

function rowToHazard(row: {
  id: string;
  kind: string;
  lat: number;
  lon: number;
  note: string | null;
  reports: number;
  createdAt: Date;
  lastConfirmedAt?: Date | null;
}): Hazard {
  return {
    id: row.id,
    kind: row.kind as HazardKind,
    lat: row.lat,
    lon: row.lon,
    note: row.note ?? undefined,
    reports: row.reports,
    createdAt: row.createdAt.toISOString(),
    lastConfirmedAt: row.lastConfirmedAt ? row.lastConfirmedAt.toISOString() : undefined,
  };
}

// eslint-disable-next-line prefer-const
let _store: HazardStore = _makeDbStore(defaultDb);

/** @internal For tests only — inject an alternative store. */
export function _setStore(s: HazardStore): void {
  _store = s;
}

// ── pure helpers (exported for tests) ────────────────────────────────────

const VALID_KINDS = new Set<string>(["camera", "accident", "police", "hazard", "closure", "jerk"]);

export function parseReportBody(
  body: unknown,
): { kind: HazardKind; lat: number; lon: number; note?: string } | null {
  if (!body || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (!VALID_KINDS.has(String(b.kind))) return null;
  if (typeof b.lat !== "number" || typeof b.lon !== "number") return null;
  return {
    kind: b.kind as HazardKind,
    lat: b.lat,
    lon: b.lon,
    note: typeof b.note === "string" ? b.note.slice(0, 80) : undefined,
  };
}

export function haversineMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const dLat = (lat2 - lat1) * (Math.PI / 180);
  const dLon = (lon2 - lon1) * (Math.PI / 180);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * (Math.PI / 180)) *
      Math.cos(lat2 * (Math.PI / 180)) *
      Math.sin(dLon / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(a));
}

/** Prune hazards older than 4 hours from an in-memory list (kept for tests). */
export function pruneOld(list: Hazard[]): Hazard[] {
  const cutoff = Date.now() - 4 * 60 * 60 * 1000;
  return list.filter((h) => new Date(h.createdAt).getTime() > cutoff);
}

// ── cutoff helper ─────────────────────────────────────────────────────────

export function fourHourCutoff(): Date {
  return new Date(Date.now() - 4 * 60 * 60 * 1000);
}

// ── confirm idempotency ───────────────────────────────────────────────────

/**
 * Window during which a duplicate confirm (e.g. a flaky-network retry) is
 * treated as the same confirmation: the hazard is returned as-is without
 * resetting its expiry window a second time. Tracked via lastConfirmedAt —
 * NOT createdAt — so a brand-new report can always receive its first confirm.
 */
export const CONFIRM_IDEMPOTENCY_MS = 30_000;

/** True when the hazard was already confirmed within the idempotency window. */
export function isRecentlyConfirmed(h: Hazard, now = Date.now()): boolean {
  if (!h.lastConfirmedAt) return false;
  return now - new Date(h.lastConfirmedAt).getTime() < CONFIRM_IDEMPOTENCY_MS;
}

// ── background cleanup job ────────────────────────────────────────────────

/**
 * Start a periodic background job that prunes expired hazards from the store
 * even when no HTTP requests are in flight (e.g. overnight).
 *
 * @param intervalMs  How often to run the sweep (default: every 30 minutes).
 * @returns The interval handle — call clearInterval() to stop it, then await
 *          waitForCleanupJob() before closing the database pool.
 */
const cleanupSweeps = new Map<ReturnType<typeof setInterval>, Set<Promise<void>>>();

export function startCleanupJob(intervalMs = 30 * 60 * 1000): ReturnType<typeof setInterval> {
  let timer: ReturnType<typeof setInterval>;
  timer = setInterval(() => {
    const sweep = _store
      .removeExpired(fourHourCutoff())
      .catch((err) => {
        console.error("Hazard cleanup job error", err);
      })
      .finally(() => {
        cleanupSweeps.get(timer)?.delete(sweep);
      });
    cleanupSweeps.get(timer)?.add(sweep);
  }, intervalMs);
  cleanupSweeps.set(timer, new Set());
  // Prevent the interval from keeping the Node process alive during tests /
  // graceful shutdowns — the server can still exit normally.
  if (typeof timer === "object" && timer !== null && "unref" in timer) {
    (timer as NodeJS.Timeout).unref();
  }
  return timer;
}

/** Wait for sweeps already started by a cleanup job (after its interval is cleared). */
export async function waitForCleanupJob(timer: ReturnType<typeof setInterval>): Promise<void> {
  const sweeps = cleanupSweeps.get(timer);
  if (!sweeps) return;
  await Promise.all([...sweeps]);
  cleanupSweeps.delete(timer);
}

// ── routes ────────────────────────────────────────────────────────────────

/** GET /maps/hazards?lat=&lon=&radius= — get nearby hazards (radius in meters, default 10km) */
router.get("/maps/hazards", async (req, res) => {
  try {
    const lat = parseFloat(String(req.query.lat ?? "0"));
    const lon = parseFloat(String(req.query.lon ?? "0"));
    const radius = parseFloat(String(req.query.radius ?? "10000"));

    const cutoff = fourHourCutoff();
    // Purge expired hazards from the store so they don't accumulate on disk.
    await _store.removeExpired(cutoff);
    const all = await _store.findSince(cutoff);
    const nearby = all.filter((h) => haversineMeters(h.lat, h.lon, lat, lon) <= radius);

    res.json({ hazards: nearby });
  } catch (err) {
    console.error("GET /maps/hazards error", err);
    res.status(500).json({ error: "internal server error" });
  }
});

/** POST /maps/hazards — report a new hazard */
router.post("/maps/hazards", async (req, res) => {
  try {
    const parsed = parseReportBody(req.body);
    if (!parsed) {
      res.status(400).json({ error: "invalid body: kind, lat, lon required" });
      return;
    }
    const { kind, lat, lon, note } = parsed;

    const all = await _store.findSince(fourHourCutoff());

    // Dedup: if same kind within 200m already exists, just upvote
    const MERGE_DIST = 200;
    const existing = all.find((h) => {
      if (h.kind !== kind) return false;
      return haversineMeters(h.lat, h.lon, lat, lon) <= MERGE_DIST;
    });

    if (existing) {
      const updated = await _store.incrementReports(existing.id);
      res.json({ hazard: updated ?? existing, merged: true });
      return;
    }

    const hazard: Hazard = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind,
      lat,
      lon,
      note,
      reports: 1,
      createdAt: new Date().toISOString(),
    };
    await _store.insert(hazard);
    res.json({ hazard, merged: false });
  } catch (err) {
    console.error("POST /maps/hazards error", err);
    res.status(500).json({ error: "internal server error" });
  }
});

/** POST /maps/hazards/:id/confirm — driver confirms hazard is still present; resets its 2-hour window */
router.post("/maps/hazards/:id/confirm", async (req, res) => {
  try {
    const id = req.params["id"]!;
    // Atomic conditional reset: succeeds only when the hazard exists and was
    // not already confirmed within CONFIRM_IDEMPOTENCY_MS.
    const updated = await _store.confirm(id);
    if (updated) {
      res.json({ hazard: updated });
      return;
    }
    // Condition unmet — either the hazard doesn't exist (404) or a duplicate
    // confirm raced/retried in (idempotent: return the winning record as-is
    // without resetting the expiry window a second time).
    const existing = await _store.getById(id);
    if (!existing) {
      res.status(404).json({ error: "hazard not found" });
      return;
    }
    res.json({ hazard: existing });
  } catch (err) {
    console.error("POST /maps/hazards/:id/confirm error", err);
    res.status(500).json({ error: "internal server error" });
  }
});

/** DELETE /maps/hazards/:id — mark resolved */
router.delete("/maps/hazards/:id", async (req, res) => {
  try {
    await _store.remove(req.params["id"]!);
    res.json({ ok: true });
  } catch (err) {
    console.error("DELETE /maps/hazards/:id error", err);
    res.status(500).json({ error: "internal server error" });
  }
});

export default router;
