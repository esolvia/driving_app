/**
 * Navigation helpers: Google Places search and Google Directions routing
 * (proxied through the API server so the key stays secret), geometry math,
 * and Road Rage flavored turn instructions.
 */
import type { RageLevel } from './rageConstants';
import { getRoutePrefs } from './routePrefs';

const API_BASE = `${process.env.EXPO_PUBLIC_API_SCHEME || 'https'}://${process.env.EXPO_PUBLIC_DOMAIN}/api`;

/** Default per-request timeout for interactive nav fetches (#bulletproofing). */
export const NAV_FETCH_TIMEOUT_MS = 10_000;
/** Backoff before the single retry (#bulletproofing). */
export const NAV_RETRY_BACKOFF_MS = 750;
/** Keep a spoken "remember this place" command responsive on a weak connection. */
export const REVERSE_GEOCODE_TIMEOUT_MS = 3_500;

/**
 * fetch with a hard timeout plus ONE bounded retry with backoff
 * (#bulletproofing). Retries network errors, timeouts, and 429/5xx — never
 * 4xx (Google answered; retrying won't change it). An external `signal`
 * aborts everything immediately and is never retried.
 */
export async function fetchWithRetry(
  url: string,
  init?: RequestInit,
  opts?: { timeoutMs?: number; signal?: AbortSignal },
): Promise<Response> {
  const timeoutMs = opts?.timeoutMs ?? NAV_FETCH_TIMEOUT_MS;
  const outer = opts?.signal;
  let lastErr: unknown = new Error('fetch failed');
  for (let attempt = 0; attempt < 2; attempt++) {
    if (outer?.aborted) throw lastErr instanceof Error ? lastErr : new Error('aborted');
    const ctrl = new AbortController();
    const onOuterAbort = () => ctrl.abort();
    outer?.addEventListener('abort', onOuterAbort);
    if (outer?.aborted) ctrl.abort(); // close the registration race
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: ctrl.signal });
      // Retry only transient server states; every other status is an answer.
      if ((res.status === 429 || res.status >= 500) && attempt === 0 && !outer?.aborted) {
        lastErr = new Error(`HTTP ${res.status}`);
      } else {
        return res;
      }
    } catch (e) {
      lastErr = e;
      // Caller-driven aborts must not burn the retry.
      if (outer?.aborted) throw e;
    } finally {
      clearTimeout(timer);
      outer?.removeEventListener('abort', onOuterAbort);
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, NAV_RETRY_BACKOFF_MS));
  }
  throw lastErr;
}

export interface GeoPlace {
  displayName: string;
  shortName: string;
  address?: string;
  lat: number;
  lon: number;
  /** Google place id (#google-parity). Present on autocomplete suggestions;
   *  when lat/lon are 0 the exact position must be resolved via placeDetails()
   *  before routing. */
  placeId?: string;
  category?: string;
  type?: string;
  /** Foursquare rating on 0–10 scale; undefined = not yet fetched, null = unavailable */
  rating?: number | null;
  /** Foursquare price tier 1 ($) – 4 ($$$$); undefined = not yet fetched, null = unavailable */
  priceLevel?: number | null;
  /** Whether the venue is open right now; undefined = not yet fetched, null = unavailable */
  openNow?: boolean | null;
  /** Phone number as returned by Foursquare (E.164 or local); null = unavailable */
  tel?: string | null;
  /** Venue website URL; null = unavailable */
  website?: string | null;
  /** Google place photo URL (proxied through our server); null = none */
  photoUrl?: string | null;
}

/** Street View photo of a spot, proxied through our server (404 = no coverage). */
export function streetViewUrl(lat: number, lon: number): string {
  return `${API_BASE}/maps/streetview?lat=${lat}&lon=${lon}`;
}

export interface LaneInfo {
  indications: string[];   // e.g. ["straight", "left"]
  isRecommended: boolean;  // true = highlighted in rage-orange
}

/** Real transit details for a bus/train step (Google transitDetails passthrough). */
export interface TransitInfo {
  lineName: string;
  lineShortName?: string;
  vehicleType: string;     // e.g. "BUS", "SUBWAY", "TRAIN"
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
}

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  lat: number;
  lon: number;
  maneuverType: string;
  lanes?: LaneInfo[];      // present only when Google returns lane data
  transit?: TransitInfo;   // present only for transit (bus/train) steps
}

