/**
 * Foursquare Places proxy — keeps the API key server-side.
 *
 * GET /api/foursquare/place-details?name=...&lat=...&lon=...
 *   Returns the best-match venue's rating, price tier, and category.
 *   Falls back to nulls gracefully so the mobile card still shows without data.
 */
import { Router, type IRouter } from "express";

const router: IRouter = Router();

// ---------------------------------------------------------------------------
// Bounded in-memory cache — keyed by "${name}|${lat}|${lon}", TTL 10 minutes.
// Collapses repeat taps on the same place to zero extra Foursquare API calls.
//
// Safety properties:
//  - MAX_CACHE_ENTRIES caps memory regardless of how many unique keys arrive.
//  - On every insert, expired entries are pruned first; if still at the cap,
//    the oldest entry (first key in insertion order) is evicted.
//  - In-flight coalescing: a Promise is stored while a fetch is in progress so
//    concurrent taps for the same key share one upstream call.
// ---------------------------------------------------------------------------
const CACHE_TTL_MS     = 10 * 60 * 1000; // 10 minutes
const MAX_CACHE_ENTRIES = 500;

interface CacheEntry {
  value: object;
  expiresAt: number;
}

// Resolved entries.
const cache = new Map<string, CacheEntry>();
// In-flight promises (coalescing): key → Promise<object>
const inFlight = new Map<string, Promise<object>>();

function cacheGet(key: string): object | null {
  const entry = cache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    cache.delete(key);
    return null;
  }
  return entry.value;
}

function cachePruneExpired(): void {
  const now = Date.now();
  for (const [k, e] of cache) {
    if (now > e.expiresAt) cache.delete(k);
  }
}

function cacheSet(key: string, value: object): void {
  // Remove expired entries first to reclaim slots cheaply.
  cachePruneExpired();
  // If still at capacity, evict the oldest (first insertion-order) entry.
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

const FSQ_KEY = () => {
  const key = process.env.FOURSQUARE_API_KEY;
  if (!key) throw new Error("FOURSQUARE_API_KEY is not configured");
  return key;
};

/** Convert Foursquare's 0–10 rating to a 0.0–5.0 star scale (1 decimal). */
function toStars(rating: number | undefined): number | null {
  if (rating == null || isNaN(rating)) return null;
  return Math.round((rating / 2) * 10) / 10; // e.g. 8.4 → 4.2
}

/** Foursquare price tier 1–4 → "$" to "$$$$". */
function toPriceString(price: number | undefined): string | null {
  if (price == null) return null;
  return '$'.repeat(Math.max(1, Math.min(4, price)));
}

router.get("/foursquare/place-details", async (req, res) => {
  const name = String(req.query.name ?? '').trim();
  const lat  = parseFloat(String(req.query.lat  ?? '0'));
  const lon  = parseFloat(String(req.query.lon  ?? '0'));

  if (!name || !lat || !lon) {
    res.status(400).json({ error: "name, lat, lon required" });
    return;
  }

  // Check cache before hitting Foursquare.
  const cacheKey = `${name}|${lat}|${lon}`;
  const cached = cacheGet(cacheKey);
  if (cached) {
    res.json(cached);
    return;
  }

  // Coalesce concurrent requests for the same key — share one upstream fetch.
  const existing = inFlight.get(cacheKey);
  if (existing) {
    try {
      res.json(await existing);
    } catch {
      res.json({ rating: null, stars: null, price: null, priceString: null, category: null });
    }
    return;
  }

  const fetchPromise = (async (): Promise<object> => {
    const key = FSQ_KEY();
    const params = new URLSearchParams({
      query:  name,
      ll:     `${lat},${lon}`,
      radius: '200',          // tight 200 m — we want the exact place
      limit:  '1',
      fields: 'name,rating,price,categories,location,verified',
    });

    const r = await fetch(
      `https://api.foursquare.com/v3/places/search?${params}`,
      {
        headers: {
          Authorization: key,
          Accept: 'application/json',
        },
      },
    );

    if (!r.ok) {
      req.log.warn({ status: r.status }, "Foursquare returned non-200");
      return { rating: null, stars: null, price: null, priceString: null, category: null };
    }

    const data = (await r.json()) as {
      results?: Array<{
        name?: string;
        rating?: number;          // 0–10
        price?: number;           // 1–4
        categories?: Array<{ name: string }>;
        verified?: boolean;
      }>;
    };

    const venue = data.results?.[0];
    if (!venue) {
      return { rating: null, stars: null, price: null, priceString: null, category: null };
    }

    return {
      rating:      venue.rating   ?? null,
      stars:       toStars(venue.rating),
      price:       venue.price    ?? null,
      priceString: toPriceString(venue.price),
      category:    venue.categories?.[0]?.name ?? null,
      verified:    venue.verified ?? false,
    };
  })();

  inFlight.set(cacheKey, fetchPromise);

  try {
    const result = await fetchPromise;
    cacheSet(cacheKey, result);
    res.json(result);
  } catch (err) {
    req.log.error({ err }, "Foursquare place-details failed");
    // Graceful fallback — ratings are non-critical
    res.json({ rating: null, stars: null, price: null, priceString: null, category: null });
  } finally {
    inFlight.delete(cacheKey);
  }
});

export default router;
