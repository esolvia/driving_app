/**
 * Pure off-route detection state machine.
 *
 * Extracted from map.tsx so it can be unit-tested without React.
 * map.tsx imports these constants and `advanceOffRouteCounter` directly.
 */

/**
 * Metres from the route polyline before a reading counts as "off route".
 * 60 m (~200 ft) catches a wrong turn onto a parallel street in a city grid —
 * the previous 100 m corridor let real wrong turns go unnoticed (#late-reroute).
 */
export const OFF_ROUTE_METERS = 60;

/**
 * Cap on how much the GPS fix's reported accuracy can widen the corridor.
 * Without a cap, a phone reporting 80 m accuracy makes the corridor 140+ m
 * and a genuine wrong turn is never detected (#late-reroute).
 */
export const OFF_ROUTE_ACCURACY_CAP_METERS = 30;

/**
 * How many consecutive off-route GPS readings are required before
 * accusing the driver — guards against normal GPS drift (#9).
 */
export const OFF_ROUTE_CONSECUTIVE = 3;

/**
 * Fast-path confirmation (#slow-reroute): a driver who is clearly DIVERGING
 * (each fix farther from the route) or already far outside the corridor is
 * making a real wrong turn, not drifting — confirm after 2 readings instead
 * of 3. At 1 s GPS cadence and city speed that saves ~15-20 m of "too late".
 */
export const OFF_ROUTE_FAST_CONSECUTIVE = 2;
/** Metres of growth between consecutive fixes that counts as diverging. */
export const OFF_ROUTE_FAST_DIVERGENCE_METERS = 8;
/** Off-route distance that is unambiguous on its own (double the corridor). */
export const OFF_ROUTE_FAR_METERS = OFF_ROUTE_METERS * 2;

/**
 * How many consecutive within-corridor GPS readings are required before
 * the reroute lock is released — prevents a brief re-entry mid-reroute
 * from immediately unlocking and allowing a hair-trigger re-reroute (#394).
 */
export const ON_ROUTE_CONSECUTIVE = 2;

/**
 * Advance the consecutive off-route counter given a fresh GPS reading.
 *
 * @param isOffRoute  whether the current position is beyond OFF_ROUTE_METERS
 * @param currentCount  the current consecutive-off-route count
 * @returns newCount — updated count (reset to 0 on trigger or back-on-route)
 * @returns shouldReroute — true exactly when the threshold is first crossed
 */
export function advanceOffRouteCounter(
  isOffRoute: boolean,
  currentCount: number,
  /** Optional divergence context enabling the 2-reading fast path
   *  (#slow-reroute). prevOffMeters is the PREVIOUS off-route fix's distance,
   *  or null when the previous fix was on-route/unknown. */
  divergence?: { offMeters: number; prevOffMeters: number | null },
): { newCount: number; shouldReroute: boolean } {
  if (!isOffRoute) {
    return { newCount: 0, shouldReroute: false };
  }
  const newCount = currentCount + 1;
  // Fast path: two consecutive off-route readings suffice when the driver is
  // unambiguously leaving — far outside the corridor, or measurably farther
  // than the previous fix (monotonic divergence ≠ GPS drift, which jitters).
  const fastConfirmed =
    newCount >= OFF_ROUTE_FAST_CONSECUTIVE &&
    divergence != null &&
    (divergence.offMeters >= OFF_ROUTE_FAR_METERS ||
      (divergence.prevOffMeters != null &&
        divergence.offMeters >= divergence.prevOffMeters + OFF_ROUTE_FAST_DIVERGENCE_METERS));
  if (newCount >= OFF_ROUTE_CONSECUTIVE || fastConfirmed) {
    // Threshold crossed — reset so the next off-route streak can fire again
    return { newCount: 0, shouldReroute: true };
  }
  return { newCount, shouldReroute: false };
}

/** Minimal step shape needed to fingerprint a maneuver across reroutes. */
export interface FingerprintableStep { lat: number; lon: number; instruction?: string }

/** Stable identity for a maneuver location — survives step reindexing. */
function stepFingerprint(s: FingerprintableStep): string {
  // ~11 m grid: the same physical intersection maps to the same key even if
  // the reroute snaps coordinates slightly differently.
  return `${Math.round(s.lat * 1e4)}:${Math.round(s.lon * 1e4)}`;
}