/** Live congestion band over a range of route coordinate indices (#google-parity). */
export interface TrafficInterval {
  /** Index into RageRoute.coords where the band starts. */
  start: number;
  /** Index into RageRoute.coords where the band ends (inclusive). */
  end: number;
  speed: 'SLOW' | 'TRAFFIC_JAM';
}

export interface RageRoute {
  coords: { latitude: number; longitude: number }[];
  distanceMeters: number;
  durationSeconds: number;
  /** Duration without live traffic — when it differs, traffic is slowing things down */
  staticDurationSeconds?: number;
  summary?: string;
  /** Which side of the street the destination is on, when the server can tell */
  arrivalSide?: 'left' | 'right' | null;
  steps: RouteStep[];
  /** Congested stretches for the traffic-colored route line (#google-parity). */
  trafficIntervals?: TrafficInterval[];
  /** Estimated toll total, e.g. "$8.50", when the route has tolls (#google-parity). */
  tollText?: string;
  /** Google labeled this route FUEL_EFFICIENT — eco routing (#power-features). */
  ecoFriendly?: boolean;
}

/** Search places via the API server (Photon/OSM autocomplete). */
export async function geocode(
  query: string,
  near?: { lat: number; lon: number },
  limit = 8,
  radiusDeg?: number,
): Promise<GeoPlace[]> {
  const res = await fetchWithRetry(`${API_BASE}/maps/places`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, lat: near?.lat, lon: near?.lon, limit, radiusDeg }),
  });
  if (!res.ok) throw new Error(`Place search failed: ${res.status}`);
  const data = (await res.json()) as {
    places: Array<{
      displayName: string;
      address: string;
      lat: number;
      lon: number;
      types: string[];
    }>;
  };
  return data.places.map((p) => ({
    displayName: p.address ? `${p.displayName} — ${p.address}` : p.displayName,
    shortName: p.displayName,
    address: p.address ?? '',
    lat: p.lat,
    lon: p.lon,
    type: p.types.includes('fast_food_restaurant') ? 'fast_food' : p.types[0],
  }));
}

// ── Places Autocomplete (New) with session tokens (#google-parity) ──────────

/** New autocomplete session token — one per typing session, consumed by the
 *  placeDetails() call. Not cryptographic; just needs per-session uniqueness. */
