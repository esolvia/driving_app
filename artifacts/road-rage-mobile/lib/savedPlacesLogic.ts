/**
 * savedPlacesLogic.ts — pure, storage-agnostic saved-places helpers.
 *
 * No React Native or AsyncStorage imports here so this file can be
 * imported directly in Node.js test environments.
 */
import type { GeoPlace } from './nav';

export type RecentPlace = GeoPlace & { visitedAt?: string };

/** A spot the driver asked the companion to memorize mid-drive. */
export type RememberedPlace = GeoPlace & {
  savedAt: string;
  /**
   * True only when reverse geocoding supplied a real street/business label.
   * Timestamp labels deliberately remain location-only identities.
   */
  hasResolvedLabel?: boolean;
};

/** Input to a remembered-place save, including whether its label was resolved. */
export type RememberedPlaceInput = GeoPlace & {
  hasResolvedLabel?: boolean;
};

export interface SavedPlaces {
  home: GeoPlace | null;
  work: GeoPlace | null;
  favorites: Array<GeoPlace & { savedName: string }>;
  recents: RecentPlace[];
  /** "Places to Remember" — saved by voice ("memorize this place"). */
  remembered: RememberedPlace[];
}

export const SAVED_PLACES_KEY = 'road_rage_saved_places_v1';
export const MAX_RECENTS = 10;
export const MAX_REMEMBERED = 25;

export const DEFAULT_SAVED_PLACES: SavedPlaces = {
  home: null,
  work: null,
  favorites: [],
  recents: [],
  remembered: [],
};