/** Normalized spoken-instruction identity — survives coordinate re-snapping. */
function textFingerprint(s: FingerprintableStep): string | null {
  const t = (s.instruction ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  return t.length >= 8 ? t : null; // too-short/empty texts are not identifying
}

/**
 * Instruction texts that appear EXACTLY ONCE in the given steps.
 * A text occurring twice (e.g. two separate "turn left" steps) is ambiguous
 * and must never be used to carry fired state — it could silence a real
 * upcoming turn.
 */
function uniqueTextIndex(steps: FingerprintableStep[]): Map<string, number> {
  const counts = new Map<string, { idx: number; n: number }>();
  steps.forEach((s, idx) => {
    const t = textFingerprint(s);
    if (!t) return;
    const e = counts.get(t);
    if (e) e.n += 1; else counts.set(t, { idx, n: 1 });
  });
  const unique = new Map<string, number>();
  for (const [t, e] of counts) if (e.n === 1) unique.set(t, e.idx);
  return unique;
}

/**
 * Carry spoken-callout state across a reroute.
 *
 * A reroute reindexes steps, so per-index fired keys (`${idx}:far` etc.) from
 * the old route are meaningless on the new one — but blanket-clearing them
 * re-announces turns the driver already heard when the rerouted route is
 * materially the same road (GPS drift reroute). Instead, translate fired keys
 * to the new route's indices wherever the same physical maneuver location
 * appears (#silent-after-reroute).
 *
 * Matching is by coordinate fingerprint (~11 m grid) OR, as a fallback, by
 * the normalized instruction text when that text is unambiguous (appears
 * exactly once in both routes). A drift-reroute often re-snaps the same
 * maneuver >11 m away, which used to re-announce "turn onto TN-153" on every
 * reroute even while the driver was already on TN-153 (#repeat-callouts).
 *
 * @param oldSteps  steps of the route being replaced
 * @param newSteps  steps of the freshly fetched route
 * @param oldFired  fired keys in `${idx}:${tier}` form for oldSteps
 * @returns fired keys re-expressed against newSteps' indices
 */
export function carryFiredKeysAcrossReroute(
  oldSteps: FingerprintableStep[],
  newSteps: FingerprintableStep[],
  oldFired: ReadonlySet<string>,
): Set<string> {
  const firedByFingerprint = new Map<string, string[]>();
  const firedTiersAt = (idx: number): string[] => {
    const tiers: string[] = [];
    for (const tier of ['far', 'near', 'action']) {
      if (oldFired.has(`${idx}:${tier}`)) tiers.push(tier);
    }
    return tiers;
  };
  oldSteps.forEach((s, idx) => {
    const tiers = firedTiersAt(idx);
    if (tiers.length) firedByFingerprint.set(stepFingerprint(s), tiers);
  });
  // Text fallback: only texts unique in BOTH routes are trusted (#repeat-callouts).
  const oldUnique = uniqueTextIndex(oldSteps);
  const newUnique = uniqueTextIndex(newSteps);
  const carried = new Set<string>();
  newSteps.forEach((s, idx) => {
    let tiers = firedByFingerprint.get(stepFingerprint(s));
    if (!tiers) {
      const t = textFingerprint(s);
      if (t && newUnique.get(t) === idx) {
        const oldIdx = oldUnique.get(t);
        if (oldIdx !== undefined) {
          const byText = firedTiersAt(oldIdx);
          if (byText.length) tiers = byText;
        }
      }
    }
    if (tiers) for (const tier of tiers) carried.add(`${idx}:${tier}`);
  });
  return carried;
}

/**
 * Advance the consecutive on-route counter given a fresh GPS reading.
 *
 * Used to confirm the driver is genuinely back on the route corridor before
 * releasing the reroute lock, preventing a brief re-entry between GPS ticks
 * from hair-triggering a new reroute streak (#394).
 *
 * @param isOnRoute  true when the current position is within the route corridor
 * @param currentCount  the current consecutive-on-route count
 * @returns newCount — updated count (reset to 0 when off-route)
 * @returns shouldRelease — true when the threshold is first met
 */
export function advanceOnRouteCounter(
  isOnRoute: boolean,
  currentCount: number,
): { newCount: number; shouldRelease: boolean } {
  if (!isOnRoute) {
    return { newCount: 0, shouldRelease: false };
  }
  const newCount = currentCount + 1;
  if (newCount >= ON_ROUTE_CONSECUTIVE) {
    // Threshold met — reset so consecutive count is ready for the next reroute cycle
    return { newCount: 0, shouldRelease: true };
  }
  return { newCount, shouldRelease: false };
}
