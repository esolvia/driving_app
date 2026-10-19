/**
 * Google Maps proxy routes. The API key stays server-side; the mobile app
 * calls these endpoints instead of hitting Google directly.
 */
import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { SearchPlacesBody, GetDirectionsBody } from "@workspace/api-zod";
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.SESSION_SECRET!;

/** Require a valid Bearer JWT — used on OpenAI-backed endpoints to prevent abuse. */
function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  try {
    jwt.verify(header.slice(7), JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Invalid or expired token" });
  }
}

const router: IRouter = Router();

// eslint-disable-next-line @typescript-eslint/no-unused-vars
const KEY = () => {
  const key = process.env.GOOGLE_API_KEY ?? process.env.GOOGLE_MAPS_API_KEY;
  if (!key) throw new Error("GOOGLE_API_KEY is not configured");
  return key;
};

/** Prefer the new key (GOOGLE_API_KEY); fall back to the legacy secret. */
function googleKey(): string | undefined {
  return process.env.GOOGLE_API_KEY ?? process.env.GOOGLE_MAPS_API_KEY;
}

/** Decode a Google encoded polyline into [lat, lon] pairs. */
function decodePolyline(encoded: string): [number, number][] {
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lon = 0;
  while (index < encoded.length) {
    for (const which of [0, 1] as const) {
      let result = 0;
      let shift = 0;
      let b: number;
      do {
        b = encoded.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += delta;
      else lon += delta;
    }
    coords.push([lat / 1e5, lon / 1e5]);
  }
  return coords;
}

/** Inverse of decodePolyline — used to pass the active route corridor to
 *  Places searchAlongRoute (#power-features). */
export function encodePolyline(coords: Array<[number, number]>): string {
  let out = "";
  let prevLat = 0;
  let prevLon = 0;
  const enc = (delta: number) => {
    let v = delta < 0 ? ~(delta << 1) : delta << 1;
    let s = "";
    while (v >= 0x20) {
      s += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    s += String.fromCharCode(v + 63);
    return s;
  };
  for (const [lat, lon] of coords) {
    const iLat = Math.round(lat * 1e5);
    const iLon = Math.round(lon * 1e5);
    out += enc(iLat - prevLat) + enc(iLon - prevLon);
    prevLat = iLat;
    prevLon = iLon;
  }
  return out;
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function stripHtml(html: string): string {
  return html
    .replace(/<div[^>]*>/g, ". ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

// ── Hardened Google fetch (#bulletproofing) ──────────────────────────────────
// Every paid Google call gets a sane timeout plus ONE retry (with jitter) on
// 429/5xx or network failure. 4xx responses are answers — never retried.
const GOOGLE_FETCH_TIMEOUT_MS = 8000;

// ── Google call observability (#cost-control) ───────────────────────────────
// Per-endpoint call/error/429 counters, logged periodically so spend anomalies
// show up in server logs without any external tooling.
interface CallStats { calls: number; errors: number; rateLimited: number }
export const googleCallStats = new Map<string, CallStats>();
function statsFor(url: string): CallStats {
  let label = "unknown";
  try {
    const u = new URL(url);
    label = `${u.hostname}${u.pathname.split("?")[0]}`;
  } catch { /* keep "unknown" */ }
  let s = googleCallStats.get(label);
  if (!s) { s = { calls: 0, errors: 0, rateLimited: 0 }; googleCallStats.set(label, s); }
  return s;
}
/** Snapshot of counters taken at the start of each 5-min window — baseline for delta math. */
let _lastStatsSnapshot = new Map<string, CallStats>();
/** Immutable deltas from the most-recently *completed* 5-min window — what the stats endpoint serves. */
export let _lastCompletedWindowDeltas = new Map<string, CallStats>();
/** How many consecutive 5-min windows a given endpoint has been above the 429 threshold. */
export const _rateLimitStreak = new Map<string, number>();
/** Fraction of calls that must be 429s (within one window) to trigger a WARN. */
export const RATE_LIMIT_WARN_RATIO = 0.25;
/** Minimum calls in a window before the ratio check fires — avoids noisy single-call spikes. */
export const RATE_LIMIT_MIN_CALLS = 5;

/** @internal test-only — resets all stat-tracking state between tests. */
export function _resetStatsForTest(): void {
  googleCallStats.clear();
  _lastStatsSnapshot.clear();
  _lastCompletedWindowDeltas.clear();
  _rateLimitStreak.clear();
}

/** @internal exported so unit tests can invoke it directly without fake timers. */
export function _runStatsWindow(): void {
  if (googleCallStats.size === 0) return;
  const summary: Record<string, CallStats> = {};
  for (const [k, v] of googleCallStats) summary[k] = { ...v };
  console.log(`[maps] google call counters (since boot): ${JSON.stringify(summary)}`);

  // ── Compute completed-window deltas (snapshot → now) ────────────────────────
  const completedDeltas = new Map<string, CallStats>();
  for (const [endpoint, current] of googleCallStats) {
    const prev = _lastStatsSnapshot.get(endpoint) ?? { calls: 0, errors: 0, rateLimited: 0 };
    completedDeltas.set(endpoint, {
      calls: current.calls - prev.calls,
      errors: current.errors - prev.errors,
      rateLimited: current.rateLimited - prev.rateLimited,
    });
  }

  // ── Per-window 429 alert ────────────────────────────────────────────────────
  for (const [endpoint, delta] of completedDeltas) {
    const { calls: deltaCalls, rateLimited: deltaRl } = delta;
    if (deltaCalls >= RATE_LIMIT_MIN_CALLS && deltaRl / deltaCalls >= RATE_LIMIT_WARN_RATIO) {
      const streak = (_rateLimitStreak.get(endpoint) ?? 0) + 1;
      _rateLimitStreak.set(endpoint, streak);
      console.warn(
        `[maps] RATE_LIMIT_SPIKE endpoint=${endpoint} ` +
        `window_calls=${deltaCalls} window_429s=${deltaRl} ` +
        `ratio=${(deltaRl / deltaCalls * 100).toFixed(0)}% streak_windows=${streak}`,
      );
    } else {
      _rateLimitStreak.delete(endpoint);
    }
  }

  // Publish completed deltas for the stats endpoint BEFORE refreshing the baseline.
  _lastCompletedWindowDeltas = completedDeltas;

  // Refresh baseline for the next window.
  _lastStatsSnapshot = new Map(
    Array.from(googleCallStats.entries()).map(([k, v]) => [k, { ...v }]),
  );
}

setInterval(_runStatsWindow, 5 * 60 * 1000).unref();

// NOTE: globalThis.Response — the bare name resolves to Express's Response here.
async function googleFetch(url: string, init?: RequestInit): Promise<globalThis.Response> {
  let lastErr: unknown = new Error("google fetch failed");
  const stats = statsFor(url);
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), GOOGLE_FETCH_TIMEOUT_MS);
    try {
      stats.calls++;
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      if (res.status === 429) stats.rateLimited++;
      else if (!res.ok) stats.errors++;
      if ((res.status === 429 || res.status >= 500) && attempt === 0) {
        lastErr = new Error(`google upstream ${res.status}`);
        console.error(`[maps] google upstream ${res.status}, retrying: ${url.split("?")[0]}`);
      } else {
        return res;
      }
    } catch (e) {
      // Network failures and aborts/timeouts count as errors too — they are
      // exactly the availability signal the counters exist to surface.
      stats.errors++;
      lastErr = e;
      if (attempt === 1) break;
      console.error(`[maps] google fetch error, retrying: ${url.split("?")[0]}`);
    } finally {
      clearTimeout(timer);
    }
    // Backoff with jitter so synchronized clients don't re-stampede Google.
    await new Promise((r) => setTimeout(r, 300 + Math.random() * 400));
  }
  throw lastErr;
}

// ── TTL cache with in-flight coalescing (#cost-control) ─────────────────────
// Generic short-TTL in-memory cache. Two identical concurrent requests share
// ONE upstream Google call (in-flight map); results are then served from cache
// until the TTL lapses. Failures (throws) are never cached; `null` results are
// only cached when the caller opts in.
class TtlCache<T> {
  private store = new Map<string, { value: T; expiresAt: number }>();
  private inflight = new Map<string, Promise<T>>();
  constructor(
    private ttlMs: number,
    private maxEntries = 2000,
  ) {}

  async getOrFetch(key: string, fetcher: () => Promise<T>, opts?: { cacheNull?: boolean }): Promise<T> {
    const hit = this.store.get(key);
    if (hit && hit.expiresAt > Date.now()) return hit.value;
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const p = (async () => {
      const value = await fetcher();
      if (value !== null || opts?.cacheNull) {
        if (this.store.size >= this.maxEntries) this.sweep();
        // Still full after sweeping live entries? Drop the oldest insertion.
        if (this.store.size >= this.maxEntries) {
          const oldest = this.store.keys().next().value;
          if (oldest !== undefined) this.store.delete(oldest);
        }
        this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
      }
      return value;
    })();
    this.inflight.set(key, p);
    try {
      return await p;
    } finally {
      this.inflight.delete(key);
    }
  }

  sweep(): void {
    const now = Date.now();
    for (const [k, v] of this.store) if (v.expiresAt <= now) this.store.delete(k);
  }

  /** True when `key` would be served without an upstream call — a live cache
   *  entry OR an in-flight coalesced fetch. Lets routes exempt free reads
   *  from paid-call rate limits. */
  isFresh(key: string): boolean {
    const hit = this.store.get(key);
    return (hit !== undefined && hit.expiresAt > Date.now()) || this.inflight.has(key);
  }

  /** @internal test-only */
  _size(): number {
    return this.store.size;
  }

  /** @internal test-only */
  _clear(): void {
    this.store.clear();
    this.inflight.clear();
  }
}

// Cache instances — TTLs per the cost audit. Route responses are NOT cached
// (traffic-dependent); these are all slowly-changing lookups.
export const placesSearchCache = new TtlCache<Awaited<ReturnType<typeof googlePlacesSearch>>>(5 * 60 * 1000);
export const venueDetailsCache = new TtlCache<Awaited<ReturnType<typeof googleVenueDetails>>>(60 * 60 * 1000);
export const reverseGeocodeCache = new TtlCache<{ label: string | null }>(24 * 60 * 60 * 1000);
setInterval(() => {
  placesSearchCache.sweep();
  venueDetailsCache.sweep();
  reverseGeocodeCache.sweep();
}, 10 * 60 * 1000).unref();

/** Cache key helper — normalized text + coarse position bucket. */
function bias(v: number | undefined, decimals: number): string {
  return v === undefined ? "-" : v.toFixed(decimals);
}

// ── Google Places (New) text search ──────────────────────────────────────────

interface GooglePlaceResult {
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  types?: string[];
}

/**
 * Google Places (New) searchText. Returns null when the key is missing,
 * Google rejects the request, or no results match — callers surface an
 * explicit failure/empty state.
 */
async function googlePlacesSearch(
  query: string,
  lat?: number,
  lon?: number,
  limit = 8,
): Promise<Array<{ displayName: string; address: string; lat: number; lon: number; types: string[] }> | null> {
  const key = googleKey();
  if (!key) return null;
  // 5-min cache + coalescing (#cost-control): normalized query, ~1km bias
  // bucket. Null (unavailable/no match) is never cached — transient states
  // must not stick.
  const cacheKey = `${query.trim().toLowerCase()}|${bias(lat, 2)}|${bias(lon, 2)}|${limit}`;
  return placesSearchCache.getOrFetch(cacheKey, () => googlePlacesSearchUncached(query, lat, lon, limit));
}

async function googlePlacesSearchUncached(
  query: string,
  lat?: number,
  lon?: number,
  limit = 8,
): Promise<Array<{ displayName: string; address: string; lat: number; lon: number; types: string[] }> | null> {
  const key = googleKey();
  if (!key) return null;
  try {
    const body: Record<string, unknown> = {
      textQuery: query,
      maxResultCount: Math.min(Math.max(1, limit), 20),
    };
    if (lat !== undefined && lon !== undefined) {
      body.locationBias = {
        circle: { center: { latitude: lat, longitude: lon }, radius: 50000 },
      };
    }
    const r = await googleFetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "places.displayName,places.formattedAddress,places.location,places.types",
      },
      body: JSON.stringify(body),
    });
    if (!r.ok) return null; // key rejected / API disabled / outage
    const data = (await r.json()) as { places?: GooglePlaceResult[] };
    const places = (data.places ?? [])
      .filter(
        (p) =>
          p.displayName?.text &&
          Number.isFinite(p.location?.latitude) &&
          Number.isFinite(p.location?.longitude),
      )
      .map((p) => ({
        displayName: p.displayName!.text!,
        address: p.formattedAddress ?? "",
        lat: p.location!.latitude!,
        lon: p.location!.longitude!,
        types: p.types?.length ? p.types : ["place"],
      }));
    return places.length > 0 ? places : null;
  } catch {
    return null;
  }
}