export function newPlacesSessionToken(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Search-as-you-type suggestions. Suggestions carry a placeId but NO
 *  coordinates — resolve via placeDetails() when the driver picks one. */
export async function autocompletePlaces(
  query: string,
  near?: { lat: number; lon: number },
  sessionToken?: string,
): Promise<Array<{ placeId: string; mainText: string; secondaryText: string; types: string[] }>> {
  const res = await fetchWithRetry(`${API_BASE}/maps/autocomplete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, lat: near?.lat, lon: near?.lon, sessionToken }),
  });
  if (!res.ok) throw new Error(`Autocomplete failed: ${res.status}`);
  const data = (await res.json()) as {
    suggestions: Array<{ placeId: string; mainText: string; secondaryText: string; types: string[] }>;
  };
  return data.suggestions;
}

/** Resolve a suggestion to exact coordinates (correct entrances). Consumes
 *  the autocomplete session token — issue a fresh one for the next search. */
export async function placeDetails(placeId: string, sessionToken?: string): Promise<GeoPlace> {
  const res = await fetchWithRetry(`${API_BASE}/maps/place-details`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ placeId, sessionToken }),
  });
  if (!res.ok) throw new Error(`Place details failed: ${res.status}`);
  const p = (await res.json()) as { displayName: string; address: string; lat: number; lon: number; types: string[] };
  return {
    displayName: p.address ? `${p.displayName} — ${p.address}` : p.displayName,
    shortName: p.displayName,
    address: p.address ?? '',
    lat: p.lat,
    lon: p.lon,
    placeId,
    type: p.types.includes('fast_food_restaurant') ? 'fast_food' : p.types[0],
  };
}

/**
 * Reverse-geocode a GPS position into a short label (business name or street
 * address) via the API server. Returns null when the server can't resolve a
 * label or the network is down — caller falls back to a timestamp label.
 */
export async function reverseGeocodeLabel(lat: number, lon: number): Promise<string | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REVERSE_GEOCODE_TIMEOUT_MS);
  try {
    const res = await fetch(`${API_BASE}/maps/reverse-geocode?lat=${lat}&lon=${lon}`, {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { label?: string | null };
    return typeof data.label === 'string' && data.label.trim() ? data.label.trim() : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch Foursquare venue details (rating, priceLevel, category) for a place.
 * Returns null fields gracefully when the key is absent or no match is found.
 */
export interface VenueDetails {
  rating: number | null;
  priceLevel: number | null;
  category: string | null;
  openNow: boolean | null;
  tel: string | null;
  website: string | null;
  /** Full proxied photo URL, built from the server's photoRef; null = no photo */
  photoUrl: string | null;
}

const VENUE_DETAILS_NULL: VenueDetails = {
  rating: null, priceLevel: null, category: null, openNow: null, tel: null, website: null, photoUrl: null,
};

export async function fetchVenueDetails(
  name: string,
  lat: number,
  lon: number,
): Promise<VenueDetails> {
  try {
    const params = new URLSearchParams({ name, lat: String(lat), lon: String(lon) });
    const res = await fetch(`${API_BASE}/maps/venue-details?${params}`);
    if (!res.ok) return VENUE_DETAILS_NULL;
    const data = (await res.json()) as Omit<VenueDetails, 'photoUrl'> & { photoRef?: string | null };
    return {
      ...data,
      photoUrl: data.photoRef
        ? `${API_BASE}/maps/place-photo?ref=${encodeURIComponent(data.photoRef)}`
        : null,
    };
  } catch {
    return VENUE_DETAILS_NULL;
  }
}

/** Fetch the maps key for the client-side Photorealistic 3D Tiles renderer.
 *  Returns null when the server has no key (preview quietly unavailable). */
export async function fetch3DMapKey(): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE}/maps/3d-config`);
    if (!res.ok) return null;
    const data = (await res.json()) as { key?: string };
    return data.key ?? null;
  } catch {
    return null;
  }
}

export interface AiRestaurantPick {
  place: GeoPlace;
  reason: string;
}

/**
 * Ask Karen (AI) to pick the top 3 nearby restaurants with snarky reasons.
 * Returns an empty array if the call fails or no location is available.
 */
export async function getAiRestaurantPicks(
  lat: number,
  lon: number,
  rageLevel = 2,
  token?: string | null,
): Promise<AiRestaurantPick[]> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const res = await fetch(`${API_BASE}/maps/restaurant-picks`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ lat, lon, rageLevel }),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    picks: Array<{
      place: {
        displayName: string;
        address: string;
        lat: number;
        lon: number;
        types: string[];
      };
      reason: string;
    }>;
  };
  return (data.picks ?? []).map((p) => ({
    place: {
      displayName: p.place.address
        ? `${p.place.displayName} — ${p.place.address}`
        : p.place.displayName,
      shortName: p.place.displayName,
      address: p.place.address ?? '',
      lat: p.place.lat,
      lon: p.place.lon,
      type: p.place.types?.[0],
    },
    reason: p.reason,
  }));
}

export function isFastFood(place: GeoPlace): boolean {
  if (place.type === 'fast_food') return true;
  return /mcdonald|burger king|wendy|taco bell|kfc|popeyes|chick-fil|sonic|arby|jack in the box|dairy queen|five guys|whataburger|in-n-out|little caesars|domino|pizza hut|dunkin|hardee|carl's jr/i.test(
    place.displayName,
  );
}

type RawRouteData = {
  coords: [number, number][];
  distanceMeters: number;
  durationSeconds: number;
  durationInTrafficSeconds?: number;
  summary: string;
  arrivalSide?: 'left' | 'right' | null;
  steps: Array<{ instruction: string; distanceMeters: number; lat: number; lon: number; maneuver: string; lanes?: Array<{ indications: string[]; isRecommended: boolean }>; transit?: TransitInfo }>;
  trafficIntervals?: Array<{ start: number; end: number; speed: 'SLOW' | 'TRAFFIC_JAM' }>;
  tollText?: string;
  ecoFriendly?: boolean;
};

