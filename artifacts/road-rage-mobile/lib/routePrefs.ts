/**
 * Route preferences (#power-features): avoid tolls / avoid highways / eco
 * routing. Persisted as one JSON snapshot key (pattern: map prefs) and
 * hydrated at map mount BEFORE the first route fetch. nav.ts reads the
 * module-level snapshot so every route fetch (preview, Go, reroute,
 * stops-refetch) automatically carries the driver's preferences without
 * threading a param through every call site.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface RoutePrefs {
  avoidTolls: boolean;
  avoidHighways: boolean;
  eco: boolean;
}

export const ROUTE_PREFS_KEY = 'road_rage_route_prefs_v1';

export const DEFAULT_ROUTE_PREFS: RoutePrefs = {
  avoidTolls: false,
  avoidHighways: false,
  eco: false,
};

// Module-level snapshot read synchronously by nav.ts on every route fetch.
let current: RoutePrefs = { ...DEFAULT_ROUTE_PREFS };

/** Synchronous read — always safe; defaults until hydrate() resolves. */
export function getRoutePrefs(): RoutePrefs {
  return current;
}

/** Parse a stored JSON string defensively — unknown shapes become defaults. */
export function parseRoutePrefs(raw: string | null): RoutePrefs {
  if (!raw) return { ...DEFAULT_ROUTE_PREFS };
  try {
    const p = JSON.parse(raw) as Partial<RoutePrefs> | null;
    return {
      avoidTolls: p?.avoidTolls === true,
      avoidHighways: p?.avoidHighways === true,
      eco: p?.eco === true,
    };
  } catch {
    return { ...DEFAULT_ROUTE_PREFS };
  }
}

/** Load persisted prefs into the module snapshot. Call at map mount. */
export async function hydrateRoutePrefs(): Promise<RoutePrefs> {
  try {
    current = parseRoutePrefs(await AsyncStorage.getItem(ROUTE_PREFS_KEY));
  } catch {
    current = { ...DEFAULT_ROUTE_PREFS };
  }
  return current;
}

/** Update one pref, persist, and return the new snapshot. */
export async function setRoutePref(
  key: keyof RoutePrefs,
  value: boolean,
): Promise<RoutePrefs> {
  current = { ...current, [key]: value };
  try {
    await AsyncStorage.setItem(ROUTE_PREFS_KEY, JSON.stringify(current));
  } catch {
    // Storage failure keeps the in-memory value for this session.
  }
  return current;
}