/**
 * Places autocomplete — Google Places (New) only.
 * Fails explicitly (502) when Google is unavailable rather than silently
 * serving lower-quality results.
 */
// Per-IP rate limits for Google-backed endpoints (protects the paid quota).
//
// All seven rate-limit stores currently share the same 60-second sliding
// window. The window is passed explicitly to rateLimited() at every call site
// so that a future endpoint can adopt a different window without having to
// touch this helper — and so the reader can see the policy at the call site
// rather than hunting for a hidden module-level constant.
const PLACES_WINDOW_MS = 60 * 1000;
const PLACES_MAX_PER_WINDOW = 30;
export const placesRate = new Map<string, number[]>();
/** Maximum number of distinct IPs tracked in any single rate-limit store.
 *  Prevents a spoofed-IP flood from growing the Map without bound. */
export const MAX_RATE_IPS = 10_000;
/**
 * Sliding-window per-IP rate limiter.
 *
 * @param store       The Map<ip, timestamps[]> for this endpoint.
 * @param ip          The caller's IP address (or "unknown").
 * @param maxPerWindow Maximum requests allowed within `windowMs`.
 * @param windowMs    The width of the sliding window in milliseconds.
 * @returns true when the caller is over the limit (request should be rejected).
 *
 * @internal exported for testing
 */
export function rateLimited(store: Map<string, number[]>, ip: string, maxPerWindow: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (store.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= maxPerWindow) {
    store.set(ip, hits);
    return true;
  }
  hits.push(now);
  // Evict the oldest IP before inserting a brand-new entry that would exceed
  // the cap — prevents unbounded growth under a spoofed-IP flood.
  if (!store.has(ip) && store.size >= MAX_RATE_IPS) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(ip, hits);
  return false;
}
function placesRateLimited(ip: string): boolean {
  return rateLimited(placesRate, ip, PLACES_MAX_PER_WINDOW, PLACES_WINDOW_MS);
}
// Billable image proxies — higher ceiling (a results page loads several photos).
const PHOTOS_MAX_PER_WINDOW = 60;
const photosRate = new Map<string, number[]>();
function photosRateLimited(ip: string): boolean {
  return rateLimited(photosRate, ip, PHOTOS_MAX_PER_WINDOW, PLACES_WINDOW_MS);
}
// Directions — same policy as place search (protects paid Google Routes quota).
const DIRECTIONS_MAX_PER_WINDOW = 30;
const directionsRate = new Map<string, number[]>();
function directionsRateLimited(ip: string): boolean {
  return rateLimited(directionsRate, ip, DIRECTIONS_MAX_PER_WINDOW, PLACES_WINDOW_MS);
}
// Snap-to-roads — client snaps every ≥3s while navigating (~20/min).
const SNAP_MAX_PER_WINDOW = 30;
const snapRoadsRate = new Map<string, number[]>();
function snapRoadsRateLimited(ip: string): boolean {
  return rateLimited(snapRoadsRate, ip, SNAP_MAX_PER_WINDOW, PLACES_WINDOW_MS);
}
setInterval(() => {
  const now = Date.now();
  // etaMatrixRate/weatherRate are declared further down; the first sweep runs
  // 10 minutes after startup, long after module evaluation completes.
  //
  // Each store is paired with the exact windowMs that rateLimited() uses for
  // it. Using a shared constant here would evict still-live timestamps early
  // whenever a store adopts a longer window, silently resetting the rate limit
  // before the window closes. If you add a new store or change a window,
  // update this list to match — the store and its window must always stay in sync.
  const stores: Array<[Map<string, number[]>, number]> = [
    [placesRate,     PLACES_WINDOW_MS],
    [photosRate,     PLACES_WINDOW_MS],
    [directionsRate, PLACES_WINDOW_MS],
    [snapRoadsRate,  PLACES_WINDOW_MS],
    [speedLimitRate, PLACES_WINDOW_MS],
    [etaMatrixRate,  PLACES_WINDOW_MS],
    [weatherRate,    PLACES_WINDOW_MS],
  ];
  for (const [store, windowMs] of stores) {
    for (const [ip, hits] of store) {
      const live = hits.filter((t) => now - t < windowMs);
      if (live.length === 0) store.delete(ip);
      else store.set(ip, live);
    }
  }
}, 10 * 60 * 1000).unref();

// ── 3D preview config ────────────────────────────────────────────────────────
// The Photorealistic 3D Tiles stream must be fetched directly by the client
// renderer (CesiumJS in a WebView) — proxying every tile is impractical, so
// this hands the maps key to the app on demand instead of baking it into the
// JS bundle. Same exposure class as the Android native maps key in app.json.
router.get("/maps/3d-config", (_req, res) => {
  // Prefer a dedicated, tiles-only restricted key when one is provisioned —
  // never ideal to hand out the multipurpose server key.
  const key = process.env.GOOGLE_3D_TILES_KEY ?? googleKey();
  if (!key) {
    res.status(502).json({ error: "Maps key not configured" });
    return;
  }
  res.json({ key });
});

// ── Places Autocomplete (New) with session tokens (#google-parity) ──────────
// One token covers a whole typing session and is consumed by the Place
// Details call — that's what makes it billed as a session instead of
// per-keystroke. Manual validation (esbuild — no zod in route files).
router.post("/maps/autocomplete", async (req, res) => {
  if (placesRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many searches, slow down" });
    return;
  }
  const b = req.body as { query?: unknown; lat?: unknown; lon?: unknown; sessionToken?: unknown };
  const query = typeof b.query === "string" ? b.query.trim() : "";
  if (!query) { res.status(400).json({ error: "query required" }); return; }
  const lat = typeof b.lat === "number" && Number.isFinite(b.lat) ? b.lat : undefined;
  const lon = typeof b.lon === "number" && Number.isFinite(b.lon) ? b.lon : undefined;
  const sessionToken =
    typeof b.sessionToken === "string" && b.sessionToken.length > 0 && b.sessionToken.length <= 64
      ? b.sessionToken
      : undefined;
  const key = googleKey();
  if (!key) { res.status(502).json({ error: "place search unavailable" }); return; }
  try {
    const body: Record<string, unknown> = { input: query };
    if (sessionToken) body.sessionToken = sessionToken;
    if (lat !== undefined && lon !== undefined) {
      body.locationBias = { circle: { center: { latitude: lat, longitude: lon }, radius: 50000 } };
    }
    const r = await googleFetch("https://places.googleapis.com/v1/places:autocomplete", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        // Autocomplete (New) REQUIRES a field mask — omitting it is a 400.
        "X-Goog-FieldMask":
          "suggestions.placePrediction.placeId,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.types",
      },
      body: JSON.stringify(body),
    });
    if (!r.ok) { res.status(502).json({ error: "place search unavailable" }); return; }
    const data = (await r.json()) as {
      suggestions?: Array<{
        placePrediction?: {
          placeId?: string;
          structuredFormat?: {
            mainText?: { text?: string };
            secondaryText?: { text?: string };
          };
          types?: string[];
        };
      }>;
    };
    const suggestions = (data.suggestions ?? [])
      .map((s) => s.placePrediction)
      .filter((p) => p?.placeId && p.structuredFormat?.mainText?.text)
      .map((p) => ({
        placeId: p!.placeId!,
        mainText: p!.structuredFormat!.mainText!.text!,
        secondaryText: p!.structuredFormat?.secondaryText?.text ?? "",
        types: p!.types?.length ? p!.types : ["place"],
      }));
    res.json({ suggestions });
  } catch (err) {
    req.log.error({ err }, "autocomplete failed");
    res.status(500).json({ error: "autocomplete failed" });
  }
});

// Place Details by id — consumes the autocomplete session token (correct
// entrances, exact coordinates). Fields kept minimal to stay in the cheap SKU.
router.post("/maps/place-details", async (req, res) => {
  if (placesRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many searches, slow down" });
    return;
  }
  const b = req.body as { placeId?: unknown; sessionToken?: unknown };
  const placeId = typeof b.placeId === "string" && /^[A-Za-z0-9_-]{10,300}$/.test(b.placeId) ? b.placeId : "";
  if (!placeId) { res.status(400).json({ error: "placeId required" }); return; }
  const sessionToken =
    typeof b.sessionToken === "string" && b.sessionToken.length > 0 && b.sessionToken.length <= 64
      ? b.sessionToken
      : undefined;
  const key = googleKey();
  if (!key) { res.status(502).json({ error: "place details unavailable" }); return; }
  try {
    const url =
      `https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}` +
      (sessionToken ? `?sessionToken=${encodeURIComponent(sessionToken)}` : "");
    const r = await googleFetch(url, {
      headers: {
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "displayName,formattedAddress,location,types",
      },
    });
    if (!r.ok) { res.status(502).json({ error: "place details unavailable" }); return; }
    const p = (await r.json()) as GooglePlaceResult;
    if (!p.displayName?.text || !Number.isFinite(p.location?.latitude) || !Number.isFinite(p.location?.longitude)) {
      res.status(404).json({ error: "place not found" });
      return;
    }
    res.json({
      displayName: p.displayName.text,
      address: p.formattedAddress ?? "",
      lat: p.location!.latitude!,
      lon: p.location!.longitude!,
      types: p.types?.length ? p.types : ["place"],
    });
  } catch (err) {
    req.log.error({ err }, "place details failed");
    res.status(500).json({ error: "place details failed" });
  }
});