export interface StorageBackend {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

/**
 * Factory that returns all saved-places functions bound to the given storage
 * backend. Pass the real AsyncStorage in production; pass a test double in tests.
 */
export function createSavedPlacesStore(storage: StorageBackend) {
  const hasResolvedRememberedLabel = (
    place: Pick<RememberedPlace, 'shortName' | 'hasResolvedLabel'>,
  ): boolean =>
    place.hasResolvedLabel ??
    !place.shortName.trimStart().startsWith('Spot · ');

  async function loadSavedPlaces(): Promise<SavedPlaces> {
    try {
      const raw = await storage.getItem(SAVED_PLACES_KEY);
      if (!raw) return { ...DEFAULT_SAVED_PLACES, favorites: [], recents: [], remembered: [] };
      const parsed = JSON.parse(raw) as Partial<SavedPlaces>;
      // Older payloads predate the `remembered` list — backfill it.
      return { ...DEFAULT_SAVED_PLACES, remembered: [], ...parsed };
    } catch {
      return { ...DEFAULT_SAVED_PLACES, favorites: [], recents: [], remembered: [] };
    }
  }

  async function persist(data: SavedPlaces): Promise<void> {
    await storage.setItem(SAVED_PLACES_KEY, JSON.stringify(data));
  }

  async function setHome(place: GeoPlace | null): Promise<void> {
    const data = await loadSavedPlaces();
    await persist({ ...data, home: place });
  }

  async function setWork(place: GeoPlace | null): Promise<void> {
    const data = await loadSavedPlaces();
    await persist({ ...data, work: place });
  }

  /** Add a destination to the recents list (dedup by shortName, stamped with visitedAt). */
  async function addRecent(place: GeoPlace): Promise<void> {
    const data = await loadSavedPlaces();
    const filtered = data.recents.filter((r) => r.shortName !== place.shortName);
    const recents: RecentPlace[] = [
      { ...place, visitedAt: new Date().toISOString() },
      ...filtered,
    ].slice(0, MAX_RECENTS);
    await persist({ ...data, recents });
  }

  /** Promote a recent/place to a named favorite. */
  async function addFavorite(place: GeoPlace, savedName: string): Promise<void> {
    const data = await loadSavedPlaces();
    const filtered = data.favorites.filter((f) => f.shortName !== place.shortName);
    await persist({ ...data, favorites: [{ ...place, savedName }, ...filtered] });
  }

  async function removeFavorite(shortName: string): Promise<void> {
    const data = await loadSavedPlaces();
    await persist({
      ...data,
      favorites: data.favorites.filter((f) => f.shortName !== shortName),
    });
  }

  /** Rename an existing favorite in place (preserves position in the list). */
  async function renameFavorite(shortName: string, newName: string): Promise<void> {
    const data = await loadSavedPlaces();
    await persist({
      ...data,
      favorites: data.favorites.map((f) =>
        f.shortName === shortName ? { ...f, savedName: newName.trim() } : f,
      ),
    });
  }

  /**
   * Add a spot to the "Places to Remember" list (newest first).
   * Resolved business/street labels dedupe by normalized label, so saving
   * opposite ends of the same large lot updates one entry. Timestamp fallback
   * labels remain proximity-only (~11 m), so identical minute labels cannot
   * overwrite separate offline locations. Identity for removal is `savedAt`.
   */
  async function addRemembered(place: RememberedPlaceInput): Promise<void> {
    const data = await loadSavedPlaces();
    const normalizedLabel = place.shortName.trim().toLocaleLowerCase();
    const filtered = (data.remembered ?? []).filter(
      (r) => {
        const sameResolvedLabel =
          place.hasResolvedLabel &&
          hasResolvedRememberedLabel(r) &&
          r.shortName.trim().toLocaleLowerCase() === normalizedLabel;
        const isNearby =
          Math.abs(r.lat - place.lat) <= 1e-4 &&
          Math.abs(r.lon - place.lon) <= 1e-4;
        return !sameResolvedLabel && !isNearby;
      },
    );
    const remembered = [
      { ...place, savedAt: new Date().toISOString() },
      ...filtered,
    ].slice(0, MAX_REMEMBERED);
    await persist({ ...data, remembered });
  }

  /** Remove by the unique savedAt stamp (labels can collide within a minute). */
  async function removeRemembered(savedAt: string): Promise<void> {
    const data = await loadSavedPlaces();
    await persist({
      ...data,
      remembered: (data.remembered ?? []).filter((r) => r.savedAt !== savedAt),
    });
  }

  /**
   * Rename a remembered spot in place (identity is the unique savedAt stamp;
   * preserves list position). Updates both shortName (chip label) and
   * displayName so search/details show the custom name too.
   */
  async function renameRemembered(savedAt: string, newName: string): Promise<void> {
    const trimmed = newName.trim();
    if (!trimmed) return;
    const data = await loadSavedPlaces();
    await persist({
      ...data,
      remembered: (data.remembered ?? []).map((r) =>
        r.savedAt === savedAt ? { ...r, shortName: trimmed, displayName: trimmed } : r,
      ),
    });
  }

  return { loadSavedPlaces, setHome, setWork, addRecent, addFavorite, removeFavorite, renameFavorite, addRemembered, removeRemembered, renameRemembered };
}

/**
 * Detect a voice follow-up that renames the most recent remembered spot:
 * "call it the taco truck", "name that place the taco truck",
 * "rename it to taco truck", etc.
 *
 * Requires a place-ish referent (it / that / this, optionally "place"/"spot"/
 * "location"/"one") so it never collides with "call me X" (driver-name
 * command, which is parsed earlier anyway). Returns the cleaned new name,
 * or null when the transcript is not a rename command.
 */
const RENAME_REMEMBERED_RE: RegExp[] = [
  /\b(?:call|name)\s+(?:it|that|this)(?:\s+(?:place|spot|location|one))?\s+(.+)/i,
  /\brename\s+(?:it|that|this)(?:\s+(?:place|spot|location|one))?\s+(?:to\s+|as\s+)?(.+)/i,
];
/**
 * Returns true when the place was last visited on the previous calendar day
 * (local time). Used to fire a "back again?" Rager callout.
 */
export function visitedYesterday(place: GeoPlace, saved: SavedPlaces): boolean {
  const entry = saved.recents.find((r) => r.shortName === place.shortName);
  if (!entry?.visitedAt) return false;
  const visited = new Date(entry.visitedAt);
  const now = new Date();
  const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  return (
    visited.getFullYear() === yesterday.getFullYear() &&
    visited.getMonth() === yesterday.getMonth() &&
    visited.getDate() === yesterday.getDate()
  );
}

/** True when the place's shortName matches the saved home. */
export function isHome(place: GeoPlace, saved: SavedPlaces): boolean {
  return !!saved.home && saved.home.shortName === place.shortName;
}

/** True when the place's shortName matches the saved work. */
export function isWork(place: GeoPlace, saved: SavedPlaces): boolean {
  return !!saved.work && saved.work.shortName === place.shortName;
}

/** Strip quotes/trailing punctuation and validate a spoken name fragment. */
function cleanSpokenName(raw: string): string | null {
  const name = raw
    .trim()
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .replace(/[.!?,]+$/, '')
    .trim();
  return name.length >= 2 && name.length <= 40 ? name : null;
}

export interface RenameByNameIntent {
  /** The current (spoken) name of the remembered spot to rename. */
  target: string;
  /** The new name to give it. */
  newName: string;
}

/** Pure referents are handled by the "rename the newest spot" follow-up path. */
const REFERENT_ONLY_RE =
  /^(?:it|that|this)(?:\s+(?:place|spot|location|one))?$/i;

/**
 * Detect a targeted rename: "rename the Tuesday spot to grandma's house".
 * Only the unambiguous "rename" verb is accepted ("change X to Y" collides
 * with ordinary requests like "change the route to avoid highways").
 * Returns null for referent-only targets ("rename it to X") so the
 * newest-spot follow-up path keeps handling those.
 */
const RENAME_BY_NAME_RE: RegExp[] = [
  /\brename\s+(.+?)\s+(?:to|as)\s+(.+)/i,
];

export function parseRenameByNameIntent(text: string): RenameByNameIntent | null {
  for (const re of RENAME_BY_NAME_RE) {
    const m = text.match(re);
    if (m?.[1] && m?.[2]) {
      const target = cleanSpokenName(m[1]);
      const newName = cleanSpokenName(m[2]);
      if (!target || !newName) continue;
      if (REFERENT_ONLY_RE.test(target)) return null;
      return { target, newName };
    }
  }
  return null;
}

/** Normalize a name for fuzzy comparison: lowercase, strip punctuation/articles. */
function normalizeName(s: string): string {
  return s
    .toLowerCase()
    .replace(/["'“”’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^the\s+/, '');
}

/**
 * Find remembered entries whose current name matches the spoken target
 * (case-insensitive, article-insensitive; substring either direction).
 * Exact normalized matches win outright; otherwise all partial matches are
 * returned so the caller can ask a clarifying question when ambiguous.
 */
export function findRememberedMatches(
  target: string,
  remembered: RememberedPlace[],
): RememberedPlace[] {
  const t = normalizeName(target);
  if (!t) return [];
  const exact = remembered.filter((r) => normalizeName(r.shortName) === t);
  if (exact.length > 0) return exact;
  return remembered.filter((r) => {
    const n = normalizeName(r.shortName);
    return n.includes(t) || t.includes(n);
  });
}

export function parseRenameRememberedIntent(text: string): string | null {
  for (const re of RENAME_REMEMBERED_RE) {
    const m = text.match(re);
    if (m?.[1]) {
      const name = m[1]
        .trim()
        .replace(/^["'“”]+|["'“”]+$/g, '')
        .replace(/[.!?,]+$/, '')
        .trim();
      if (name.length >= 2 && name.length <= 40) return name;
    }
  }
  return null;
}