function parseRawRoute(data: RawRouteData): RageRoute {
  return {
    coords: data.coords.map(([lat, lon]) => ({ latitude: lat, longitude: lon })),
    distanceMeters: data.distanceMeters,
    durationSeconds: data.durationInTrafficSeconds ?? data.durationSeconds,
    staticDurationSeconds: data.durationSeconds,
    summary: data.summary,
    arrivalSide: data.arrivalSide ?? null,
    steps: data.steps.map((s) => ({
      instruction: s.instruction,
      distanceMeters: s.distanceMeters,
      lat: s.lat,
      lon: s.lon,
      maneuverType: s.maneuver || 'continue',
      ...(s.lanes ? { lanes: s.lanes } : {}),
      ...(s.transit ? { transit: s.transit } : {}),
    })),
    ...(data.trafficIntervals?.length ? { trafficIntervals: data.trafficIntervals } : {}),
    ...(data.tollText ? { tollText: data.tollText } : {}),
    ...(data.ecoFriendly ? { ecoFriendly: true } : {}),
  };
}

/** Route-preference body fields (#power-features) — read from the hydrated
 *  module snapshot so preview, Go, reroute, and stops-refetch all carry the
 *  driver's avoid/eco choices without threading a param everywhere.
 *  Only driving routes carry prefs; walking/transit ignore them. */
function routePrefsBody(travelMode: TravelMode): Record<string, boolean> {
  if (travelMode !== 'driving') return {};
  const p = getRoutePrefs();
  return {
    ...(p.avoidTolls ? { avoidTolls: true } : {}),
    ...(p.avoidHighways ? { avoidHighways: true } : {}),
    ...(p.eco ? { eco: true } : {}),
  };
}

export type TravelMode = 'driving' | 'walking' | 'bicycling' | 'transit';

/** Intermediate stop on a multi-stop trip (Google "intermediates"). */
export interface RouteStop { lat: number; lon: number }

/** Fetch a route via Google Directions (proxied, traffic-aware for driving). */
export async function fetchRoute(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  rageLevel: RageLevel,
  travelMode: TravelMode = 'driving',
  signal?: AbortSignal,
  stops?: RouteStop[],
  /** Direction of travel in degrees [0,360) — mid-trip reroutes pass it so the
   *  new route continues forward instead of U-turning back into the street the
   *  driver just missed (#city-precision). */
  heading?: number,
): Promise<RageRoute> {
  const init: RequestInit = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fromLat: from.lat, fromLon: from.lon, toLat: to.lat, toLon: to.lon, mode: travelMode,
      ...(stops && stops.length ? { waypoints: stops.map((s) => ({ lat: s.lat, lon: s.lon })) } : {}),
      ...(heading != null && heading >= 0 && heading < 360 ? { heading } : {}),
      ...routePrefsBody(travelMode),
    }),
  };
  // With an external signal the CALLER owns the time budget (fetchRouteFast's
  // 3s/2s reroute attempts) — a hidden retry here would blow that budget.
  // Signal-free callers (preview routing, Go) get timeout + one retry.
  const res = signal
    ? await fetch(`${API_BASE}/maps/directions`, { ...init, signal })
    : await fetchWithRetry(`${API_BASE}/maps/directions`, init);
  if (res.status === 404) throw new Error('NoRoute');
  if (!res.ok) throw new Error(`Routing failed: ${res.status}`);
  return parseRawRoute(await res.json() as RawRouteData);
}

/** Reroute attempt budgets (#city-precision): a missed turn in a city gives us
 *  3-5 seconds before the NEXT intersection — never wait 10 s on one hung
 *  request. First attempt gets 3 s, then one immediate retry gets 2 s, so the
 *  driver hears either the new route or the failure line within ~5 s. */
export const REROUTE_ATTEMPT_TIMEOUTS_MS = [3000, 2000] as const;

/**
 * Time-budgeted reroute fetch: tries `fetchRoute` with per-attempt aborts.
 * An external `signal` (e.g. End Trip) aborts everything immediately.
 * Throws the last error when all attempts fail. NoRoute is not retried —
 * Google answered, there is genuinely no route.
 */