router.post("/maps/places", async (req, res) => {
  if (placesRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many searches, slow down" });
    return;
  }
  const parsed = SearchPlacesBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { query, lat, lon } = parsed.data;
  // limit is an optional extension not in the schema — extract manually
  const body = req.body as { limit?: unknown };
  const limit = typeof body.limit === "number" ? Math.min(Math.max(1, body.limit), 20) : 8;

  try {
    const googlePlaces = await googlePlacesSearch(query, lat, lon, limit);
    if (googlePlaces === null) {
      // Distinguish "Google unavailable" (config/outage) from "no matches".
      if (!googleKey()) {
        res.status(502).json({ error: "place search unavailable" });
        return;
      }
      res.json({ places: [] });
      return;
    }
    res.json({ places: googlePlaces });
  } catch (err) {
    req.log.error({ err }, "places search failed");
    res.status(500).json({ error: "places search failed" });
  }
});

// ── Karen's AI Restaurant Picks ──────────────────────────────────────────────

/**
 * POST /api/maps/restaurant-picks
 * Fetches nearby restaurants via Google Places, then asks OpenAI (Karen's voice)
 * to pick the top 3 with a short snarky reason for each.
 * Body: { lat: number; lon: number; rageLevel?: number }
 * Response: { picks: Array<{ place: PlaceResult; reason: string }> }
 */
router.post("/maps/restaurant-picks", requireAuth, async (req, res) => {
  const { lat, lon, rageLevel = 2 } = req.body as {
    lat?: unknown;
    lon?: unknown;
    rageLevel?: unknown;
  };
  if (typeof lat !== "number" || typeof lon !== "number") {
    res.status(400).json({ error: "lat and lon required" });
    return;
  }

  try {
    // Fetch up to 20 nearby restaurants
    const places = (await googlePlacesSearch("restaurant", lat, lon, 20)) ?? [];

    if (places.length === 0) {
      res.json({ picks: [] });
      return;
    }

    // Build a numbered list for the AI
    const placeList = places
      .slice(0, 20)
      .map((p, i) => `${i + 1}. ${p.displayName}${p.address ? ` (${p.address})` : ""}`)
      .join("\n");

    const vulgarity = Number(rageLevel) === 1
      ? "Keep it PG-13 — no actual profanity, just contempt and sarcasm."
      : Number(rageLevel) === 3
        ? "Full unhinged profanity is expected and required. Go nuclear."
        : "Heavy swearing is fine — damn, shit, ass. No f-word at this level.";

    const systemMsg = `You are "Road Rage", an extremely competent but permanently furious GPS navigator. You are an angry stand-up comedian trapped in the passenger seat. You ALWAYS actually help — your picks are real recommendations — but you deliver them with insults, mockery, and theatrical exasperation. ${vulgarity} Never break character. Never apologize. The user opted into this experience.`;

    const userMsg = `Here are nearby restaurants. Pick exactly the top 3 you'd actually recommend (based on name/type — consider variety: don't pick three pizza places). For each, write ONE short, punchy sentence (Karen-style) explaining why you recommend it. Be specific to the restaurant name.

Restaurants:
${placeList}

Reply with ONLY valid JSON in this exact shape — no markdown, no extra text:
{"picks":[{"index":1,"reason":"..."},{"index":2,"reason":"..."},{"index":3,"reason":"..."}]}

"index" is the 1-based number from the list above.`;

    const { openai } = await import("@workspace/integrations-openai-ai-server");
    const completion = await openai.chat.completions.create({
      model: "gpt-5.4-mini",
      temperature: 0.9,
      max_completion_tokens: 300,
      messages: [
        { role: "system", content: systemMsg },
        { role: "user", content: userMsg },
      ],
    });

    const raw = completion.choices[0]?.message?.content?.trim() ?? "";
    let aiParsed: { picks?: Array<{ index: number; reason: string }> } = { picks: [] };
    try {
      aiParsed = JSON.parse(raw);
    } catch {
      // Try extracting JSON from markdown code block
      const match = raw.match(/\{[\s\S]*\}/);
      aiParsed = match ? JSON.parse(match[0]) : { picks: [] };
    }

    const result = (aiParsed.picks ?? [])
      .filter((p) => typeof p.index === "number" && p.index >= 1 && p.index <= places.length)
      .slice(0, 3)
      .map((p) => ({
        place: places[p.index - 1]!,
        reason: p.reason,
      }));

    res.json({ picks: result });
  } catch (err) {
    req.log.error({ err }, "restaurant-picks failed");
    res.status(500).json({ error: "restaurant picks failed" });
  }
});

// ── Speed-limit in-memory cache ──────────────────────────────────────────────
// Two-level lookup:
//   1. coordKey (rounded lat/lon) → placeId   (so we can skip the API call)
//   2. placeId → { speedLimitMph, expiresAt }  (the actual cached result)
// TTL is 5 minutes.  A simple Map is fine — no extra infrastructure needed.

const SPEED_LIMIT_TTL_MS = 5 * 60 * 1000; // 5 minutes
/** Maximum entries in each speed-limit cache Map — prevents unbounded growth
 *  under a rotating-coordinate flood.  Oldest entry is dropped on overflow. */
export const MAX_SPEED_LIMIT_ENTRIES = 5_000;

interface SpeedLimitCacheEntry {
  speedLimitMph: number | null;
  expiresAt: number;
}

/** @internal exported for testing only */
export const speedLimitByPlaceId = new Map<string, SpeedLimitCacheEntry>();
/** @internal exported for testing only */
export const coordToPlaceId = new Map<string, string>();

/**
 * Bounded write to speedLimitByPlaceId — evicts the oldest insertion when the
 * map is already at MAX_SPEED_LIMIT_ENTRIES so the size never exceeds the cap.
 * Exported so tests can drive the real eviction path without duplicating it.
 */
export function writeSpeedLimitByPlaceId(placeId: string, entry: SpeedLimitCacheEntry): void {
  if (!speedLimitByPlaceId.has(placeId) && speedLimitByPlaceId.size >= MAX_SPEED_LIMIT_ENTRIES) {
    const oldest = speedLimitByPlaceId.keys().next().value;
    if (oldest !== undefined) speedLimitByPlaceId.delete(oldest);
  }
  speedLimitByPlaceId.set(placeId, entry);
}

/**
 * Bounded write to coordToPlaceId — evicts the oldest insertion when the map
 * is already at MAX_SPEED_LIMIT_ENTRIES.
 * Exported so tests can drive the real eviction path without duplicating it.
 */
export function writeCoordToPlaceId(cKey: string, placeId: string): void {
  if (!coordToPlaceId.has(cKey) && coordToPlaceId.size >= MAX_SPEED_LIMIT_ENTRIES) {
    const oldest = coordToPlaceId.keys().next().value;
    if (oldest !== undefined) coordToPlaceId.delete(oldest);
  }
  coordToPlaceId.set(cKey, placeId);
}

// Periodic eviction — sweep both maps every 10 minutes and delete entries whose
// TTL has expired.  Prevents unbounded growth during long server sessions.
/** @internal exported so unit tests can invoke the sweep directly (same pattern as _runStatsWindow). */
export function _sweepSpeedLimitCaches(): void {
  const now = Date.now();
  const deadPlaceIds = new Set<string>();

  for (const [placeId, entry] of speedLimitByPlaceId) {
    if (entry.expiresAt <= now) {
      speedLimitByPlaceId.delete(placeId);
      deadPlaceIds.add(placeId);
    }
  }

  // Also prune coord→placeId mappings that pointed at now-evicted entries.
  for (const [cKey, placeId] of coordToPlaceId) {
    if (deadPlaceIds.has(placeId) || !speedLimitByPlaceId.has(placeId)) {
      coordToPlaceId.delete(cKey);
    }
  }
}

// .unref() so the timer doesn't keep the process alive
setInterval(_sweepSpeedLimitCaches, 10 * 60 * 1000).unref();

/** Round a coordinate to 4 decimal places (~11 m precision) for cache keying. */
function coordKey(lat: number, lon: number): string {
  return `${lat.toFixed(4)},${lon.toFixed(4)}`;
}

// Miss-coalescing (#cost-control): concurrent misses on the same coord bucket
// share ONE Roads API call instead of stampeding Google.
const speedLimitInflight = new Map<string, Promise<number | null>>();

// Per-IP limit: the client polls every 30s (~2/min) plus snap piggybacks —
// 20/min is far above legitimate use and still stops anonymous hammering.
const SPEED_LIMIT_MAX_PER_WINDOW = 20;
const speedLimitRate = new Map<string, number[]>();

/** Speed limit for a GPS position — returns null gracefully if key is unavailable. */
router.get("/maps/speed-limit", async (req, res) => {
  if (rateLimited(speedLimitRate, req.ip ?? "unknown", SPEED_LIMIT_MAX_PER_WINDOW, PLACES_WINDOW_MS)) {
    res.status(429).json({ error: "Too many requests, slow down" });
    return;
  }
  const lat = parseFloat(String(req.query.lat ?? "0"));
  const lon = parseFloat(String(req.query.lon ?? "0"));
  if (!lat || !lon) {
    res.status(400).json({ error: "lat/lon required" });
    return;
  }

  // ── Cache check ─────────────────────────────────────────────────────────────
  const cKey = coordKey(lat, lon);
  const cachedPlaceId = coordToPlaceId.get(cKey);
  if (cachedPlaceId !== undefined) {
    const entry = speedLimitByPlaceId.get(cachedPlaceId);
    if (entry && entry.expiresAt > Date.now()) {
      res.json({ speedLimitMph: entry.speedLimitMph });
      return;
    }
  }
  const inflight = speedLimitInflight.get(cKey);
  if (inflight) {
    res.json({ speedLimitMph: await inflight.catch(() => null) });
    return;
  }

  // Miss — do the Roads call inside a shared in-flight promise so concurrent
  // requests for the same coord bucket coalesce into one Google call.
  const lookup = (async (): Promise<number | null> => {
    const key = googleKey();
    if (!key) return null;
    const r = await googleFetch(
      `https://roads.googleapis.com/v1/speedLimits?path=${lat},${lon}&key=${key}`,
    );
    // Graceful degradation — speed limit is non-critical
    if (!r.ok) return null;
    const data = (await r.json()) as {
      speedLimits?: Array<{ placeId?: string; speedLimit: number; units: string }>;
    };
    const limit = data.speedLimits?.[0];
    if (!limit) return null;
    const mph =
      limit.units === "MPH"
        ? limit.speedLimit
        : Math.round(limit.speedLimit / 1.60934);

    // ── Populate cache ────────────────────────────────────────────────────────
    const placeId = limit.placeId ?? cKey; // fall back to coord key if Roads API omits placeId
    const entry: SpeedLimitCacheEntry = { speedLimitMph: mph, expiresAt: Date.now() + SPEED_LIMIT_TTL_MS };
    writeSpeedLimitByPlaceId(placeId, entry);
    writeCoordToPlaceId(cKey, placeId);
    return mph;
  })();
  speedLimitInflight.set(cKey, lookup);
  try {
    res.json({ speedLimitMph: await lookup });
  } catch {
    res.json({ speedLimitMph: null });
  } finally {
    speedLimitInflight.delete(cKey);
  }
});

// ── Snap-to-roads (#google-parity) ───────────────────────────────────────────
// Batches recent GPS fixes through Roads API snapToRoads so the client puck
// rides ON the road, and returns the speed limit of the snapped segment
// (documented best practice — more accurate than a raw point lookup).
// Manual validation only — esbuild bundling means no zod in route files.
router.post("/maps/snap-roads", async (req, res) => {
  // Both upstream Roads calls are billable — never expose them unthrottled.
  // The client snaps at most every 3s (~20/min), so 30/min per IP is roomy.
  if (snapRoadsRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many snap requests, slow down" });
    return;
  }
  const body = req.body as { points?: Array<{ lat?: unknown; lon?: unknown }> };
  const raw = Array.isArray(body?.points) ? body.points : [];
  const points = raw
    .filter(
      (p) =>
        typeof p?.lat === "number" && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90 &&
        typeof p?.lon === "number" && Number.isFinite(p.lon) && Math.abs(p.lon) <= 180,
    )
    .slice(-100) as Array<{ lat: number; lon: number }>; // Roads API caps at 100 points
  if (points.length === 0) {
    res.status(400).json({ error: "points required" });
    return;
  }
  try {
    const key = googleKey();
    if (!key) { res.json({ snapped: null, speedLimitMph: null }); return; }
    const path = points.map((p) => `${p.lat},${p.lon}`).join("|");
    const r = await googleFetch(
      `https://roads.googleapis.com/v1/snapToRoads?path=${encodeURIComponent(path)}&interpolate=false&key=${key}`,
    );
    if (!r.ok) { res.json({ snapped: null, speedLimitMph: null }); return; }
    const data = (await r.json()) as {
      snappedPoints?: Array<{
        location?: { latitude?: number; longitude?: number };
        originalIndex?: number;
        placeId?: string;
      }>;
    };
    // The puck wants the snap of the NEWEST fix — highest originalIndex.
    const last = (data.snappedPoints ?? [])
      .filter((p) => p.location?.latitude != null && p.location?.longitude != null)
      .sort((a, b) => (b.originalIndex ?? -1) - (a.originalIndex ?? -1))[0];
    if (!last) { res.json({ snapped: null, speedLimitMph: null }); return; }

    // Segment speed limit by placeId, via the shared 5-min cache.
    let speedLimitMph: number | null = null;
    if (last.placeId) {
      const cached = speedLimitByPlaceId.get(last.placeId);
      if (cached && cached.expiresAt > Date.now()) {
        speedLimitMph = cached.speedLimitMph;
      } else {
        try {
          const sr = await googleFetch(
            `https://roads.googleapis.com/v1/speedLimits?placeId=${encodeURIComponent(last.placeId)}&key=${key}`,
          );
          if (sr.ok) {
            const sd = (await sr.json()) as {
              speedLimits?: Array<{ speedLimit: number; units: string }>;
            };
            const lim = sd.speedLimits?.[0];
            if (lim) {
              speedLimitMph = lim.units === "MPH" ? lim.speedLimit : Math.round(lim.speedLimit / 1.60934);
            }
            // Cache nulls too — a road with no data shouldn't be re-queried every snap.
            writeSpeedLimitByPlaceId(last.placeId, {
              speedLimitMph,
              expiresAt: Date.now() + SPEED_LIMIT_TTL_MS,
            });
          }
        } catch { /* speed limit is non-critical */ }
      }
    }

    res.json({
      snapped: { lat: last.location!.latitude!, lon: last.location!.longitude! },
      speedLimitMph,
    });
  } catch {
    // Snap is a polish layer — the client always has the raw GPS fix.
    res.json({ snapped: null, speedLimitMph: null });
  }
});

// ── OSRM helper — turns maneuver object into a human-readable instruction ──────
function osrmInstruction(type: string, modifier: string | undefined, name: string): string {
  const road = name && name !== "" ? ` on ${name}` : "";
  switch (type) {
    case "depart": return `Head${road}`;
    case "arrive": return "Arrive at destination";
    case "turn": {
      const dir = modifier === "left" ? "left" : modifier === "right" ? "right"
        : modifier === "slight left" ? "slight left" : modifier === "slight right" ? "slight right"
        : modifier === "sharp left" ? "sharp left" : modifier === "sharp right" ? "sharp right"
        : "straight";
      return `Turn ${dir}${road}`;
    }
    case "new name": return `Continue${road}`;
    case "merge": return `Merge${road}`;
    case "fork": return modifier?.includes("left") ? `Keep left${road}` : `Keep right${road}`;
    case "off ramp": return modifier?.includes("left") ? `Take exit left${road}` : `Take exit right${road}`;
    case "on ramp": return `Take ramp${road}`;
    case "end of road": return modifier?.includes("left") ? `Turn left${road}` : `Turn right${road}`;
    case "continue": return `Continue${road}`;
    case "roundabout":
    case "rotary": return `Enter roundabout${road}`;
    case "roundabout turn": return `At roundabout turn${modifier ? " " + modifier : ""}${road}`;
    case "notification": return `Continue${road}`;
    default: return `Continue${road}`;
  }
}

// ── Google Routes API (traffic-aware directions) ──────────────────────────────

type LaneOut = { indications: string[]; isRecommended: boolean };
/** Compact transit info passed through for TRANSIT steps. */
type TransitOut = {
  lineName: string;
  lineShortName?: string;
  vehicleType: string; // e.g. "BUS", "SUBWAY", "TRAIN"
  headsign?: string;
  departureStop?: string;
  arrivalStop?: string;
  stopCount?: number;
  color?: string;
  /** Localized scheduled departure time at the boarding stop, e.g. "3:42 PM". */
  departureTimeText?: string;
  /** RFC3339 scheduled departure instant at the boarding stop. */
  departureTime?: string;
  /** Localized scheduled arrival time at the exit stop, e.g. "4:10 PM". */
  arrivalTimeText?: string;
  /** Seconds between departures when the line runs on a headway. */
  headwaySeconds?: number;
};
type RouteOut = {
  coords: [number, number][];
  distanceMeters: number;
  durationSeconds: number;
  durationInTrafficSeconds?: number;
  summary: string;
  arrivalSide?: "left" | "right" | null;
  steps: Array<{ instruction: string; distanceMeters: number; durationSeconds: number; lat: number; lon: number; maneuver: string; lanes?: LaneOut[]; transit?: TransitOut }>;
  /** Live congestion bands over `coords` index ranges (#google-parity).
   *  `start`/`end` are indices into `coords`; speed is Google's enum. */
  trafficIntervals?: Array<{ start: number; end: number; speed: "SLOW" | "TRAFFIC_JAM" }>;
  /** Human-readable estimated toll total, e.g. "$8.50" (#google-parity). */
  tollText?: string;
  /** Set when Google labels this route FUEL_EFFICIENT (#power-features). */
  ecoFriendly?: boolean;
};

/** Google Routes maneuver enum → the lowercase strings the mobile HUD matches on. */
export const GOOGLE_MANEUVER_MAP: Record<string, string> = {
  TURN_LEFT: "left",
  TURN_RIGHT: "right",
  // Hyphenated — the mobile HUD's arrowDir() matches "slight-left" etc.
  TURN_SLIGHT_LEFT: "slight-left",
  TURN_SLIGHT_RIGHT: "slight-right",
  TURN_SHARP_LEFT: "sharp-left",
  TURN_SHARP_RIGHT: "sharp-right",
  UTURN_LEFT: "uturn",
  UTURN_RIGHT: "uturn",
  MERGE: "merge",
  RAMP_LEFT: "ramp-left",
  RAMP_RIGHT: "ramp-right",
  FORK_LEFT: "fork-left",
  FORK_RIGHT: "fork-right",
  ROUNDABOUT_LEFT: "roundabout",
  ROUNDABOUT_RIGHT: "roundabout",
  STRAIGHT: "straight",
  NAME_CHANGE: "straight",
  FERRY: "straight",
  FERRY_TRAIN: "straight",
  DEPART: "depart",
  DESTINATION: "arrive",
  DESTINATION_LEFT: "arrive",
  DESTINATION_RIGHT: "arrive",
};

/**
 * User-facing transit time text from Google Routes transitDetails.
 * Prefers localizedValues (LocalizedText `{ text }`, tolerating a plain
 * string), then falls back to formatting the RFC3339 stopDetails timestamp
 * in the step's timezone. Returns undefined when neither is usable.
 */
export function transitTimeText(
  localized: { time?: { text?: string } | string; timeZone?: string } | undefined,
  rfc3339: string | undefined,
): string | undefined {
  const t = localized?.time;
  if (typeof t === "string" && t.trim()) return t.trim();
  if (t && typeof t === "object" && typeof t.text === "string" && t.text.trim()) {
    return t.text.trim();
  }
  if (rfc3339) {
    const d = new Date(rfc3339);
    if (!Number.isNaN(d.getTime())) {
      try {
        return new Intl.DateTimeFormat("en-US", {
          hour: "numeric",
          minute: "2-digit",
          ...(localized?.timeZone ? { timeZone: localized.timeZone } : {}),
        }).format(d);
      } catch {
        // Unknown timeZone id — fall back to UTC formatting.
        return new Intl.DateTimeFormat("en-US", {
          hour: "numeric",
          minute: "2-digit",
          timeZone: "UTC",
        }).format(d);
      }
    }
  }
  return undefined;
}

/** A timestamp is useful to clients only when it represents a real instant. */
function isValidRfc3339(timestamp: string | undefined): timestamp is string {
  return typeof timestamp === "string" && Number.isFinite(Date.parse(timestamp));
}

/** Google duration strings look like "1234s". */
function parseGoogleDuration(d: string | undefined): number | null {
  if (!d) return null;
  const n = parseFloat(d);
  return Number.isFinite(n) ? Math.round(n) : null;
}

/**
 * Which side of the road the destination is on, from the final approach
 * bearing. Cross product of the last route segment vs the vector to the true
 * destination point: positive z → left, negative → right. Null when the
 * destination sits basically on the route line (offset < ~15 m) or the
 * geometry is too short to tell.
 */
function computeArrivalSide(
  coords: [number, number][],
  destLat: number,
  destLon: number,
): "left" | "right" | null {
  if (coords.length < 2) return null;
  const [aLat, aLon] = coords[coords.length - 2]!;
  const [bLat, bLon] = coords[coords.length - 1]!;
  const cosLat = Math.cos((bLat * Math.PI) / 180);
  // Local flat-earth meters
  const hx = (bLon - aLon) * cosLat * 111_320;
  const hy = (bLat - aLat) * 111_320;
  const dx = (destLon - bLon) * cosLat * 111_320;
  const dy = (destLat - bLat) * 111_320;
  const headingLen = Math.hypot(hx, hy);
  const offset = Math.hypot(dx, dy);
  if (headingLen < 1 || offset < 15) return null;
  const cross = hx * dy - hy * dx;
  // Require a meaningful lateral component, not a dead-ahead point
  if (Math.abs(cross) / headingLen < 8) return null;
  return cross > 0 ? "left" : "right";
}