export async function fetchRouteFast(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  rageLevel: RageLevel,
  travelMode: TravelMode = 'driving',
  signal?: AbortSignal,
  stops?: RouteStop[],
  heading?: number,
): Promise<RageRoute> {
  let lastErr: unknown = new Error('Routing failed');
  for (const timeoutMs of REROUTE_ATTEMPT_TIMEOUTS_MS) {
    if (signal?.aborted) throw lastErr;
    const ctrl = new AbortController();
    const onOuterAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onOuterAbort);
    // Close the race where the outer signal fired between the loop's aborted
    // check and the listener registration above.
    if (signal?.aborted) ctrl.abort();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetchRoute(from, to, rageLevel, travelMode, ctrl.signal, stops, heading);
    } catch (e) {
      lastErr = e;
      // Google explicitly said no route exists — retrying won't change that.
      if (e instanceof Error && e.message === 'NoRoute') throw e;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onOuterAbort);
    }
  }
  throw lastErr;
}

/** Fetch up to 3 route alternatives for a journey. */
export async function fetchRouteAlternatives(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number },
  rageLevel: RageLevel,
  travelMode: TravelMode = 'driving',
  signal?: AbortSignal,
): Promise<RageRoute[]> {
  const res = await fetchWithRetry(`${API_BASE}/maps/directions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fromLat: from.lat, fromLon: from.lon,
      toLat: to.lat, toLon: to.lon,
      alternatives: true,
      mode: travelMode,
      ...routePrefsBody(travelMode),
    }),
  }, { signal });
  if (res.status === 404) throw new Error('NoRoute');
  if (!res.ok) throw new Error(`Routing failed: ${res.status}`);
  const data = await res.json() as { routes: RawRouteData[] };
  // Sort ascending by effective duration so index 0 is always the fastest route,
  // matching the FASTEST / NO TOLLS / HWY FREE tab order contract.
  const sorted = [...data.routes].sort(
    (a, b) =>
      (a.durationInTrafficSeconds ?? a.durationSeconds) -
      (b.durationInTrafficSeconds ?? b.durationSeconds),
  );
  return sorted.map((r) => parseRawRoute(r));
}

export const STEP_JABS: Record<RageLevel, string[]> = {
  1: [
    'Try to keep up.', "Don't miss it.", 'Pay attention.', 'You can do this. Probably.',
    'Stay focused, champ.', 'Eyes on the road.', 'Worth remembering.',
    "Don't zone out on me.", 'This is the important part.', 'Gentle reminder.',
    'Wake up.', "Don't drift off.", 'Take note.', 'Stay with me.',
    "You might want to note that.", 'Even you can manage this.',
    'This one matters.', 'Your moment to shine.', "Don't let me down.",
    'Remember this one.', 'It could be worse. Not much, but still.',
    "Try to absorb this.", 'No pressure. Except there is.',
    "Paying attention? Good.", "Here's your chance.",
    "This is the part where you actually listen.",
    "Don't make me repeat myself.", 'Just so you know.',
    'Coming right up.', 'Mark this one.',
  ],
  2: [
    "Don't screw it up.", 'Even you can manage that.', 'Eyes on the road, genius.',
    'Miss it and I scream.', "Don't blank on me now.",
    "This is not the time to be you.", 'Wake up before you miss it.',
    "One job. You have one job.", "Don't embarrass us.",
    "This is where things go wrong for people like you.",
    "Miss this and we're having words.", "I'm not repeating myself.",
    'This turn is non-negotiable.', "And yes, I'm judging you.",
    'Not optional. Execute.', "Your track record isn't great here.",
    "I'll be watching.", "Don't make me regret this.",
    "I'm talking to you.", 'Focus. Now.', 'The bar is low. Clear it.',
    "Do not test me on this.", "You're being tested.",
    "Miss this and I'm done explaining things to you.",
    "I swear to you, do not.", "Execute cleanly.",
    "This better go right.", "Last time you choked. Don't.",
    "I'm serious. Don't.", "One chance — use it.",
  ],
  3: [
    "Don't fuck this up.", 'Miss this one and I quit.',
    'Simple enough for you?', 'Try not to be a dumbass about it.',
    "I swear to god, don't.", "Miss this and we're done here.",
    "Do NOT screw this one up.", "Are you kidding me with this?",
    "This better go smoothly.", "You better not.",
    "I cannot believe I have to say this.",
    "Once in your life, get this right.",
    "This is embarrassingly simple. Do it.",
    "We are NOT going in circles again.", "This isn't a suggestion.",
    "Oh, you better.", "I'm not in the mood for mistakes.",
    "Execute or I'm taking over.", "Don't even think about missing it.",
    "One chance. Don't waste it.", "This is non-negotiable, by the way.",
    "Do I need to spell it out?", "Right. Now. Don't blow it.",
    "I'm timing you.", "Get this right. Please. For once.",
    "Oh for the love of—just do it right.",
    "Mess this up and I'm never letting it go.",
    "You know what happens when you miss turns.",
    "Don't make it weird.", "I cannot stress this enough.",
  ],
};

/**
 * Per-drive anti-repetition tracking: each pool key maps to the set of
 * jabs already used this trip. Exhausted pools cycle — the set clears and
 * picks restart fresh rather than looping the same string.
 * resetNavJabHistory() is called at trip start so jabs never carry over
 * between drives.
 */
const _usedStepJabs = new Map<RageLevel, Set<string>>();
const _usedCharJabs = new Map<string, Set<string>>();

/** Reset jab history so no phrase from the previous drive bleeds into the next. */
export function resetNavJabHistory(): void {
  _usedStepJabs.clear();
  _usedCharJabs.clear();
}

function pickUnused(pool: string[], used: Set<string>): string {
  const available = pool.filter((j) => !used.has(j));
  const source = available.length > 0 ? available : pool;
  // When pool exhausted: cycle (clear used so next picks are fresh again).
  if (available.length === 0) used.clear();
  const picked = source[Math.floor(Math.random() * source.length)] ?? pool[0] ?? '';
  used.add(picked);
  return picked;
}

export function stepJab(level: RageLevel): string {
  const jabs = STEP_JABS[level];
  if (!_usedStepJabs.has(level)) _usedStepJabs.set(level, new Set());
  return pickUnused(jabs, _usedStepJabs.get(level)!);
}

/**
 * Character-specific nav jabs for non-Karen companions.  Position-agnostic —
 * they read naturally both as an opener ("Nice and easy. In half a mile, turn
 * left.") and as a closer ("Turn left on Oak Drive. You got this.").
 *
 * Karen keeps rage-level jabs via STEP_JABS; all other characters use these.
 */
export const CHARACTER_NAV_JABS: Record<string, string[]> = {
  buddy: [
    'Nice and easy.', 'You got this.', 'Eyes on the road.',
    'Stay sharp.', 'Looking good.', 'Easy does it.',
    "You're doing great.", "No rush — you've got it.",
    'Smooth and steady.', "You're on it.", 'Keep it rolling.',
    'Hang tight.', 'You know what to do.', 'Breathe and execute.',
    'Perfect timing.', "Don't overthink it.", 'Almost there.',
    'Nice work so far.', 'Stay in the zone.', 'Piece of cake.',
  ],
  kid: [
    'Here we go!', 'Almost there!', 'Watch out!', "Let's go!",
    'You can do it!', 'Get ready!', 'Woo!', 'Ooh, coming up!',
    'Eyes open!', 'Here it comes!', 'This is it!',
    'Pay attention, okay?', 'Do the thing!', 'Brace yourself!',
    "Don't miss it!", "Ready, set—", "Make it count!",
    'Coming up fast!', "Super important!", "Stay awake!",
  ],
  dragon: [
    'Heed the path!', 'Mark it well.', 'The road calls.', 'Eyes forward.',
    'Onward, brave one.', 'The turn approaches.', 'As the maps decree.',
    'Ancient wisdom guides you.', 'The course is clear.',
    'Stay your path.', 'The journey continues.', 'Let the road speak.',
    'Wisdom lies ahead.', 'Fear not the turn.', 'The way is true.',
    'Steady the course.', 'The road reveals itself.', 'Hold true.',
    'Press on, traveller.', 'This crossing matters.',
  ],
  bad_kid: [
    "Heads up.", "Don't blow it.", 'Stay sharp.', 'Eyes up.',
    "C'mon.", 'Move it.', "Let's go.", 'Do the thing.',
    'Yeah, that.', 'Get it right.', "Don't fumble it.",
    'Make it count.', "Basic stuff.", "This one's easy.",
    'No excuses.', "Don't be slow.", "Just do it.",
    "Eyes on the thing.", "Go, go, go.", "Not that hard.",
  ],
  catladies: [
    'Oh, here we are!', 'Coming up, dear.', 'Watch for it.',
    "Don't miss this!", 'Nearly there!', 'Pay attention, love.',
    'Oh oh!', 'Here it is!', "You'll want to see this!",
    'Here it comes!', 'This is it, sweetie!', 'Oh, perfect timing!',
    'Watch this one, darling!', 'Almost, almost!', "Don't drift off, honey!",
    "Oh, this is important!", "Careful now, darling.",
    "Watch yourself, sweetheart.", "Oh my, already?", "Here we go, love!",
  ],
};

const NEUTRAL_NAV_JABS = [
  'Heads up.', 'Coming up.', 'Stay alert.', 'Watch for it.',
  'Almost there.', 'Eyes on the road.', 'Next turn.', 'Note this.',
  'Stay sharp.', 'Coming right up.', 'Mark this.', 'Watch closely.',
  'Pay attention.', "Don't miss it.", 'Get ready.', 'Eyes forward.',
];

/** Pick a character-appropriate nav jab, never repeating within a drive. */
export function characterNavJab(characterType: string): string {
  const pool = CHARACTER_NAV_JABS[characterType] ?? NEUTRAL_NAV_JABS;
  if (!_usedCharJabs.has(characterType)) _usedCharJabs.set(characterType, new Set());
  return pickUnused(pool, _usedCharJabs.get(characterType)!);
}

/**
 * Build an advance navigation warning with a character-appropriate nudge.
 * Karen uses rage-level jabs; every other companion uses CHARACTER_NAV_JABS.
 */
export function buildAdvanceStepCallout(
  level: RageLevel,
  distancePhrase: string,
  instruction: string,
  characterType?: string,
): string {
  const jab = characterType && characterType !== 'karen'
    ? characterNavJab(characterType)
    : stepJab(level);
  return `${jab} ${distancePhrase}, ${instruction.toLowerCase()}.`;
}

// ---------- geometry ----------

export function haversineMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const R = 6371000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const la1 = (a.latitude * Math.PI) / 180;
  const la2 = (b.latitude * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Minimum perpendicular distance in meters from a point to a polyline segment.
 *
 * Uses a flat-earth projection (cos(lat) longitude scaling) to find the
 * closest point on the segment, then measures the true haversine distance.
 * This prevents false "wrong turn" accusations on sparse polylines where
 * the nearest vertex can be much farther than the road itself.
 */
function distanceToSegment(
  p: { latitude: number; longitude: number },
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  // Scale longitude by cos(lat) so the plane is approximately isometric.
  const cosLat = Math.cos((a.latitude * Math.PI) / 180);
  const ax = a.longitude * cosLat;
  const ay = a.latitude;
  const bx = b.longitude * cosLat;
  const by = b.latitude;
  const px = p.longitude * cosLat;
  const py = p.latitude;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) return haversineMeters(p, a); // degenerate segment

  // Project p onto the line through a→b, clamped to [0, 1].
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));

  return haversineMeters(p, {
    latitude: a.latitude + t * (b.latitude - a.latitude),
    longitude: a.longitude + t * (b.longitude - a.longitude),
  });
}

/** Minimum distance in meters from a point to the route polyline (segment-based). */
export function distanceToRoute(
  point: { latitude: number; longitude: number },
  coords: { latitude: number; longitude: number }[],
): number {
  if (coords.length === 0) return Infinity;
  if (coords.length === 1) return haversineMeters(point, coords[0]!);
  let min = Infinity;
  for (let i = 0; i < coords.length - 1; i++) {
    const d = distanceToSegment(point, coords[i]!, coords[i + 1]!);
    if (d < min) min = d;
  }
  return min;
}

export function formatDistance(meters: number): string {
  const miles = meters / 1609.344;
  if (miles < 0.1) {
    // Google-style rounding (#bulletproofing): 100 ft increments (10 ft
    // steps under 100 ft) — "347 ft" is fake precision from a ~10 m GPS fix.
    const ft = meters * 3.28084;
    if (ft < 100) return `${Math.max(10, Math.round(ft / 10) * 10)} ft`;
    return `${Math.round(ft / 100) * 100} ft`;
  }
  // 0.1-mile steps below 10 mi; whole miles beyond (Google-style).
  if (miles >= 10) return `${Math.round(miles)} mi`;
  return `${miles.toFixed(1)} mi`;
}

export function formatDuration(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const h = Math.floor(mins / 60);
  return `${h} hr ${mins % 60} min`;
}

/**
 * Per-tab route selection quips (index matches ROUTE_TABS order):
 *   0 → FASTEST  |  1 → NO TOLLS  |  2 → HWY FREE
 */
export const ROUTE_QUIPS: { [idx: number]: string } = {
  0: "Oh great, the fastest route. Because clearly you're in a rush to disappoint someone.",
  1: "Avoiding tolls? Saving every penny while wasting everyone's time. Classy.",
  2: "Highway-free scenic route? Sure, we'll get there sometime this decade.",
};

/** Returns Rager's commentary quip for the selected route tab. */
export function getRouteQuip(idx: number): string {
  return ROUTE_QUIPS[idx] ?? "Sure, fine, whatever route floats your boat, genius.";
}

// ── Search along route (#power-features) ─────────────────────────────────────

/** A place found along the active route corridor. */
export interface AlongRouteResult {
  displayName: string;
  address: string;
  lat: number;
  lon: number;
  types: string[];
  /** Seconds for origin→place→destination via this stop; null = unknown. */
  viaSeconds: number | null;
}

/** Downsample a route polyline to at most `max` points, keeping endpoints. */
export function downsampleCoords(
  coords: Array<{ latitude: number; longitude: number }>,
  max = 150,
): Array<[number, number]> {
  if (coords.length <= max) return coords.map((c) => [c.latitude, c.longitude]);
  const out: Array<[number, number]> = [];
  const step = (coords.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) {
    const c = coords[Math.round(i * step)];
    out.push([c.latitude, c.longitude]);
  }
  return out;
}

/** Search for places along the active route ("gas on the way"). */
export async function searchAlongRoute(
  query: string,
  from: { lat: number; lon: number },
  routeCoords: Array<{ latitude: number; longitude: number }>,
): Promise<AlongRouteResult[]> {
  const res = await fetchWithRetry(`${API_BASE}/maps/search-along-route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      query,
      fromLat: from.lat,
      fromLon: from.lon,
      routeCoords: downsampleCoords(routeCoords),
    }),
  });
  if (!res.ok) throw new Error(`Search along route failed: ${res.status}`);
  const data = (await res.json()) as { results?: AlongRouteResult[] };
  return data.results ?? [];
}