interface GoogleRouteStep {
  distanceMeters?: number;
  staticDuration?: string;
  startLocation?: { latLng?: { latitude?: number; longitude?: number } };
  navigationInstruction?: { maneuver?: string; instructions?: string };
  travelMode?: string;
  transitDetails?: {
    stopDetails?: {
      arrivalStop?: { name?: string };
      departureStop?: { name?: string };
      // RFC3339 timestamps, e.g. "2026-08-13T15:42:00Z"
      arrivalTime?: string;
      departureTime?: string;
    };
    headsign?: string;
    headway?: string; // e.g. "600s"
    stopCount?: number;
    localizedValues?: {
      // LocalizedTime: `time` is documented as LocalizedText ({ text }), but be
      // tolerant of a plain string too; `timeZone` is an IANA zone id.
      departureTime?: { time?: { text?: string } | string; timeZone?: string };
      arrivalTime?: { time?: { text?: string } | string; timeZone?: string };
    };
    transitLine?: {
      name?: string;
      nameShort?: string;
      color?: string;
      vehicle?: { type?: string };
    };
  };
}
interface GoogleRoute {
  duration?: string;        // traffic-aware for DRIVE
  staticDuration?: string;  // typical, no live traffic
  distanceMeters?: number;
  description?: string;
  polyline?: { encodedPolyline?: string };
  legs?: Array<{ steps?: GoogleRouteStep[] }>;
  travelAdvisory?: {
    // TRAFFIC_ON_POLYLINE extra computation — congestion bands keyed to
    // polyline point indices (#google-parity).
    speedReadingIntervals?: Array<{
      startPolylinePointIndex?: number;
      endPolylinePointIndex?: number;
      speed?: string; // "NORMAL" | "SLOW" | "TRAFFIC_JAM"
    }>;
    // TOLLS extra computation — estimated price for the route.
    tollInfo?: {
      estimatedPrice?: Array<{ currencyCode?: string; units?: string; nanos?: number }>;
    };
  };
  // Present when requestedReferenceRoutes is used (#power-features).
  routeLabels?: string[];
}

/**
 * Traffic-aware directions via Google Routes API. Returns null when the key is
 * missing or the API errors — caller falls back to OSRM (no traffic, but the
 * driver still gets a route).
 */