// ── Favorites ETA matrix (#power-features) ───────────────────────────────────

/** Live traffic-aware ETAs from `from` to each destination (null = unroutable).
 *  Order matches the input array. One computeRouteMatrix call, not N routes. */
export async function fetchEtaMatrix(
  from: { lat: number; lon: number },
  destinations: Array<{ lat: number; lon: number }>,
): Promise<Array<{ durationSeconds: number; distanceMeters: number } | null>> {
  if (destinations.length === 0) return [];
  const res = await fetchWithRetry(`${API_BASE}/maps/eta-matrix`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ fromLat: from.lat, fromLon: from.lon, destinations }),
  });
  if (!res.ok) throw new Error(`ETA matrix failed: ${res.status}`);
  const data = (await res.json()) as {
    etas?: Array<{ durationSeconds: number; distanceMeters: number } | null>;
  };
  return data.etas ?? destinations.map(() => null);
}

// ── Destination weather (#power-features) ────────────────────────────────────

export interface DestinationWeather {
  tempC: number | null;
  tempF: number | null;
  condition: string | null;
  isRaining: boolean;
  isSnowing: boolean;
}

/** Current weather at a point. Null = no data (decorative — hide, never break). */
export async function fetchWeather(
  lat: number,
  lon: number,
): Promise<DestinationWeather | null> {
  try {
    const res = await fetch(`${API_BASE}/maps/weather?lat=${lat}&lon=${lon}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { weather?: DestinationWeather | null };
    return data.weather ?? null;
  } catch {
    return null;
  }
}