async function googleComputeRoutes(
  fromLat: number, fromLon: number, toLat: number, toLon: number,
  mode: "driving" | "walking" | "bicycling" | "transit", wantAlternatives: boolean,
  waypoints: Array<{ lat: number; lon: number }> = [],
  // Direction of travel in degrees [0,360) — mid-trip reroutes pass it so
  // Google returns a route that continues forward instead of a U-turn back
  // into the street the driver just missed (#city-precision).
  heading?: number,
  // Route preferences (#power-features): driver-chosen avoids plus an optional
  // fuel-efficient reference route (returned as a labeled extra alternative).
  prefs?: { avoidTolls?: boolean; avoidHighways?: boolean; eco?: boolean },
): Promise<RouteOut[] | null> {
  const key = googleKey();
  if (!key) return null;
  // Google Routes: computeAlternativeRoutes is incompatible with intermediates.
  // When waypoints are present, force a single route regardless of the request.
  const alternatives = wantAlternatives && waypoints.length === 0;
  try {
    const r = await googleFetch("https://routes.googleapis.com/directions/v2:computeRoutes", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": [
          "routes.duration",
          "routes.staticDuration",
          "routes.distanceMeters",
          "routes.description",
          "routes.polyline.encodedPolyline",
          "routes.legs.steps.distanceMeters",
          "routes.legs.steps.staticDuration",
          "routes.legs.steps.startLocation",
          "routes.legs.steps.navigationInstruction",
          // Transit-only fields — ignored by Google for other travel modes.
          ...(mode === "transit"
            ? ["routes.legs.steps.travelMode", "routes.legs.steps.transitDetails"]
            : []),
          // Driving-only: live congestion bands + toll estimate (#google-parity).
          ...(mode === "driving"
            ? ["routes.travelAdvisory.speedReadingIntervals", "routes.travelAdvisory.tollInfo"]
            : []),
          // Eco routing (#power-features): labels identify the FUEL_EFFICIENT route.
          ...(mode === "driving" && prefs?.eco ? ["routes.routeLabels"] : []),
        ].join(","),
      },
      body: JSON.stringify({
        origin: {
          location: {
            latLng: { latitude: fromLat, longitude: fromLon },
            // Heading only makes sense for vehicles in motion (#city-precision).
            ...(mode === "driving" && heading !== undefined
              // % 360 guards the rounding edge: 359.6 rounds to 360, which is
              // outside Google's accepted [0,360) heading range.
              ? { heading: Math.round(heading) % 360 }
              : {}),
          },
        },
        destination: { location: { latLng: { latitude: toLat, longitude: toLon } } },
        // Multi-stop: each waypoint becomes an intermediate the route passes through.
        ...(waypoints.length
          ? {
              intermediates: waypoints.map((w) => ({
                location: { latLng: { latitude: w.lat, longitude: w.lon } },
              })),
            }
          : {}),
        travelMode:
          mode === "walking" ? "WALK"
          : mode === "bicycling" ? "BICYCLE"
          : mode === "transit" ? "TRANSIT"
          : "DRIVE",
        // TRAFFIC_AWARE_OPTIMAL is required for TRAFFIC_ON_POLYLINE and gives
        // the best live-traffic routing; only valid for DRIVE (#google-parity).
        ...(mode === "driving"
          ? {
              routingPreference: "TRAFFIC_AWARE_OPTIMAL",
              extraComputations: ["TRAFFIC_ON_POLYLINE", "TOLLS"],
              polylineQuality: "HIGH_QUALITY",
            }
          : {}),
        // Route preferences (#power-features): driver-chosen avoids. Only
        // meaningful for DRIVE; harmless empty object is omitted entirely.
        ...(mode === "driving" && (prefs?.avoidTolls || prefs?.avoidHighways)
          ? {
              routeModifiers: {
                ...(prefs.avoidTolls ? { avoidTolls: true } : {}),
                ...(prefs.avoidHighways ? { avoidHighways: true } : {}),
              },
            }
          : {}),
        // Eco routing (#power-features): ask for a FUEL_EFFICIENT reference
        // route alongside the default. Requires an engine type; GASOLINE is
        // the sane default for a consumer nav app. TRAFFIC_AWARE_OPTIMAL is
        // already set for driving, which reference routes require.
        ...(mode === "driving" && prefs?.eco
          ? {
              requestedReferenceRoutes: ["FUEL_EFFICIENT"],
              routeModifiers: {
                ...(prefs.avoidTolls ? { avoidTolls: true } : {}),
                ...(prefs.avoidHighways ? { avoidHighways: true } : {}),
                vehicleInfo: { emissionType: "GASOLINE" },
              },
            }
          : {}),
        // Google Routes does not support alternatives for TRANSIT
        computeAlternativeRoutes: mode === "transit" ? false : alternatives,
        units: "IMPERIAL",
      }),
    });
    if (!r.ok) return null;
    const data = (await r.json()) as { routes?: GoogleRoute[] };
    if (!data.routes?.length) return null;

    const out: RouteOut[] = [];
    for (const route of data.routes) {
      const encoded = route.polyline?.encodedPolyline;
      const staticSecs = parseGoogleDuration(route.staticDuration);
      const trafficSecs = parseGoogleDuration(route.duration);
      if (!encoded || typeof route.distanceMeters !== "number" || (staticSecs === null && trafficSecs === null)) continue;
      const coords = decodePolyline(encoded);
      if (coords.length < 2) continue;

      const steps: RouteOut["steps"] = [];
      for (const leg of route.legs ?? []) {
        for (const s of leg.steps ?? []) {
          const lat = s.startLocation?.latLng?.latitude;
          const lon = s.startLocation?.latLng?.longitude;
          if (typeof lat !== "number" || typeof lon !== "number") continue;
          const gm = s.navigationInstruction?.maneuver ?? "";
          // Pass real transit details through so the app can show line names
          // and boarding/exit stops instead of a generic turn arrow.
          let transit: TransitOut | undefined;
          const td = s.transitDetails;
          const line = td?.transitLine;
          if (td && (line?.name || line?.nameShort)) {
            transit = {
              lineName: line?.name ?? line?.nameShort ?? "",
              ...(line?.nameShort ? { lineShortName: line.nameShort } : {}),
              vehicleType: line?.vehicle?.type ?? "TRANSIT",
              ...(td.headsign ? { headsign: td.headsign } : {}),
              ...(td.stopDetails?.departureStop?.name
                ? { departureStop: td.stopDetails.departureStop.name }
                : {}),
              ...(td.stopDetails?.arrivalStop?.name
                ? { arrivalStop: td.stopDetails.arrivalStop.name }
                : {}),
              ...(typeof td.stopCount === "number" ? { stopCount: td.stopCount } : {}),
              ...(line?.color ? { color: line.color } : {}),
              ...((() => {
                const dep = transitTimeText(
                  td.localizedValues?.departureTime,
                  td.stopDetails?.departureTime,
                );
                const arr = transitTimeText(
                  td.localizedValues?.arrivalTime,
                  td.stopDetails?.arrivalTime,
                );
                return {
                  ...(dep ? { departureTimeText: dep } : {}),
                  ...(isValidRfc3339(td.stopDetails?.departureTime)
                    ? { departureTime: td.stopDetails.departureTime }
                    : {}),
                  ...(arr ? { arrivalTimeText: arr } : {}),
                };
              })()),
              ...(parseGoogleDuration(td.headway) !== null
                ? { headwaySeconds: parseGoogleDuration(td.headway)! }
                : {}),
            };
          }
          steps.push({
            instruction: s.navigationInstruction?.instructions || "Continue",
            distanceMeters: Math.round(s.distanceMeters ?? 0),
            durationSeconds: parseGoogleDuration(s.staticDuration) ?? 0,
            lat,
            lon,
            maneuver: transit ? "transit" : (GOOGLE_MANEUVER_MAP[gm] ?? "straight"),
            ...(transit ? { transit } : {}),
          });
        }
      }

      // Congestion bands (#google-parity): only SLOW/TRAFFIC_JAM are worth
      // shipping — NORMAL segments are drawn in the base route color anyway.
      // Indices are clamped into coords range; malformed intervals dropped.
      const trafficIntervals: NonNullable<RouteOut["trafficIntervals"]> = [];
      for (const iv of route.travelAdvisory?.speedReadingIntervals ?? []) {
        if (iv.speed !== "SLOW" && iv.speed !== "TRAFFIC_JAM") continue;
        const start = Math.max(0, Math.floor(iv.startPolylinePointIndex ?? 0));
        const end = Math.min(coords.length - 1, Math.floor(iv.endPolylinePointIndex ?? -1));
        if (end <= start) continue;
        trafficIntervals.push({ start, end, speed: iv.speed });
      }

      // Toll estimate (#google-parity): sum estimatedPrice entries per
      // currency; speak only when a single currency is present (mixed-currency
      // routes are vanishingly rare and a wrong sum is worse than silence).
      let tollText: string | undefined;
      const prices = route.travelAdvisory?.tollInfo?.estimatedPrice ?? [];
      if (prices.length) {
        const currencies = new Set(prices.map((p) => p.currencyCode ?? ""));
        const cur = prices[0]?.currencyCode;
        if (currencies.size === 1 && cur) {
          const total = prices.reduce(
            (sum, p) => sum + (parseInt(p.units ?? "0", 10) || 0) + (p.nanos ?? 0) / 1e9,
            0,
          );
          if (total > 0) {
            try {
              tollText = new Intl.NumberFormat("en-US", { style: "currency", currency: cur }).format(total);
            } catch {
              tollText = `${total.toFixed(2)} ${cur}`;
            }
          }
        }
      }

      out.push({
        coords,
        distanceMeters: Math.round(route.distanceMeters),
        durationSeconds: staticSecs ?? trafficSecs!,
        // For DRIVE, `duration` includes live traffic; for WALK it equals static.
        durationInTrafficSeconds: trafficSecs ?? staticSecs!,
        summary: route.description ?? "",
        arrivalSide: computeArrivalSide(coords, toLat, toLon),
        steps,
        ...(trafficIntervals.length ? { trafficIntervals } : {}),
        ...(tollText ? { tollText } : {}),
        ...(route.routeLabels?.includes("FUEL_EFFICIENT") ? { ecoFriendly: true } : {}),
      });
    }
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/** Driving or walking directions — Google Routes (traffic-aware) with OSRM fallback. */
router.post("/maps/directions", async (req, res) => {
  const body = req.body as {
    fromLat?: unknown; fromLon?: unknown; toLat?: unknown; toLon?: unknown; alternatives?: unknown; mode?: unknown; waypoints?: unknown; heading?: unknown;
    avoidTolls?: unknown; avoidHighways?: unknown; eco?: unknown;
  };
  const parsed = GetDirectionsBody.safeParse(body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const { fromLat, fromLon, toLat, toLon } = parsed.data;

  // `waypoints` is an optional extension not in the zod schema (this file cannot
  // import zod — esbuild bundling breaks). Validate manually: up to 5 stops,
  // each { lat, lon } (matching the fromLat/fromLon body style) with finite
  // coordinates in range.
  let waypoints: Array<{ lat: number; lon: number }> = [];
  if (body.waypoints !== undefined) {
    if (!Array.isArray(body.waypoints)) {
      res.status(400).json({ error: "waypoints must be an array" });
      return;
    }
    if (body.waypoints.length > 5) {
      res.status(400).json({ error: "waypoints supports at most 5 stops" });
      return;
    }
    const cleaned: Array<{ lat: number; lon: number }> = [];
    for (const wp of body.waypoints) {
      if (typeof wp !== "object" || wp === null) {
        res.status(400).json({ error: "each waypoint must be { lat, lon } with valid coordinates" });
        return;
      }
      const w = wp as { lat?: unknown; lon?: unknown };
      const lat = w.lat;
      const lon = w.lon;
      if (
        typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
        typeof lon !== "number" || !Number.isFinite(lon) || lon < -180 || lon > 180
      ) {
        res.status(400).json({ error: "each waypoint must be { lat, lon } with valid coordinates" });
        return;
      }
      cleaned.push({ lat, lon });
    }
    waypoints = cleaned;
  }

  // Optional direction-of-travel heading (degrees [0,360)) — sent by mid-trip
  // reroutes so the returned route continues forward (#city-precision).
  // Invalid values are dropped, never rejected: a reroute must not fail over a
  // malformed hint.
  const heading =
    typeof body.heading === "number" && Number.isFinite(body.heading) && body.heading >= 0 && body.heading < 360
      ? body.heading
      : undefined;

  // Alternatives are incompatible with waypoints in Google Routes; suppress them
  // (both here for the OSRM fallback and inside googleComputeRoutes).
  const wantAlternatives = body.alternatives === true && waypoints.length === 0;
  // OSRM public server only runs the car engine; "foot" silently returns car routing.
  // Always fetch with car profile for geometry accuracy, then override duration for walking.
  const VALID_MODES = ["driving", "walking", "bicycling", "transit"] as const;
  type DirMode = (typeof VALID_MODES)[number];
  const travelMode: DirMode =
    typeof body.mode === "string" && (VALID_MODES as readonly string[]).includes(body.mode)
      ? (body.mode as DirMode)
      : "driving";
  const isWalking = travelMode === "walking";
  const isBicycling = travelMode === "bicycling";
  const profile = "car";

  if (directionsRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many direction requests, slow down" });
    return;
  }

  // Route preferences (#power-features): strict booleans only — anything else
  // is dropped, never rejected (a route must not fail over a malformed pref).
  const prefs = {
    avoidTolls: body.avoidTolls === true,
    avoidHighways: body.avoidHighways === true,
    eco: body.eco === true,
  };

  // Google Routes first — live traffic ETAs for driving, real walking routes.
  const googleRoutes = await googleComputeRoutes(fromLat, fromLon, toLat, toLon, travelMode, wantAlternatives, waypoints, heading, prefs);
  if (googleRoutes) {
    if (wantAlternatives) {
      res.json({ routes: googleRoutes });
    } else {
      res.json(googleRoutes[0]);
    }
    return;
  }
  // Transit has no OSRM fallback — OSRM only routes cars. Fail explicitly
  // rather than silently returning a driving route labeled as transit.
  if (travelMode === "transit") {
    res.status(502).json({ error: "transit directions unavailable" });
    return;
  }
  req.log.warn("Google Routes unavailable, falling back to OSRM");

  try {
    // OSRM expects coordinates as lon,lat (longitude first!). Multi-stop routes
    // insert each waypoint (as lon,lat) between origin and destination; OSRM
    // returns one leg per segment which buildRoute concatenates.
    const osrmPoints = [
      `${fromLon},${fromLat}`,
      ...waypoints.map((w) => `${w.lon},${w.lat}`),
      `${toLon},${toLat}`,
    ];
    const coords = osrmPoints.join(";");
    const params = new URLSearchParams({
      overview: "full",
      geometries: "polyline",   // standard 5-decimal encoded polyline
      steps: "true",
      alternatives: wantAlternatives ? "true" : "false",
    });
    const url = `https://router.project-osrm.org/route/v1/${profile}/${coords}?${params}`;
    const r = await fetch(url, { headers: { "User-Agent": "RoadRageApp/1.0" } });
    if (!r.ok) {
      res.status(502).json({ error: `OSRM error ${r.status}` });
      return;
    }
    const data = (await r.json()) as {
      code: string;
      routes?: Array<{
        geometry: string;                 // encoded polyline
        distance: number;                 // meters
        duration: number;                 // seconds
        legs: Array<{
          distance: number;
          duration: number;
          steps: Array<{
            geometry: string;
            distance: number;
            duration: number;
            name: string;
            maneuver: {
              type: string;
              modifier?: string;
              location: [number, number];  // [lon, lat]
            };
          }>;
        }>;
      }>;
    };
    if (data.code !== "Ok" || !data.routes?.length) {
      req.log.warn({ code: data.code }, "no route found");
      res.status(404).json({ error: "no route found" });
      return;
    }

    const buildRoute = (route: NonNullable<typeof data.routes>[number]): RouteOut => {
      const steps: RouteOut["steps"] = [];
      for (const leg of route.legs) {
        for (const s of leg.steps) {
          const [sLon, sLat] = s.maneuver.location;  // OSRM: [lon, lat]
          steps.push({
            instruction: osrmInstruction(s.maneuver.type, s.maneuver.modifier, s.name),
            distanceMeters: Math.round(s.distance),
            // Per-step duration: rescale at walking pace when in walking mode so
            // NavigationHUD time-to-next-turn estimates are not 5× too short.
            durationSeconds: isWalking
              ? Math.round(s.distance / 1.4)
              : isBicycling
                ? Math.round(s.distance / 4.2)
                : Math.round(s.duration),
            lat: sLat,
            lon: sLon,
            maneuver: s.maneuver.modifier ?? s.maneuver.type,
          });
        }
      }
      // Walking pace: 1.4 m/s (5 km/h). OSRM public server only has a car engine,
      // so we use the car geometry but recalculate duration for walking mode.
      const drivingSecs = Math.round(route.duration);
      const durationSeconds = isWalking
        ? Math.round(route.distance / 1.4)
        : isBicycling
          ? Math.round(route.distance / 4.2)
          : drivingSecs;
      const coords = decodePolyline(route.geometry);
      return {
        coords,
        distanceMeters: Math.round(route.distance),
        durationSeconds,
        durationInTrafficSeconds: durationSeconds,
        summary: "",
        arrivalSide: computeArrivalSide(coords, toLat, toLon),
        steps,
      };
    };

    if (wantAlternatives) {
      const routes = data.routes.map(buildRoute);
      res.json({ routes });
    } else {
      res.json(buildRoute(data.routes[0]!));
    }
  } catch (err) {
    req.log.error({ err }, "directions failed");
    res.status(500).json({ error: "directions failed" });
  }
});

// ── Venue details (Google Places) ─────────────────────────────────────────────

// Google Places New priceLevel enum → 1–4 scale used by the client.
const PRICE_LEVEL_MAP: Record<string, number> = {
  PRICE_LEVEL_INEXPENSIVE: 1,
  PRICE_LEVEL_MODERATE: 2,
  PRICE_LEVEL_EXPENSIVE: 3,
  PRICE_LEVEL_VERY_EXPENSIVE: 4,
};

/**
 * Venue details via Google Places (New) searchText. Returns null when the key
 * is missing, the API is disabled, or no venue matches — caller degrades to
 * all-null fields. Rating is converted from Google's 1–5 stars to the 0–10
 * scale the mobile client expects (it renders rating/2).
 */
async function googleVenueDetails(
  name: string,
  lat: number,
  lon: number,
): Promise<{ rating: number | null; priceLevel: number | null; category: string | null; openNow: boolean | null; tel: string | null; website: string | null; photoRef: string | null } | null> {
  const key = googleKey();
  if (!key) return null;
  // 1-hour cache + coalescing (#cost-control): a venue tapped twice (or by two
  // drivers) costs one searchText call. ~111m coord bucket keeps same-name
  // venues across town distinct. openNow can be up to an hour stale — the
  // details sheet is advisory, not critical.
  return venueDetailsCache.getOrFetch(venueCacheKey(name, lat, lon), () =>
    googleVenueDetailsUncached(name, lat, lon),
  );
}

/** Shared by googleVenueDetails and the route's cache-hit rate-limit bypass. */
function venueCacheKey(name: string, lat: number, lon: number): string {
  return `${name.trim().toLowerCase()}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
}

async function googleVenueDetailsUncached(
  name: string,
  lat: number,
  lon: number,
): Promise<{ rating: number | null; priceLevel: number | null; category: string | null; openNow: boolean | null; tel: string | null; website: string | null; photoRef: string | null } | null> {
  const key = googleKey();
  if (!key) return null;
  try {
    const r = await googleFetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask":
          "places.rating,places.priceLevel,places.primaryTypeDisplayName,places.currentOpeningHours.openNow,places.nationalPhoneNumber,places.websiteUri,places.photos",
      },
      body: JSON.stringify({
        textQuery: name,
        maxResultCount: 1,
        // Tight bias so we match the pin the driver tapped, not a same-name
        // venue across town.
        locationBias: { circle: { center: { latitude: lat, longitude: lon }, radius: 300 } },
      }),
    });
    if (!r.ok) return null;
    const data = (await r.json()) as {
      places?: Array<{
        rating?: number;                       // 1–5 stars
        priceLevel?: string;                   // enum
        primaryTypeDisplayName?: { text?: string };
        currentOpeningHours?: { openNow?: boolean };
        nationalPhoneNumber?: string;
        websiteUri?: string;
        photos?: Array<{ name?: string }>;
      }>;
    };
    const place = data.places?.[0];
    if (!place) return null;
    return {
      rating: typeof place.rating === "number" ? Math.round(place.rating * 2 * 10) / 10 : null, // → 0–10
      priceLevel: place.priceLevel ? PRICE_LEVEL_MAP[place.priceLevel] ?? null : null,
      category: place.primaryTypeDisplayName?.text ?? null,
      openNow: place.currentOpeningHours?.openNow ?? null,
      tel: place.nationalPhoneNumber ?? null,
      website: place.websiteUri ?? null,
      photoRef: place.photos?.[0]?.name ?? null,
    };
  } catch {
    return null;
  }
}

router.get("/maps/venue-details", async (req, res) => {
  const name = String(req.query.name ?? "").trim();
  const lat  = parseFloat(String(req.query.lat ?? ""));
  const lon  = parseFloat(String(req.query.lon ?? ""));

  if (!name || isNaN(lat) || isNaN(lon)) {
    res.status(400).json({ error: "name, lat, and lon are required" });
    return;
  }

  // Paid searchText call behind it — same per-IP budget as place search
  // (#cost-control). Cache hits and coalesced in-flight reads are FREE, so
  // they bypass the limiter entirely (a cached read must never eat the budget
  // a fresh search needs).
  if (!venueDetailsCache.isFresh(venueCacheKey(name, lat, lon)) && placesRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many requests, slow down" });
    return;
  }

  // Google Places — real Google ratings, hours, phone, website.
  // Graceful degradation: all-null fields when unavailable (non-critical info).
  const googleDetails = await googleVenueDetails(name, lat, lon);
  res.json(
    googleDetails ?? { rating: null, priceLevel: null, category: null, openNow: null, tel: null, website: null, photoRef: null },
  );
});

// ── Reverse geocoding (memorized-spot labels) ─────────────────────────────────

/**
 * GET /maps/reverse-geocode?lat=..&lon=..
 * Google Geocoding API only — turns a GPS position into a short human label
 * (nearest business/POI name when Google returns one, otherwise the street
 * address like "123 Main St"). Explicit 502 when no key is configured; the
 * mobile client falls back to a timestamp label.
 * Response: { label: string | null }
 */
router.get("/maps/reverse-geocode", async (req, res) => {
  if (placesRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many requests, slow down" });
    return;
  }
  const lat = parseFloat(String(req.query.lat ?? ""));
  const lon = parseFloat(String(req.query.lon ?? ""));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    res.status(400).json({ error: "lat and lon are required" });
    return;
  }
  const key = googleKey();
  if (!key) {
    res.status(502).json({ error: "reverse geocoding unavailable: GOOGLE_API_KEY not configured" });
    return;
  }
  try {
    // 24h cache + coalescing keyed on ~11m coord bucket (#cost-control):
    // addresses don't move. Null labels (middle of nowhere) are cached too.
    // Failures throw and are never cached.
    const out = await reverseGeocodeCache.getOrFetch(
      `${lat.toFixed(4)},${lon.toFixed(4)}`,
      () => reverseGeocodeUncached(lat, lon, key),
      { cacheNull: true },
    );
    res.json(out);
  } catch (err) {
    req.log.warn({ err }, "reverse-geocode failed");
    res.status(502).json({ error: err instanceof ReverseGeocodeError ? err.message : "reverse geocoding failed" });
  }
});

/** Typed failure so the route can surface Google's status without caching it. */
class ReverseGeocodeError extends Error {}

async function reverseGeocodeUncached(
  lat: number,
  lon: number,
  key: string,
): Promise<{ label: string | null }> {
  {
    const r = await googleFetch(
      `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lon}&key=${key}`,
    );
    if (!r.ok) {
      throw new ReverseGeocodeError(`reverse geocoding failed (${r.status})`);
    }
    const data = (await r.json()) as {
      status?: string;
      results?: Array<{
        types?: string[];
        formatted_address?: string;
        address_components?: Array<{ long_name?: string; short_name?: string; types?: string[] }>;
      }>;
    };
    if (data.status !== "OK" || !data.results?.length) {
      // ZERO_RESULTS (middle of nowhere) is a legitimate null label; anything
      // else (REQUEST_DENIED, OVER_QUERY_LIMIT) is a real failure — thrown so
      // it is surfaced as 502 and never cached.
      if (data.status === "ZERO_RESULTS") {
        return { label: null };
      }
      throw new ReverseGeocodeError(`reverse geocoding failed (${data.status ?? "no results"})`);
    }

    const results = data.results;
    // Prefer a business/POI name when Google identifies one at this point.
    const poi = results.find((x) =>
      x.types?.some((t) => t === "point_of_interest" || t === "establishment" || t === "premise"),
    );
    const comp = (
      result: (typeof results)[number] | undefined,
      type: string,
    ): string | null => {
      const c = result?.address_components?.find((a) => a.types?.includes(type));
      return c?.long_name ?? c?.short_name ?? null;
    };
    let label: string | null = null;
    if (poi) {
      // The POI's own name is the first address component typed as such.
      label =
        comp(poi, "point_of_interest") ??
        comp(poi, "establishment") ??
        comp(poi, "premise");
    }
    if (!label) {
      // Street address: "123 Main St" from the best street-level result.
      const street = results.find((x) => x.types?.includes("street_address")) ?? results[0];
      const route = comp(street, "route");
      if (route) {
        const num = comp(street, "street_number");
        label = num ? `${num} ${route}` : route;
      } else {
        // Last resort: first segment of the formatted address.
        label = street?.formatted_address?.split(",")[0]?.trim() || null;
      }
    }
    return { label };
  }
}

// ── Photo proxies (key stays server-side) ─────────────────────────────────────

/**
 * Google Places photo. `ref` is the photo resource name returned by
 * venue-details (places/<id>/photos/<id>). Strictly validated so this can't be
 * used as an open proxy.
 */
router.get("/maps/place-photo", async (req, res) => {
  if (photosRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many photo requests, slow down" });
    return;
  }
  const ref = String(req.query.ref ?? "");
  if (!/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(ref)) {
    res.status(400).json({ error: "invalid photo ref" });
    return;
  }
  const key = googleKey();
  if (!key) {
    res.status(502).json({ error: "photos unavailable" });
    return;
  }
  try {
    const r = await googleFetch(
      `https://places.googleapis.com/v1/${ref}/media?maxWidthPx=800&key=${key}`,
    );
    if (!r.ok) {
      res.status(404).json({ error: "photo not found" });
      return;
    }
    res.set("Content-Type", r.headers.get("content-type") ?? "image/jpeg");
    res.set("Cache-Control", "public, max-age=86400");
    res.send(Buffer.from(await r.arrayBuffer()));
  } catch (err) {
    req.log.warn({ err }, "place-photo proxy failed");
    res.status(502).json({ error: "photo fetch failed" });
  }
});

/**
 * Street View photo of a destination. Checks metadata first so we return 404
 * instead of Google's grey "no imagery" placeholder.
 */
router.get("/maps/streetview", async (req, res) => {
  if (photosRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many photo requests, slow down" });
    return;
  }
  const lat = parseFloat(String(req.query.lat ?? ""));
  const lon = parseFloat(String(req.query.lon ?? ""));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    res.status(400).json({ error: "lat and lon are required" });
    return;
  }
  const key = googleKey();
  if (!key) {
    res.status(502).json({ error: "street view unavailable" });
    return;
  }
  try {
    const loc = `${lat},${lon}`;
    const meta = await googleFetch(
      `https://maps.googleapis.com/maps/api/streetview/metadata?location=${loc}&radius=100&key=${key}`,
    );
    const metaData = (await meta.json()) as { status?: string };
    if (metaData.status !== "OK") {
      res.status(404).json({ error: "no street view here" });
      return;
    }
    const img = await googleFetch(
      `https://maps.googleapis.com/maps/api/streetview?size=640x360&location=${loc}&radius=100&fov=80&key=${key}`,
    );
    if (!img.ok) {
      res.status(404).json({ error: "no street view here" });
      return;
    }
    res.set("Content-Type", img.headers.get("content-type") ?? "image/jpeg");
    res.set("Cache-Control", "public, max-age=86400");
    res.send(Buffer.from(await img.arrayBuffer()));
  } catch (err) {
    req.log.warn({ err }, "streetview proxy failed");
    res.status(502).json({ error: "street view fetch failed" });
  }
});

// ── Search along route (#power-features) ─────────────────────────────────────
// Mid-drive "gas / coffee / food / EV on the way": Places Text Search (New)
// with the active route polyline as the search corridor. routingSummaries give
// origin→place and place→destination legs, so the client can show the true
// added detour versus the current route duration.
// Manual validation only — esbuild bundling means no zod in route files.
router.post("/maps/search-along-route", async (req, res) => {
  if (placesRateLimited(req.ip ?? "unknown")) {
    res.status(429).json({ error: "Too many requests, slow down" });
    return;
  }
  const body = req.body as {
    query?: unknown;
    fromLat?: unknown;
    fromLon?: unknown;
    routeCoords?: unknown;
  };
  const query = typeof body.query === "string" ? body.query.trim().slice(0, 80) : "";
  const fromLat =
    typeof body.fromLat === "number" && Number.isFinite(body.fromLat) && body.fromLat >= -90 && body.fromLat <= 90
      ? body.fromLat : null;
  const fromLon =
    typeof body.fromLon === "number" && Number.isFinite(body.fromLon) && body.fromLon >= -180 && body.fromLon <= 180
      ? body.fromLon : null;
  if (!query || fromLat === null || fromLon === null) {
    res.status(400).json({ error: "query, fromLat, fromLon required" });
    return;
  }
  // Route corridor: [lat,lon] pairs, client-downsampled. Cap hard at 200
  // points — enough fidelity for a corridor, bounded request size.
  const rawCoords = Array.isArray(body.routeCoords) ? body.routeCoords : [];
  const coords: Array<[number, number]> = [];
  for (const c of rawCoords) {
    if (!Array.isArray(c) || c.length !== 2) continue;
    const [la, lo] = c as [unknown, unknown];
    if (
      typeof la !== "number" || !Number.isFinite(la) || la < -90 || la > 90 ||
      typeof lo !== "number" || !Number.isFinite(lo) || lo < -180 || lo > 180
    ) continue;
    coords.push([la, lo]);
    if (coords.length >= 200) break;
  }
  if (coords.length < 2) {
    res.status(400).json({ error: "routeCoords must contain at least 2 [lat,lon] pairs" });
    return;
  }
  const key = googleKey();
  if (!key) {
    res.status(502).json({ error: "search unavailable: GOOGLE_API_KEY not configured" });
    return;
  }
  try {
    const r = await googleFetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": [
          "places.displayName",
          "places.formattedAddress",
          "places.location",
          "places.types",
          "routingSummaries",
        ].join(","),
      },
      body: JSON.stringify({
        textQuery: query,
        maxResultCount: 8,
        searchAlongRouteParameters: {
          polyline: { encodedPolyline: encodePolyline(coords) },
        },
        routingParameters: {
          origin: { latitude: fromLat, longitude: fromLon },
          travelMode: "DRIVE",
          routingPreference: "TRAFFIC_AWARE",
        },
      }),
    });
    if (!r.ok) {
      res.status(502).json({ error: `search along route failed (${r.status})` });
      return;
    }
    const data = (await r.json()) as {
      places?: Array<{
        displayName?: { text?: string };
        formattedAddress?: string;
        location?: { latitude?: number; longitude?: number };
        types?: string[];
      }>;
      routingSummaries?: Array<{
        legs?: Array<{ duration?: string; distanceMeters?: number }>;
      }>;
    };
    const results = (data.places ?? [])
      .map((p, i) => {
        const lat = p.location?.latitude;
        const lon = p.location?.longitude;
        if (typeof lat !== "number" || typeof lon !== "number") return null;
        // Two legs when searchAlongRouteParameters is set: origin→place and
        // place→destination. Their sum minus the current route duration is
        // the true detour cost — computed client-side (it knows the live
        // route duration; missing legs → no detour claim, never a guess).
        const legs = data.routingSummaries?.[i]?.legs ?? [];
        const totalSeconds = legs.length
          ? legs.reduce((sum, l) => sum + (parseGoogleDuration(l.duration) ?? 0), 0)
          : null;
        return {
          displayName: p.displayName?.text ?? "",
          address: p.formattedAddress ?? "",
          lat,
          lon,
          types: p.types ?? [],
          // Seconds for origin→place→destination via this stop, or null when
          // Google returned no routing summary (no detour figure shown).
          viaSeconds: totalSeconds,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);
    res.json({ results });
  } catch (err) {
    req.log.warn({ err }, "search-along-route failed");
    res.status(502).json({ error: "search along route failed" });
  }
});

// ── Favorites ETA matrix (#power-features) ───────────────────────────────────
// One computeRouteMatrix call for current position → up to 10 favorites.
// Cheaper and simpler than N directions calls; traffic-aware.
const ETA_MATRIX_MAX_PER_WINDOW = 10;
const etaMatrixRate = new Map<string, number[]>();

router.post("/maps/eta-matrix", async (req, res) => {
  if (rateLimited(etaMatrixRate, req.ip ?? "unknown", ETA_MATRIX_MAX_PER_WINDOW, PLACES_WINDOW_MS)) {
    res.status(429).json({ error: "Too many requests, slow down" });
    return;
  }
  const body = req.body as { fromLat?: unknown; fromLon?: unknown; destinations?: unknown };
  const fromLat =
    typeof body.fromLat === "number" && Number.isFinite(body.fromLat) && body.fromLat >= -90 && body.fromLat <= 90
      ? body.fromLat : null;
  const fromLon =
    typeof body.fromLon === "number" && Number.isFinite(body.fromLon) && body.fromLon >= -180 && body.fromLon <= 180
      ? body.fromLon : null;
  if (fromLat === null || fromLon === null) {
    res.status(400).json({ error: "fromLat, fromLon required" });
    return;
  }
  const rawDests = Array.isArray(body.destinations) ? body.destinations : [];
  const dests: Array<{ lat: number; lon: number }> = [];
  for (const d of rawDests) {
    if (typeof d !== "object" || d === null) continue;
    const { lat, lon } = d as { lat?: unknown; lon?: unknown };
    if (
      typeof lat !== "number" || !Number.isFinite(lat) || lat < -90 || lat > 90 ||
      typeof lon !== "number" || !Number.isFinite(lon) || lon < -180 || lon > 180
    ) continue;
    dests.push({ lat, lon });
    if (dests.length >= 10) break;
  }
  if (dests.length === 0) {
    res.status(400).json({ error: "destinations must contain at least one { lat, lon }" });
    return;
  }
  const key = googleKey();
  if (!key) {
    res.status(502).json({ error: "eta matrix unavailable: GOOGLE_API_KEY not configured" });
    return;
  }
  try {
    const r = await googleFetch("https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Goog-Api-Key": key,
        "X-Goog-FieldMask": "originIndex,destinationIndex,duration,distanceMeters,condition",
      },
      body: JSON.stringify({
        origins: [{ waypoint: { location: { latLng: { latitude: fromLat, longitude: fromLon } } } }],
        destinations: dests.map((d) => ({
          waypoint: { location: { latLng: { latitude: d.lat, longitude: d.lon } } },
        })),
        travelMode: "DRIVE",
        routingPreference: "TRAFFIC_AWARE",
      }),
    });
    if (!r.ok) {
      res.status(502).json({ error: `eta matrix failed (${r.status})` });
      return;
    }
    const rows = (await r.json()) as Array<{
      destinationIndex?: number;
      duration?: string;
      distanceMeters?: number;
      condition?: string;
    }>;
    // Response order is NOT guaranteed — map by destinationIndex. Unroutable
    // destinations (condition !== ROUTE_EXISTS) come back as null, hidden by
    // the client rather than shown broken.
    const etas: Array<{ durationSeconds: number; distanceMeters: number } | null> =
      dests.map(() => null);
    for (const row of Array.isArray(rows) ? rows : []) {
      const i = row.destinationIndex ?? -1;
      if (i < 0 || i >= etas.length) continue;
      if (row.condition && row.condition !== "ROUTE_EXISTS") continue;
      const secs = parseGoogleDuration(row.duration);
      if (secs === null) continue;
      etas[i] = { durationSeconds: secs, distanceMeters: Math.round(row.distanceMeters ?? 0) };
    }
    res.json({ etas });
  } catch (err) {
    req.log.warn({ err }, "eta-matrix failed");
    res.status(502).json({ error: "eta matrix failed" });
  }
});

// ── Destination weather (#power-features) ────────────────────────────────────
// Google Weather API current conditions, cached 15 min per ~1km bucket so a
// whole city block of lookups costs one call. Degrades to nulls, never breaks.
const WEATHER_MAX_PER_WINDOW = 15;
const weatherRate = new Map<string, number[]>();
export const weatherCache = new TtlCache<{
  tempC: number | null;
  tempF: number | null;
  condition: string | null;
  isRaining: boolean;
  isSnowing: boolean;
} | null>(15 * 60 * 1000);

router.get("/maps/weather", async (req, res) => {
  if (rateLimited(weatherRate, req.ip ?? "unknown", WEATHER_MAX_PER_WINDOW, PLACES_WINDOW_MS)) {
    res.status(429).json({ error: "Too many requests, slow down" });
    return;
  }
  const lat = parseFloat(String(req.query.lat ?? ""));
  const lon = parseFloat(String(req.query.lon ?? ""));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
    res.status(400).json({ error: "lat/lon required" });
    return;
  }
  const key = googleKey();
  if (!key) {
    // Weather is decorative — degrade to "no data", never a broken screen.
    res.json({ weather: null });
    return;
  }
  try {
    const out = await weatherCache.getOrFetch(`${lat.toFixed(2)},${lon.toFixed(2)}`, async () => {
      const r = await googleFetch(
        `https://weather.googleapis.com/v1/currentConditions:lookup?key=${key}&location.latitude=${lat}&location.longitude=${lon}`,
      );
      if (!r.ok) throw new Error(`weather lookup failed (${r.status})`);
      const data = (await r.json()) as {
        temperature?: { degrees?: number; unit?: string };
        weatherCondition?: { description?: { text?: string }; type?: string };
        precipitation?: { probability?: { type?: string } };
      };
      const degrees = data.temperature?.degrees;
      const unit = data.temperature?.unit;
      let tempC: number | null = null;
      if (typeof degrees === "number" && Number.isFinite(degrees)) {
        tempC = unit === "FAHRENHEIT" ? ((degrees - 32) * 5) / 9 : degrees;
      }
      const condType = data.weatherCondition?.type ?? "";
      return {
        tempC: tempC === null ? null : Math.round(tempC),
        tempF: tempC === null ? null : Math.round((tempC * 9) / 5 + 32),
        condition: data.weatherCondition?.description?.text ?? null,
        isRaining: /RAIN|SHOWER|DRIZZLE|THUNDER/i.test(condType),
        isSnowing: /SNOW|SLEET|HAIL|FLURR/i.test(condType),
      };
    });
    res.json({ weather: out });
  } catch (err) {
    req.log.warn({ err }, "weather lookup failed");
    res.json({ weather: null }); // decorative — degrade, don't 502
  }
});

// ── Admin: Google API call counters ──────────────────────────────────────────
// GET /maps/google-stats — requires a valid Bearer JWT (same guard as OpenAI
// endpoints). Returns per-endpoint call/error/429 totals since boot plus the
// most-recent per-window deltas so on-call can spot a spend spike at a glance.
router.get("/maps/google-stats", requireAuth, (_req, res) => {
  const endpoints: Record<string, CallStats & { rateLimitRatioPct: number }> = {};
  for (const [k, v] of googleCallStats) {
    endpoints[k] = {
      ...v,
      rateLimitRatioPct: v.calls > 0 ? Math.round((v.rateLimited / v.calls) * 100) : 0,
    };
  }

  // Per-window deltas from the most-recently completed 5-min window.
  const windowDeltas: Record<string, { calls: number; errors: number; rateLimited: number }> = {};
  for (const [k, v] of _lastCompletedWindowDeltas) {
    windowDeltas[k] = { ...v };
  }

  const activeStreaks: Record<string, number> = {};
  for (const [k, streak] of _rateLimitStreak) activeStreaks[k] = streak;

  res.json({
    sinceBoot: endpoints,
    lastWindowDeltas: windowDeltas,
    rateLimitStreaks: activeStreaks,
    thresholds: {
      warnRatioPct: Math.round(RATE_LIMIT_WARN_RATIO * 100),
      minCallsPerWindow: RATE_LIMIT_MIN_CALLS,
      windowMs: 5 * 60 * 1000,
    },
  });
});

export default router;
