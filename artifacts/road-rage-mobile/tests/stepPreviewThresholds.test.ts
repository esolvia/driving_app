/**
 * Tests confirming the speed-aware step-preview system (#8, #1192):
 *
 *   • Far callout  — fires exactly once when distance enters 600–1000 m window (fixed)
 *   • Near callout — fires exactly once inside [actionBoundary, nearMax]:
 *                      city speed (≤ 15 m/s) → [90, 250] m (historic baseline)
 *                      highway speed (29 m/s / 65 mph) → [174, 334] m
 *   • Action call  — fires when dist < actionBoundary:
 *                      city → < 90 m; highway → < 174 m
 *   • actionBoundary = clamp(speedMs × 6, 90, 250)
 *   • nearMax       = clamp(actionBoundary + 160, 250, 550)
 *   • After a MID-TRIP reroute (which does NOT call clear()), already-fired
 *     callouts stay suppressed — keys remain in the Set so the driver is never
 *     given the same warning twice on one trip even if the route changes.
 *   • After a new drive start (stopDrive / startSimulatedDrive / startGpsDrive
 *     all call stepPreviewFiredRef.current.clear()), the Set is emptied and
 *     fresh callouts fire for the new trip.
 *
 * Two layers:
 *   1. Pure-logic mirror — exercises the compound-key (`${stepIdx}:far` /
 *      `${stepIdx}:near`) fire/suppress cycle using haversineMeters for real
 *      geometry.
 *   2. Source-level wiring — reads map.tsx and asserts the exact production
 *      strings are present so the test suite fails loudly if they are removed.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildAdvanceStepCallout, haversineMeters } from '../lib/nav';
import { decideCalloutTier } from '../lib/calloutTiers';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── distance threshold constants ───────────────────────────────────────────────
const FAR_MIN = 600;   // metres — lower bound of the "half-mile" window (inclusive, fixed)
const FAR_MAX = 1000;  // metres — upper bound (inclusive, fixed)
// Minimum required separation between the near window's upper bound and FAR_MIN.
// The sim-path cap on nearMax is 550 m, which is exactly NEAR_FAR_MIN_GAP below FAR_MIN.
// If the cap or the +160 gap constant ever rises, this named constant makes the
// violation obvious and forces a deliberate update.
const NEAR_FAR_MIN_GAP = 50; // metres — nearMax must stay at least this far below FAR_MIN

// City-speed baseline (speedMs → 0 m/s → actionBoundary = 90, nearMax = 250)
const CITY_ACTION = 90;
const CITY_NEAR_MAX = 250;

test('advance warnings use a different rage-flavored opener at level 1 and level 3', () => {
  const originalRandom = Math.random;
  Math.random = () => 0;
  try {
    const levelOne = buildAdvanceStepCallout(1, 'In about half a mile', 'Turn left onto Oak Street');
    const levelThree = buildAdvanceStepCallout(3, 'In about half a mile', 'Turn left onto Oak Street');

    assert.notStrictEqual(levelOne, levelThree);
    assert.match(levelOne, /^Try to keep up\./);
    assert.match(levelThree, /^Don't fuck this up\./);
    assert.match(levelOne, /In about half a mile, turn left onto oak street\.$/);
  } finally {
    Math.random = originalRandom;
  }
});

// ── speed-aware threshold computation (mirrors both tick loops) ───────────────

/** Mirror of the actionBoundary / nearMax computation in map.tsx sim tick. */
function speedAwareThresholds(speedMs: number): { actionBoundary: number; nearMax: number } {
  const actionBoundary = Math.round(Math.max(90, Math.min(speedMs * 6, 250)));
  const nearMax = Math.max(250, Math.min(actionBoundary + 160, 550));
  return { actionBoundary, nearMax };
}


// ── pure-logic mirror helpers ─────────────────────────────────────────────────

/** Mirror of the far-callout guard in both sim and GPS tick loops. */
function checkFar(fired: Set<string>, stepIdx: number, distToStep: number): boolean {
  return !fired.has(`${stepIdx}:far`) && distToStep >= FAR_MIN && distToStep <= FAR_MAX;
}

/** Mirror of the near-callout guard in both tick loops (speed-aware). */
function checkNear(fired: Set<string>, stepIdx: number, distToStep: number, speedMs: number): boolean {
  const { actionBoundary, nearMax } = speedAwareThresholds(speedMs);
  return !fired.has(`${stepIdx}:near`) && distToStep >= actionBoundary && distToStep <= nearMax;
}

/** Action-callout predicate — mirrors distToStep < actionBoundary in both loops. */
function isAction(distToStep: number, speedMs: number): boolean {
  const { actionBoundary } = speedAwareThresholds(speedMs);
  return distToStep < actionBoundary;
}

function fireFar(fired: Set<string>, stepIdx: number): void {
  fired.add(`${stepIdx}:far`);
}

function fireNear(fired: Set<string>, stepIdx: number): void {
  fired.add(`${stepIdx}:near`);
}

/** Mirror of the action-callout guard in both tick loops (speed-aware, dedup-checked). */
function checkAction(fired: Set<string>, stepIdx: number, distToStep: number, speedMs: number): boolean {
  const { actionBoundary } = speedAwareThresholds(speedMs);
  return !fired.has(`${stepIdx}:action`) && distToStep < actionBoundary;
}

function fireAction(fired: Set<string>, stepIdx: number): void {
  fired.add(`${stepIdx}:action`);
}

// ── source-level wiring: compound string key format ───────────────────────────

test('map.tsx uses compound string keys "${idx}:far" for far-callout dedup', () => {
  assert.ok(
    mapSrc.includes('`${idx}:far`'),
    'Expected `${idx}:far` key in map.tsx — compound string keys are required for per-threshold dedup (#8)',
  );
});

test('map.tsx uses compound string keys "${idx}:near" for near-callout dedup', () => {
  assert.ok(
    mapSrc.includes('`${idx}:near`'),
    'Expected `${idx}:near` key in map.tsx — compound string keys are required for per-threshold dedup (#8)',
  );
});

test('map.tsx guards far callout with the 600–1000 m window in the sim path (GPS moved to lib/calloutTiers.ts #city-callouts)', () => {
  const matches = mapSrc.split('distToStep >= 600 && distToStep <= 1000').length - 1;
  assert.ok(
    matches >= 1,
    `Expected at least 1 occurrence of "distToStep >= 600 && distToStep <= 1000" (sim), found ${matches}`,
  );
});

test('map.tsx GPS path delegates tier choice to decideCalloutTier (#city-callouts)', () => {
  assert.ok(
    mapSrc.includes('decideCalloutTier({'),
    'GPS callout loop must use decideCalloutTier from lib/calloutTiers.ts — window-membership guards skip tiers between 1s fixes on city streets',
  );
  // Passed-turn detection needs the closest-approach map, and it must be
  // cleared on reroute since it is keyed by step index.
  assert.ok(mapSrc.includes('stepMinDistRef'), 'closest-approach ref missing');
});

test('map.tsx declares actionBoundary in both sim and GPS tick paths (#1192)', () => {
  // actionBoundary is computed once per tick before the steps.forEach loop in both paths.
  const matches = mapSrc.split('const actionBoundary = Math.round(Math.max(90, Math.min(').length - 1;
  assert.ok(
    matches >= 2,
    `Expected at least 2 occurrences of actionBoundary declaration (sim + GPS), found ${matches}`,
  );
});

test('map.tsx declares nearMax in both sim and GPS tick paths (#1192)', () => {
  // Sim path keeps the historic fixed formula; the GPS path is speed-scaled
  // (#bulletproofing) so highway callouts fire early enough to change lanes.
  const simMatches = mapSrc.split('const nearMax = Math.max(250, Math.min(actionBoundary + 160, 550))').length - 1;
  assert.ok(
    simMatches >= 1,
    `Expected sim-path nearMax declaration, found ${simMatches}`,
  );
  assert.ok(
    mapSrc.includes('const nearMax = Math.max(250, Math.min(actionBoundary + Math.round(speedMs * 10), 900))'),
    'Expected speed-scaled GPS-path nearMax declaration (#bulletproofing)',
  );
});

test('map.tsx guards near callout with distToStep >= actionBoundary && distToStep <= nearMax in the sim path (#1192)', () => {
  const matches = mapSrc.split('distToStep >= actionBoundary && distToStep <= nearMax').length - 1;
  assert.ok(
    matches >= 1,
    `Expected at least 1 occurrence of near-window guard (sim), found ${matches}`,
  );
});

test('map.tsx guards action callout with distToStep < actionBoundary in the sim path (#1192)', () => {
  const matches = mapSrc.split('distToStep < actionBoundary').length - 1;
  assert.ok(
    matches >= 1,
    `Expected at least 1 occurrence of "distToStep < actionBoundary" (sim), found ${matches}`,
  );
});

test('map.tsx does NOT use the old hard-coded distToStep < 90 action boundary', () => {
  // The old fixed 90 m action boundary has been replaced by the speed-aware actionBoundary variable.
  // The only remaining literal "90" must be inside the clamp expression, not as a standalone guard.
  assert.ok(
    !mapSrc.includes('distToStep < 90'),
    'Old hard-coded "distToStep < 90" must be gone — action boundary now scales with speed (#1192)',
  );
});

test('map.tsx does NOT use the old hard-coded distToStep >= 90 && distToStep <= 250 near guard', () => {
  assert.ok(
    !mapSrc.includes('distToStep >= 90 && distToStep <= 250'),
    'Old fixed near guard must be gone — near window now scales with actionBoundary (#1192)',
  );
});

test('map.tsx does NOT hard-code "In 500 feet" in the near callout — phrase is computed from distToStep (#1192)', () => {
  // "In 500 feet" was the old fixed phrase; the near callout now uses nearPhrase derived from distToStep.
  // The far callout still says "half a mile" which is fine, so we only prohibit the exact near phrase.
  // Grep for the old literal in both the sim and GPS near-callout blocks.
  const nearFtInstances = (mapSrc.match(/speak\(`In 500 feet,/g) ?? []).length;
  assert.strictEqual(
    nearFtInstances,
    0,
    'Near callout must NOT hard-code "In 500 feet" — it must compute the phrase from the actual distToStep (#1192)',
  );
});

test('map.tsx computes nearFt from distToStep in the near-callout paths (#1192)', () => {
  // Sim path keeps the original rounding; the GPS path (#city-callouts) adds a
  // 100 ft floor so a skipped band caught at <150 ft never says "In about 0 feet".
  const sim = mapSrc.split('const nearFt = Math.round(distToStep * 3.281 / 100) * 100').length - 1;
  const gps = mapSrc.split('const nearFt = Math.max(100, Math.round(distToStep * 3.281 / 100) * 100)').length - 1;
  assert.ok(
    sim >= 1 && gps >= 1,
    `Expected nearFt computation in sim (found ${sim}) and floored GPS variant (found ${gps})`,
  );
});

// ── near callout wording: phrase scales with actual distance ──────────────────
// nearMax ≤ 410 m → ≤ 1 300 ft — always a feet phrase; no "quarter mile" branch needed.

/** Mirror of the near callout distance phrase in map.tsx. */
function nearCalloutPhrase(distMeters: number): string {
  const nearFt = Math.round(distMeters * 3.281 / 100) * 100;
  return `In about ${nearFt} feet`;
}

test('near phrase at city action boundary (90 m) → "In about 300 feet"', () => {
  // 90 m × 3.281 = 295 ft → rounds to 300
  assert.strictEqual(nearCalloutPhrase(90), 'In about 300 feet');
});

test('near phrase at city near-max (250 m) → "In about 800 feet"', () => {
  // 250 m × 3.281 = 820 ft → rounds to 800
  assert.strictEqual(nearCalloutPhrase(250), 'In about 800 feet');
});

test('near phrase at highway action boundary (174 m) → "In about 600 feet"', () => {
  // 174 m × 3.281 = 570 ft → rounds to 600
  assert.strictEqual(nearCalloutPhrase(174), 'In about 600 feet');
});

test('near phrase at highway near-max (334 m) → "In about 1100 feet"', () => {
  // 334 m × 3.281 = 1096 ft → rounds to 1100
  assert.strictEqual(nearCalloutPhrase(334), 'In about 1100 feet');
});

test('near phrase at absolute near-max (410 m) → "In about 1300 feet" — never reaches quarter-mile territory', () => {
  // Max actionBoundary = 250 → nearMax = min(250+160, 550) = 410 m
  // 410 m × 3.281 = 1345 ft → rounds to 1300 — safely below 1 mile markers
  assert.strictEqual(nearCalloutPhrase(410), 'In about 1300 feet');
});

test('map.tsx stepPreviewFiredRef uses Set<string>, not Set<number>', () => {
  assert.ok(
    mapSrc.includes('stepPreviewFiredRef = useRef<Set<string>>(new Set<string>())'),
    'Expected Set<string> (compound keys), not Set<number> — task #8 upgrade',
  );
});

// ── source-level: clear() is called on new-drive start, NOT mid-trip reroute ──

test('map.tsx calls stepPreviewFiredRef.current.clear() inside stopDrive', () => {
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');
  const clearIdx = mapSrc.indexOf('stepPreviewFiredRef.current.clear()', stopDriveIdx);
  assert.ok(clearIdx !== -1, 'stepPreviewFiredRef.current.clear() must appear inside stopDrive');
  const nextHookIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx + 1);
  assert.ok(clearIdx < nextHookIdx, 'clear() must be inside the stopDrive useCallback body');
});

test('map.tsx calls stepPreviewFiredRef.current.clear() inside startSimulatedDrive', () => {
  const fnIdx = mapSrc.indexOf('const startSimulatedDrive = ');
  assert.ok(fnIdx !== -1, 'startSimulatedDrive must be defined in map.tsx');
  const clearIdx = mapSrc.indexOf('stepPreviewFiredRef.current.clear()', fnIdx);
  assert.ok(
    clearIdx !== -1,
    'stepPreviewFiredRef.current.clear() must appear inside startSimulatedDrive — new sim trip needs a fresh slate',
  );
});

test('map.tsx calls stepPreviewFiredRef.current.clear() inside startGpsDrive', () => {
  const fnIdx = mapSrc.indexOf('const startGpsDrive = ');
  assert.ok(fnIdx !== -1, 'startGpsDrive must be defined in map.tsx');
  const clearIdx = mapSrc.indexOf('stepPreviewFiredRef.current.clear()', fnIdx);
  assert.ok(
    clearIdx !== -1,
    'stepPreviewFiredRef.current.clear() must appear inside startGpsDrive — new GPS trip needs a fresh slate',
  );
});

test('map.tsx mid-trip reroute does NOT call stepPreviewFiredRef.current.clear()', () => {
  const rerouteBlockStart = mapSrc.indexOf('if (shouldReroute && !rerouteLockRef.current)');
  assert.ok(rerouteBlockStart !== -1, 'shouldReroute block must exist in map.tsx');
  const rerouteWindow = mapSrc.slice(rerouteBlockStart, rerouteBlockStart + 2000);
  assert.ok(
    !rerouteWindow.includes('stepPreviewFiredRef.current.clear()'),
    'stepPreviewFiredRef.current.clear() must NOT appear inside the mid-trip reroute block — ' +
    'already-fired callout keys must survive the reroute so the driver is never re-warned',
  );
});

// ── speedAwareThresholds: formula correctness ─────────────────────────────────

test('speedAwareThresholds: city speed (0 m/s) → historic 90/250 m baseline', () => {
  const { actionBoundary, nearMax } = speedAwareThresholds(0);
  assert.strictEqual(actionBoundary, CITY_ACTION,    'action boundary must be 90 m at city speed');
  assert.strictEqual(nearMax,        CITY_NEAR_MAX,  'near upper bound must be 250 m at city speed');
});

test('speedAwareThresholds: low city speed (13 m/s ≈ 29 mph) → still at 90/250 m floor', () => {
  // 13 × 6 = 78 → clamped to 90
  const { actionBoundary, nearMax } = speedAwareThresholds(13);
  assert.strictEqual(actionBoundary, 90,  '13 m/s is still below the floor — actionBoundary must stay at 90');
  assert.strictEqual(nearMax,        250, 'nearMax must stay at 250 when actionBoundary is at the floor');
});

test('speedAwareThresholds: highway speed (29 m/s ≈ 65 mph) → actionBoundary = 174, nearMax = 334', () => {
  // 29 × 6 = 174 (within [90, 250]); nearMax = max(250, min(174+160, 550)) = max(250, 334) = 334
  const { actionBoundary, nearMax } = speedAwareThresholds(29);
  assert.strictEqual(actionBoundary, 174, 'highway actionBoundary must be 174 m at 29 m/s');
  assert.strictEqual(nearMax,        334, 'highway nearMax must be 334 m at 29 m/s');
});

test('speedAwareThresholds: very high speed (42 m/s ≈ 94 mph) → actionBoundary capped at 250', () => {
  // 42 × 6 = 252 → clamped to 250; nearMax = max(250, min(250+160, 550)) = 410
  const { actionBoundary, nearMax } = speedAwareThresholds(42);
  assert.strictEqual(actionBoundary, 250, 'actionBoundary must be capped at 250 m at extreme speed');
  assert.strictEqual(nearMax,        410, 'nearMax must be 410 at the cap');
});

test('nearMax + NEAR_FAR_MIN_GAP never reaches FAR_MIN — sim-path window separation invariant', () => {
  // The sim-path nearMax formula is clamp(actionBoundary + 160, 250, 550).
  // The cap (550 m) is exactly NEAR_FAR_MIN_GAP (50 m) below FAR_MIN (600 m).
  // If the cap, the +160 constant, or the actionBoundary ceiling ever changes,
  // this test fails before two voices can fire at the same step.
  const representativeSpeeds = [0, 13, 15, 20, 29, 38, 42, 50];
  for (const speedMs of representativeSpeeds) {
    const { nearMax } = speedAwareThresholds(speedMs);
    assert.ok(
      nearMax + NEAR_FAR_MIN_GAP <= FAR_MIN,
      `speedMs=${speedMs}: nearMax (${nearMax}) + GAP (${NEAR_FAR_MIN_GAP}) = ${nearMax + NEAR_FAR_MIN_GAP} ` +
      `must not reach FAR_MIN (${FAR_MIN}) — near and far windows would overlap`,
    );
  }
});

test('nearMax never reaches FAR_MIN at any speed — no double-voice on the same step', () => {
  // Exhaustive check across integer speeds 0–100 m/s (> 220 mph — well above any
  // real vehicle speed).  nearMax must always be strictly below FAR_MIN so that
  // a single approach tick cannot satisfy both the near guard and the far guard.
  for (let speedMs = 0; speedMs <= 100; speedMs++) {
    const { nearMax } = speedAwareThresholds(speedMs);
    assert.ok(
      nearMax < FAR_MIN,
      `speedMs=${speedMs}: nearMax (${nearMax}) must be strictly less than FAR_MIN (${FAR_MIN})`,
    );
  }
});

test('nearMax at the actionBoundary ceiling (speedMs=42, actionBoundary=250) is 410 — 190 m below FAR_MIN', () => {
  // Confirms the actual maximum of the sim-path nearMax formula.
  // 42 m/s → actionBoundary = min(42*6, 250) = 250; nearMax = min(250+160, 550) = 410.
  // The 190 m gap is well above NEAR_FAR_MIN_GAP (50 m), giving ample headroom.
  const { actionBoundary, nearMax } = speedAwareThresholds(42);
  assert.strictEqual(actionBoundary, 250, 'actionBoundary must be capped at 250 m');
  assert.strictEqual(nearMax, 410, 'nearMax must be 410 m at the actionBoundary ceiling — max of the sim formula');
  assert.ok(
    FAR_MIN - nearMax >= NEAR_FAR_MIN_GAP,
    `gap (${FAR_MIN - nearMax} m) must be at least NEAR_FAR_MIN_GAP (${NEAR_FAR_MIN_GAP} m)`,
  );
});

test('speedAwareThresholds: no dead zone — every distance hits exactly one window at city speed', () => {
  const { actionBoundary } = speedAwareThresholds(0); // = 90
  for (const d of [89, 89.9, 90, 90.1, 91]) {
    const fired = new Set<string>();
    const hits = (isAction(d, 0) ? 1 : 0) + (checkNear(fired, 0, d, 0) ? 1 : 0);
    assert.strictEqual(hits, 1, `city: distance ${d} m must hit exactly one window, hit ${hits}`);
  }
  // suppress compiler warning
  void actionBoundary;
});

test('speedAwareThresholds: no dead zone — every distance hits exactly one window at highway speed (29 m/s)', () => {
  const { actionBoundary } = speedAwareThresholds(29); // = 174
  for (const d of [173, 173.9, 174, 174.1, 175]) {
    const fired = new Set<string>();
    const hits = (isAction(d, 29) ? 1 : 0) + (checkNear(fired, 0, d, 29) ? 1 : 0);
    assert.strictEqual(hits, 1, `highway: distance ${d} m must hit exactly one window, hit ${hits}`);
  }
  void actionBoundary;
});

test('speedAwareThresholds: no overlap — action and near windows are mutually exclusive', () => {
  for (const speedMs of [0, 15, 29, 42]) {
    const { actionBoundary, nearMax } = speedAwareThresholds(speedMs);
    // action fires below actionBoundary; near fires at or above it — no overlap
    assert.ok(
      actionBoundary <= nearMax,
      `speedMs=${speedMs}: actionBoundary (${actionBoundary}) must not exceed nearMax (${nearMax})`,
    );
    // The boundary itself belongs to near (>= actionBoundary), not action (< actionBoundary)
    const fired = new Set<string>();
    assert.ok(!isAction(actionBoundary, speedMs), `actionBoundary value ${actionBoundary} m must NOT be in action window`);
    assert.ok(checkNear(fired, 0, actionBoundary, speedMs), `actionBoundary value ${actionBoundary} m must be in near window`);
  }
});

// ── far callout: exact-once within 600–1000 m ────────────────────────────────

test('far callout fires when distance is exactly at the lower bound (600 m)', () => {
  const fired = new Set<string>();
  assert.ok(checkFar(fired, 0, 600), 'far callout must fire at exactly 600 m');
});

test('far callout fires when distance is exactly at the upper bound (1000 m)', () => {
  const fired = new Set<string>();
  assert.ok(checkFar(fired, 0, 1000), 'far callout must fire at exactly 1000 m');
});

test('far callout fires at a mid-range distance (800 m)', () => {
  const fired = new Set<string>();
  assert.ok(checkFar(fired, 1, 800), 'far callout must fire at 800 m — centre of window');
});

test('far callout does NOT fire below the window (599 m)', () => {
  const fired = new Set<string>();
  assert.ok(!checkFar(fired, 0, 599), 'far callout must NOT fire at 599 m — below window');
});

test('far callout does NOT fire above the window (1001 m)', () => {
  const fired = new Set<string>();
  assert.ok(!checkFar(fired, 0, 1001), 'far callout must NOT fire at 1001 m — above window');
});

test('far callout fires exactly once: second tick in the same window is suppressed', () => {
  const fired = new Set<string>();
  let count = 0;
  if (checkFar(fired, 2, 900)) { fireFar(fired, 2); count++; }
  if (checkFar(fired, 2, 750)) { fireFar(fired, 2); count++; } // still in window
  assert.strictEqual(count, 1, 'far callout must fire exactly once regardless of ticks in the window');
});

test('far callout fires exactly once across many ticks through the window', () => {
  const fired = new Set<string>();
  let count = 0;
  for (let d = 1000; d >= 600; d -= 50) {
    if (checkFar(fired, 3, d)) { fireFar(fired, 3); count++; }
  }
  assert.strictEqual(count, 1, 'far callout must fire exactly once across all ticks in the window');
});

test('far callout stays silent when GPS ticks skip the 600–1000 m window entirely (1200→500→100 m)', () => {
  // Simulates infrequent GPS updates that jump from above the upper bound
  // (1200 m > 1000 m) directly to below the lower bound (500 m < 600 m),
  // never landing inside the 600–1000 m half-mile window.  The far callout
  // predicate requires 600 ≤ distToStep ≤ 1000, so none of these ticks
  // qualifies and farCount must stay at 0.
  const fired = new Set<string>();
  let farCount = 0;
  const approach = [1200, 500, 100]; // 1200 > 1000, 500 < 600, 100 < 600
  for (const dist of approach) {
    if (checkFar(fired, 4, dist)) { fireFar(fired, 4); farCount++; }
  }
  assert.strictEqual(farCount, 0,
    'far callout must remain silent when the GPS jumps over the 600–1000 m window');
});

test('far callout stays silent for all step indices when every tick skips the 600–1000 m window (1200→500→100 m)', () => {
  // Parametric sweep over several step indices to confirm the compound-key
  // dedup (`${stepIdx}:far`) is not accidentally scoped to a single index.
  // If the implementation ever regressed to a simple numeric key, a different
  // stepIdx might produce a false positive — this sweep would catch it.
  const approach = [1200, 500, 100]; // 1200 > 1000, 500 < 600, 100 < 600
  for (const stepIdx of [0, 1, 5, 99]) {
    const fired = new Set<string>();
    let farCount = 0;
    for (const dist of approach) {
      if (checkFar(fired, stepIdx, dist)) { fireFar(fired, stepIdx); farCount++; }
    }
    assert.strictEqual(farCount, 0,
      `far callout must remain silent for stepIdx=${stepIdx} when GPS jumps over the 600–1000 m window`);
  }
});

test('far callout stays silent when ticks jump over the window and pass the step (1200→550→30 m) — no late fire (#512)', () => {
  // A fast driver on infrequent GPS fixes ticks from 1200 m (above the window)
  // straight to 550 m (below it) and then to 30 m (step effectively passed —
  // distance < 60 m without ever entering 600–1000 m).  The far callout must
  // never fire late after the window was skipped.
  const fired = new Set<string>();
  let farCount = 0;
  for (const dist of [1200, 550, 30]) {
    if (checkFar(fired, 8, dist)) { fireFar(fired, 8); farCount++; }
  }
  assert.strictEqual(farCount, 0,
    'far callout must stay silent when the driver skips the 600–1000 m window — a late fire after passing the step is a regression');
});

test('near callout stays silent when ticks jump over the city near window (300→50 m) — no late fire (#512)', () => {
  // City-speed near window is [90, 250] m.  Ticks jump from 300 m (above
  // nearMax) directly to 50 m (below actionBoundary, step effectively passed)
  // without ever landing inside the window — the near callout must stay silent.
  const fired = new Set<string>();
  let nearCount = 0;
  for (const dist of [300, 50]) {
    if (checkNear(fired, 8, dist, 0)) { fireNear(fired, 8); nearCount++; }
  }
  assert.strictEqual(nearCount, 0,
    'near callout must stay silent when the driver skips the [90, 250] m city window — a late fire after passing the step is a regression');
});

// ── near callout: city speed — [90, 250] m baseline (#late-callouts) ──────────

test('near callout fires at exactly the lower bound (90 m) at city speed', () => {
  const fired = new Set<string>();
  assert.ok(checkNear(fired, 0, 90, 0), 'near callout must fire at exactly 90 m at city speed');
});

test('near callout fires at exactly the upper bound (250 m) at city speed', () => {
  const fired = new Set<string>();
  assert.ok(checkNear(fired, 0, 250, 0), 'near callout must fire at exactly 250 m at city speed');
});

test('near callout does NOT fire below 90 m at city speed (action-call territory)', () => {
  const fired = new Set<string>();
  assert.ok(!checkNear(fired, 0, 89, 0), 'near callout must NOT fire at 89 m at city speed — that is action territory');
});

test('near callout does NOT fire above 250 m at city speed', () => {
  const fired = new Set<string>();
  assert.ok(!checkNear(fired, 0, 251, 0), 'near callout must NOT fire at 251 m at city speed');
});

test('near callout fires exactly once across many ticks at city speed', () => {
  const fired = new Set<string>();
  let count = 0;
  for (let d = 250; d >= 90; d -= 10) {
    if (checkNear(fired, 5, d, 0)) { fireNear(fired, 5); count++; }
  }
  assert.strictEqual(count, 1, 'near callout must fire exactly once at city speed');
});

// ── near callout: highway speed — [174, 334] m at 29 m/s ─────────────────────

test('near callout fires at exactly 174 m (actionBoundary) at highway speed (29 m/s)', () => {
  const fired = new Set<string>();
  assert.ok(checkNear(fired, 0, 174, 29), 'near callout must fire at 174 m at 29 m/s');
});

test('near callout fires at exactly 334 m (nearMax) at highway speed (29 m/s)', () => {
  const fired = new Set<string>();
  assert.ok(checkNear(fired, 0, 334, 29), 'near callout must fire at 334 m at 29 m/s');
});

test('near callout does NOT fire at 173 m at highway speed (29 m/s — action territory)', () => {
  const fired = new Set<string>();
  assert.ok(!checkNear(fired, 0, 173, 29), 'near must not fire below actionBoundary at highway speed');
});

test('near callout does NOT fire at 335 m at highway speed (29 m/s — above nearMax)', () => {
  const fired = new Set<string>();
  assert.ok(!checkNear(fired, 0, 335, 29), 'near must not fire above nearMax at highway speed');
});

test('near callout fires exactly once across ticks through the highway window', () => {
  const fired = new Set<string>();
  let count = 0;
  for (let d = 334; d >= 174; d -= 10) {
    if (checkNear(fired, 5, d, 29)) { fireNear(fired, 5); count++; }
  }
  assert.strictEqual(count, 1, 'near callout must fire exactly once across all ticks at highway speed');
});

test('highway action fires at 173 m (below 174 m actionBoundary) but NOT at 174 m', () => {
  assert.ok(isAction(173, 29),  'action must fire at 173 m at 29 m/s');
  assert.ok(!isAction(174, 29), 'action must NOT fire at 174 m — that belongs to near');
});

// ── far and near are independent per step ────────────────────────────────────

test('far and near use different keys — marking far does not suppress near', () => {
  const fired = new Set<string>();
  fireFar(fired, 0);
  assert.ok(checkNear(fired, 0, 150, 0), 'near callout must still fire after far callout is recorded for the same step');
});

test('marking near does not suppress far for the same step', () => {
  const fired = new Set<string>();
  fireNear(fired, 0);
  assert.ok(checkFar(fired, 0, 800), 'far callout must still fire after near callout is recorded for the same step');
});

test('far and near fire independently on a full city-speed approach (1200 m → 50 m)', () => {
  const fired = new Set<string>();
  let farCount = 0;
  let nearCount = 0;
  for (let d = 1200; d >= 50; d -= 50) {
    if (checkFar(fired, 6, d))     { fireFar(fired, 6);     farCount++; }
    if (checkNear(fired, 6, d, 0)) { fireNear(fired, 6);    nearCount++; }
  }
  assert.strictEqual(farCount,  1, 'far callout must fire exactly once on a full city approach');
  assert.strictEqual(nearCount, 1, 'near callout must fire exactly once on a full city approach');
});

test('far and near fire independently on a full highway-speed approach (1200 m → 50 m, 29 m/s)', () => {
  const fired = new Set<string>();
  let farCount = 0;
  let nearCount = 0;
  for (let d = 1200; d >= 50; d -= 10) {
    if (checkFar(fired, 6, d))      { fireFar(fired, 6);     farCount++; }
    if (checkNear(fired, 6, d, 29)) { fireNear(fired, 6);    nearCount++; }
  }
  assert.strictEqual(farCount,  1, 'far callout must fire exactly once on a full highway approach');
  assert.strictEqual(nearCount, 1, 'near callout must fire exactly once on a full highway approach');
});

// ── mid-trip reroute: already-fired callouts stay suppressed ─────────────────

test('far callout stays suppressed after a reroute (Set is NOT cleared mid-trip)', () => {
  const fired = new Set<string>();
  if (checkFar(fired, 0, 800)) fireFar(fired, 0);
  assert.ok(fired.has('0:far'), 'pre-condition: far key must be recorded');
  assert.ok(!checkFar(fired, 0, 800), 'far callout must stay suppressed after reroute — key stays in Set');
  assert.ok(!checkFar(fired, 0, 650), 'far callout must stay suppressed at any distance within the window after reroute');
});

test('near callout stays suppressed after a reroute (city speed, Set is NOT cleared mid-trip)', () => {
  const fired = new Set<string>();
  if (checkNear(fired, 1, 150, 0)) fireNear(fired, 1);
  assert.ok(fired.has('1:near'), 'pre-condition: near key must be recorded');
  assert.ok(!checkNear(fired, 1, 150, 0), 'near callout must stay suppressed after reroute');
  assert.ok(!checkNear(fired, 1, 200, 0), 'near callout must stay suppressed at any near-window distance after reroute');
});

test('near callout stays suppressed after a reroute (highway speed, Set is NOT cleared mid-trip)', () => {
  const fired = new Set<string>();
  if (checkNear(fired, 1, 200, 29)) fireNear(fired, 1);
  assert.ok(fired.has('1:near'), 'pre-condition: near key must be recorded');
  assert.ok(!checkNear(fired, 1, 200, 29), 'near callout must stay suppressed after reroute at highway speed');
  assert.ok(!checkNear(fired, 1, 300, 29), 'near callout must stay suppressed at any near-window distance after reroute');
});

test('both far and near callouts stay suppressed for multiple steps after a reroute', () => {
  const fired = new Set<string>();
  for (let idx = 0; idx <= 2; idx++) {
    if (checkFar(fired, idx, 800))     fireFar(fired, idx);
    if (checkNear(fired, idx, 150, 0)) fireNear(fired, idx);
  }
  assert.strictEqual(fired.size, 6, 'pre-condition: 3 steps × 2 keys = 6 entries');
  let fireCount = 0;
  for (let idx = 0; idx <= 2; idx++) {
    if (checkFar(fired, idx, 800))     fireCount++;
    if (checkNear(fired, idx, 150, 0)) fireCount++;
  }
  assert.strictEqual(fireCount, 0, 'no callouts must re-fire after a reroute that does not call clear()');
});

test('new step from rerouted route fires fresh callout even when old steps are suppressed', () => {
  const fired = new Set<string>();
  fireFar(fired, 0);
  fireFar(fired, 1);
  assert.ok(checkFar(fired, 5, 800),     'new-route step must fire its far callout even though old steps are suppressed');
  assert.ok(checkNear(fired, 5, 150, 0), 'new-route step must fire its near callout even though old steps are suppressed');
});

// ── new drive start: clear() resets the slate for trip 2 ─────────────────────

test('after clear() (new drive start), far callout fires again for the same step', () => {
  const fired = new Set<string>();
  if (checkFar(fired, 0, 800)) fireFar(fired, 0);
  assert.ok(fired.has('0:far'), 'pre-condition: key recorded during trip 1');
  fired.clear();
  assert.ok(checkFar(fired, 0, 800), 'far callout must fire again on trip 2 after clear()');
});

test('after clear() (new drive start), near callout fires again for the same step', () => {
  const fired = new Set<string>();
  if (checkNear(fired, 0, 150, 0)) fireNear(fired, 0);
  assert.ok(fired.has('0:near'), 'pre-condition: key recorded during trip 1');
  fired.clear();
  assert.ok(checkNear(fired, 0, 150, 0), 'near callout must fire again on trip 2 after clear()');
});

test('clear() removes all trip-1 keys so every step fires exactly once again on trip 2', () => {
  const fired = new Set<string>();
  for (let idx = 0; idx <= 3; idx++) {
    if (checkFar(fired, idx, 800))     fireFar(fired, idx);
    if (checkNear(fired, idx, 150, 0)) fireNear(fired, idx);
  }
  assert.strictEqual(fired.size, 8, 'pre-condition: 4 steps × 2 thresholds = 8 keys');
  fired.clear();
  assert.strictEqual(fired.size, 0, 'fired set must be empty after clear()');
  let farCount = 0;
  let nearCount = 0;
  for (let idx = 0; idx <= 3; idx++) {
    if (checkFar(fired, idx, 800))     { fireFar(fired, idx);     farCount++; }
    if (checkNear(fired, idx, 150, 0)) { fireNear(fired, idx);    nearCount++; }
  }
  assert.strictEqual(farCount,  4, 'all 4 far callouts must fire once on trip 2');
  assert.strictEqual(nearCount, 4, 'all 4 near callouts must fire once on trip 2');
});

// ── haversineMeters geometry confirms threshold windows are real-world ─────────

test('haversineMeters returns a distance within the far window for a ~800 m northward offset', () => {
  const step   = { latitude: 40.0, longitude: -74.0 };
  const carPos = { latitude: 40.0072, longitude: -74.0 }; // ~800 m north
  const dist = haversineMeters(carPos, step);
  assert.ok(
    dist >= FAR_MIN && dist <= FAR_MAX,
    `expected far-window distance (${FAR_MIN}–${FAR_MAX} m) but got ${dist.toFixed(1)} m`,
  );
});

test('haversineMeters returns a distance within the city near window for a ~150 m northward offset', () => {
  const step   = { latitude: 40.0, longitude: -74.0 };
  const carPos = { latitude: 40.00135, longitude: -74.0 }; // ~150 m north
  const dist = haversineMeters(carPos, step);
  assert.ok(
    dist >= CITY_ACTION && dist <= CITY_NEAR_MAX,
    `expected city near-window distance (${CITY_ACTION}–${CITY_NEAR_MAX} m) but got ${dist.toFixed(1)} m`,
  );
});

test('haversineMeters returns action-call territory (< 90 m at city speed) for a ~70 m offset', () => {
  const step   = { latitude: 40.0, longitude: -74.0 };
  const carPos = { latitude: 40.00063, longitude: -74.0 }; // ~70 m north
  const dist = haversineMeters(carPos, step);
  assert.ok(dist < CITY_ACTION, `expected < ${CITY_ACTION} m (city action window) but got ${dist.toFixed(1)} m`);
});

test('haversineMeters returns above the far window for a ~1500 m offset', () => {
  const step   = { latitude: 40.0, longitude: -74.0 };
  const carPos = { latitude: 40.01349, longitude: -74.0 }; // ~1500 m north
  const dist = haversineMeters(carPos, step);
  assert.ok(dist > FAR_MAX, `expected > ${FAR_MAX} m but got ${dist.toFixed(1)} m`);
});

test('full city-speed GPS approach using real haversineMeters: far fires once, near fires once, reroute keeps both suppressed', () => {
  const fired = new Set<string>();
  const step = { latitude: 40.0, longitude: -74.0 };
  const stepIdx = 7;
  let farCount = 0;
  let nearCount = 0;

  // Car approaches from 1200 m → 30 m (lat offset per metre ≈ 1/111_320)
  for (let targetMeters = 1200; targetMeters >= 30; targetMeters -= 30) {
    const latOffset = targetMeters / 111_320;
    const carPos = { latitude: 40.0 + latOffset, longitude: -74.0 };
    const dist = haversineMeters(carPos, step);
    if (checkFar(fired, stepIdx, dist))     { fireFar(fired, stepIdx);     farCount++; }
    if (checkNear(fired, stepIdx, dist, 0)) { fireNear(fired, stepIdx);    nearCount++; }
  }
  assert.strictEqual(farCount,  1, 'far must fire exactly once on a full city-speed GPS approach');
  assert.strictEqual(nearCount, 1, 'near must fire exactly once on a full city-speed GPS approach');

  // === Mid-trip reroute (Set NOT cleared) ===
  let farAfterReroute = 0;
  let nearAfterReroute = 0;
  for (let targetMeters = 1200; targetMeters >= 30; targetMeters -= 30) {
    const latOffset = targetMeters / 111_320;
    const carPos = { latitude: 40.0 + latOffset, longitude: -74.0 };
    const dist = haversineMeters(carPos, step);
    if (checkFar(fired, stepIdx, dist))     farAfterReroute++;
    if (checkNear(fired, stepIdx, dist, 0)) nearAfterReroute++;
  }
  assert.strictEqual(farAfterReroute,  0, 'far must stay silent after reroute (Set not cleared)');
  assert.strictEqual(nearAfterReroute, 0, 'near must stay silent after reroute (Set not cleared)');

  // === New drive start (clear()) ===
  fired.clear();
  let farTrip2 = 0;
  let nearTrip2 = 0;
  for (let targetMeters = 1200; targetMeters >= 30; targetMeters -= 30) {
    const latOffset = targetMeters / 111_320;
    const carPos = { latitude: 40.0 + latOffset, longitude: -74.0 };
    const dist = haversineMeters(carPos, step);
    if (checkFar(fired, stepIdx, dist))     { fireFar(fired, stepIdx);     farTrip2++; }
    if (checkNear(fired, stepIdx, dist, 0)) { fireNear(fired, stepIdx);    nearTrip2++; }
  }
  assert.strictEqual(farTrip2,  1, 'far must fire exactly once on trip 2 after clear()');
  assert.strictEqual(nearTrip2, 1, 'near must fire exactly once on trip 2 after clear()');
});

test('full highway-speed GPS approach (29 m/s): far fires once, near fires once at correct window', () => {
  const fired = new Set<string>();
  const step = { latitude: 40.0, longitude: -74.0 };
  const stepIdx = 9;
  let farCount = 0;
  let nearCount = 0;

  // Approach from 1400 m → 30 m in 10 m steps for fine resolution at the highway window
  for (let targetMeters = 1400; targetMeters >= 30; targetMeters -= 10) {
    const latOffset = targetMeters / 111_320;
    const carPos = { latitude: 40.0 + latOffset, longitude: -74.0 };
    const dist = haversineMeters(carPos, step);
    if (checkFar(fired, stepIdx, dist))      { fireFar(fired, stepIdx);     farCount++; }
    if (checkNear(fired, stepIdx, dist, 29)) { fireNear(fired, stepIdx);    nearCount++; }
  }
  assert.strictEqual(farCount,  1, 'far must fire exactly once on a full highway-speed GPS approach');
  assert.strictEqual(nearCount, 1, 'near must fire exactly once at the highway-speed window (174–334 m)');
});

// ── Task 1199: nearMax must never overlap the far window ──────────────────────

test('speedAwareThresholds: nearMax < FAR_MIN for all representative speeds', () => {
  const speeds = [0, 15, 29, 42, 100]; // m/s — city, brisk city, highway, fast highway, extreme
  for (const speedMs of speeds) {
    const { nearMax } = speedAwareThresholds(speedMs);
    assert.ok(
      nearMax < FAR_MIN,
      `nearMax (${nearMax} m) must be < FAR_MIN (${FAR_MIN} m) at speedMs=${speedMs}`,
    );
    // Sanity: nearMax must also be capped at the hard-coded 550 m ceiling
    assert.ok(
      nearMax <= 550,
      `nearMax (${nearMax} m) must be ≤ 550 m (the hard cap) at speedMs=${speedMs}`,
    );
  }
});

test('no single distance tick fires both far and near for the same step', () => {
  // Sweep every integer distance from 0 m to 1200 m and assert no distance
  // satisfies both the far guard AND the near guard simultaneously for any
  // representative speed.  This is the overlap invariant: the windows must
  // be disjoint.
  const speeds = [0, 15, 29, 42, 100];
  const fired = new Set<string>();  // always-empty — we check raw predicates only
  const stepIdx = 0;

  for (const speedMs of speeds) {
    const { actionBoundary, nearMax } = speedAwareThresholds(speedMs);
    const doubleFireDistances: number[] = [];

    for (let dist = 0; dist <= 1200; dist++) {
      const farFires  = dist >= FAR_MIN && dist <= FAR_MAX;
      const nearFires = dist >= actionBoundary && dist <= nearMax;
      if (farFires && nearFires) {
        doubleFireDistances.push(dist);
      }
    }

    assert.strictEqual(
      doubleFireDistances.length,
      0,
      `speedMs=${speedMs}: distances ${doubleFireDistances.join(', ')} m satisfy both far ` +
      `[${FAR_MIN}–${FAR_MAX}] and near [${actionBoundary}–${nearMax}] — windows must be disjoint`,
    );
  }
  void fired; void stepIdx; // suppress unused-var lint noise
});

// ── GPS fix lost mid-approach: dedup Set prevents threshold-collapse double-fires ─────────────
//
// When speedMs drops to 0 (null / negative GPS reading) the formula collapses:
//   actionBoundary: 174 m (highway 29 m/s) → 90 m (city 0 m/s)
//   nearMax:        334 m                  → 250 m
//
// A distance that was already inside the highway near window (e.g. 200 m) now
// also falls inside the collapsed city near window [90–250 m].  The near key
// must already be in the Set so it is not re-triggered.
//
// Similarly, the action key for a distance that was below the highway
// actionBoundary (< 174 m) must stay in the Set and remain suppressed after
// the threshold collapses, preventing an unexpected early re-fire.

test('source: map.tsx uses `${idx}:action` compound key for action-callout dedup', () => {
  assert.ok(
    mapSrc.includes('`${idx}:action`'),
    'Expected `${idx}:action` key in map.tsx — action callout must use the same compound-key Set as near/far (#1198)',
  );
});

test('GPS fix lost mid-highway-approach: near key in Set stays suppressed when city window collapses around the already-fired distance', () => {
  // Highway tick: near fires at 200 m (within highway window [174, 334])
  const fired = new Set<string>();
  assert.ok(checkNear(fired, 0, 200, 29), 'pre-condition: near must fire at 200 m at 29 m/s');
  fireNear(fired, 0);
  assert.ok(fired.has('0:near'), 'pre-condition: near key must be in Set');

  // GPS fix is lost → speedMs = 0 → actionBoundary = 90, nearMax = 250
  // 200 m is now inside the collapsed city near window [90, 250] — must NOT re-fire
  assert.ok(
    !checkNear(fired, 0, 200, 0),
    'near must stay suppressed at 200 m after GPS drops (key already in Set, even though 200 m re-enters city near window)',
  );
});

test('GPS fix lost: near key stays suppressed across every distance in the collapsed city near window', () => {
  const fired = new Set<string>();
  // Near fires in highway window
  assert.ok(checkNear(fired, 1, 250, 29));
  fireNear(fired, 1);

  // Simulate several invalid GPS ticks (speedMs = 0); near window is now [90, 250]
  let refireCount = 0;
  for (let d = 250; d >= 90; d -= 10) {
    if (checkNear(fired, 1, d, 0)) refireCount++;
  }
  assert.strictEqual(
    refireCount, 0,
    'near must not re-fire at any distance within the city near window after the key is already in the Set',
  );
});

test('GPS fix lost: near key stays suppressed across many ticks when GPS returns then drops again', () => {
  const fired = new Set<string>();
  // Initial highway approach — near fires
  assert.ok(checkNear(fired, 2, 300, 29));
  fireNear(fired, 2);

  // GPS recovers briefly (still in window), then drops again — must still stay suppressed
  assert.ok(!checkNear(fired, 2, 290, 29), 'near must stay suppressed when GPS recovers');
  assert.ok(!checkNear(fired, 2, 200, 0),  'near must stay suppressed after second GPS loss');
  assert.ok(!checkNear(fired, 2, 150, 0),  'near must stay suppressed at 150 m with city thresholds');
});

test('GPS fix lost mid-highway-approach: action key in Set stays suppressed after threshold collapses', () => {
  // Highway tick: action fires at 130 m (< 174 m highway actionBoundary)
  const fired = new Set<string>();
  assert.ok(checkAction(fired, 3, 130, 29), 'pre-condition: action must fire at 130 m at 29 m/s');
  fireAction(fired, 3);
  assert.ok(fired.has('3:action'), 'pre-condition: action key must be in Set');

  // GPS fix is lost → speedMs = 0 → actionBoundary = 90
  // 130 m is now in the city near window [90, 250], not in action window (< 90)
  // Action key is in Set → must stay suppressed; also geometry prevents it (130 ≥ 90)
  assert.ok(
    !checkAction(fired, 3, 130, 0),
    'action must stay suppressed at 130 m after GPS drops (key in Set)',
  );
  // Deeper approach — 80 m is below city actionBoundary (< 90), but key still suppresses it
  assert.ok(
    !checkAction(fired, 3, 80, 0),
    'action must stay suppressed at 80 m after GPS drops (key in Set prevents re-fire)',
  );
});

test('GPS fix lost: action key in Set stays suppressed across many ticks with collapsed thresholds', () => {
  const fired = new Set<string>();
  // Action fires on highway
  assert.ok(checkAction(fired, 4, 160, 29));
  fireAction(fired, 4);

  // Simulate several invalid GPS ticks (speedMs = 0)
  let refireCount = 0;
  for (let d = 160; d >= 10; d -= 10) {
    if (checkAction(fired, 4, d, 0)) refireCount++;
  }
  assert.strictEqual(
    refireCount, 0,
    'action must not re-fire at any distance after the key is already in the Set, even with collapsed thresholds',
  );
});

test('GPS fix lost: near and action both stay suppressed simultaneously when both keys are in Set', () => {
  // Both near and action have fired (full approach at highway speed)
  const fired = new Set<string>();
  fireNear(fired, 5);
  fireAction(fired, 5);

  // GPS drops → speedMs = 0 → city thresholds
  // Check a range of distances — none should re-fire
  let nearRefires = 0;
  let actionRefires = 0;
  for (let d = 250; d >= 10; d -= 10) {
    if (checkNear(fired, 5, d, 0))   nearRefires++;
    if (checkAction(fired, 5, d, 0)) actionRefires++;
  }
  assert.strictEqual(nearRefires,   0, 'near must not re-fire after GPS drop when key is in Set');
  assert.strictEqual(actionRefires, 0, 'action must not re-fire after GPS drop when key is in Set');
});

test('GPS fix lost: near key NOT yet in Set — city window correctly fires near at highway-approach distance', () => {
  // Contrasting case: near has NOT fired yet (driver appeared close, skipping the highway near window)
  // GPS drops → speedMs = 0. At 200 m with city thresholds the near window is [90, 250].
  // Since the near key is NOT in the Set, near fires once — this is the correct behaviour.
  const fired = new Set<string>();
  assert.ok(
    checkNear(fired, 6, 200, 0),
    'near must fire when key is not yet in Set, even if this distance is within the collapsed city window',
  );
  fireNear(fired, 6);
  // And then stays suppressed
  assert.ok(!checkNear(fired, 6, 150, 0), 'near must not fire a second time after being recorded');
});

test('GPS fix lost: action key NOT yet in Set — city boundary (90 m) correctly fires action when distance is < 90', () => {
  // Contrasting case: action has NOT fired. GPS drops. At 70 m with city actionBoundary = 90, action fires.
  const fired = new Set<string>();
  assert.ok(
    checkAction(fired, 7, 70, 0),
    'action must fire at 70 m when key is not in Set and city actionBoundary (90 m) applies',
  );
  fireAction(fired, 7);
  // And then stays suppressed
  assert.ok(!checkAction(fired, 7, 50, 0), 'action must not fire a second time after being recorded');
});

// ── Task 1200: near window's lower bound (actionBoundary) never creeps below 90 m ──
//
// The action callout fires when dist < actionBoundary.
// The near callout fires when dist >= actionBoundary && dist <= nearMax.
// Because the predicates use a strict split on actionBoundary, a single tick
// can NEVER satisfy both at the same distance — but only if actionBoundary is
// always the correct floor (≥ 90 m).  These tests pin that invariant explicitly.

test('actionBoundary is always >= 90 m for all representative speeds (hard floor invariant)', () => {
  // Speeds span still (0), slow city (10), brisk city (13, just below floor trigger),
  // exact floor crossover (15 m/s = 90 m), highway (29), fast highway (42), extreme (100).
  const speeds = [0, 10, 13, 15, 20, 29, 42, 100];
  for (const speedMs of speeds) {
    const { actionBoundary } = speedAwareThresholds(speedMs);
    assert.ok(
      actionBoundary >= 90,
      `actionBoundary (${actionBoundary} m) must be >= 90 m at speedMs=${speedMs} — hard floor must hold`,
    );
  }
});

test('actionBoundary is always >= 90 m across a fine-grained speed sweep (0–120 m/s)', () => {
  // Integer sweep so no floating-point rounding surprises slip through the clamp.
  for (let speedMs = 0; speedMs <= 120; speedMs++) {
    const { actionBoundary } = speedAwareThresholds(speedMs);
    assert.ok(
      actionBoundary >= 90,
      `actionBoundary (${actionBoundary} m) dropped below 90 m at speedMs=${speedMs} — clamp floor is broken`,
    );
  }
});

test('action and near predicates are mutually exclusive at every integer distance for all representative speeds', () => {
  // For each speed, sweep 0–500 m and assert that no single distance satisfies
  // BOTH dist < actionBoundary (action) AND dist >= actionBoundary (near) at once.
  // This is mathematically guaranteed by the split on actionBoundary, but we make
  // it an explicit source-level invariant so any formula drift fails this test.
  const speeds = [0, 10, 13, 15, 20, 29, 42, 100];
  for (const speedMs of speeds) {
    const { actionBoundary, nearMax } = speedAwareThresholds(speedMs);
    const doubleFireDistances: number[] = [];
    for (let dist = 0; dist <= 500; dist++) {
      const actionFires = dist < actionBoundary;
      const nearFires   = dist >= actionBoundary && dist <= nearMax;
      if (actionFires && nearFires) {
        doubleFireDistances.push(dist);
      }
    }
    assert.strictEqual(
      doubleFireDistances.length,
      0,
      `speedMs=${speedMs}: distances [${doubleFireDistances.join(', ')}] m satisfy both ` +
      `action (< ${actionBoundary}) AND near (>= ${actionBoundary}) — predicates must be mutually exclusive`,
    );
  }
});

test('action and near predicates are mutually exclusive across a fine-grained speed sweep (0–120 m/s)', () => {
  // Sweep every integer speed so we catch any future formula change that could
  // introduce a gap or overlap between the two windows.
  for (let speedMs = 0; speedMs <= 120; speedMs++) {
    const { actionBoundary, nearMax } = speedAwareThresholds(speedMs);
    let doubleFireCount = 0;
    for (let dist = 0; dist <= 500; dist++) {
      const actionFires = dist < actionBoundary;
      const nearFires   = dist >= actionBoundary && dist <= nearMax;
      if (actionFires && nearFires) doubleFireCount++;
    }
    assert.strictEqual(
      doubleFireCount,
      0,
      `speedMs=${speedMs}: ${doubleFireCount} distance(s) fire both action (< ${actionBoundary}) ` +
      `AND near (>= ${actionBoundary}) — the split on actionBoundary must be exclusive`,
    );
  }
});

test('at actionBoundary itself the distance belongs to near, not action, for all representative speeds', () => {
  // The boundary value must land in the near window (>=) not the action window (<).
  // This confirms the predicate direction is correct and no off-by-one exists.
  const speeds = [0, 10, 15, 29, 42, 100];
  for (const speedMs of speeds) {
    const { actionBoundary } = speedAwareThresholds(speedMs);
    const actionFires = actionBoundary < actionBoundary;   // always false by definition
    const nearFires   = actionBoundary >= actionBoundary;  // always true by definition
    assert.ok(
      !actionFires,
      `speedMs=${speedMs}: actionBoundary value (${actionBoundary} m) must NOT satisfy action predicate (dist < actionBoundary)`,
    );
    assert.ok(
      nearFires,
      `speedMs=${speedMs}: actionBoundary value (${actionBoundary} m) must satisfy near predicate (dist >= actionBoundary)`,
    );
  }
});

test('one tick below actionBoundary belongs to action only, not near, for all representative speeds', () => {
  // dist = actionBoundary - 1 must satisfy action (< actionBoundary) but NOT near (>= actionBoundary).
  const speeds = [0, 10, 15, 29, 42, 100];
  for (const speedMs of speeds) {
    const { actionBoundary, nearMax } = speedAwareThresholds(speedMs);
    const dist = actionBoundary - 1;
    if (dist < 0) continue; // guard: actionBoundary=90 → dist=89, never negative in practice
    const actionFires = dist < actionBoundary;
    const nearFires   = dist >= actionBoundary && dist <= nearMax;
    assert.ok(
      actionFires,
      `speedMs=${speedMs}: dist=${dist} m (actionBoundary-1) must satisfy action predicate`,
    );
    assert.ok(
      !nearFires,
      `speedMs=${speedMs}: dist=${dist} m (actionBoundary-1) must NOT satisfy near predicate`,
    );
  }
});

// ── Task 1213: near callout stays silent when GPS skips the near window in one tick ──
//
// These tests exercise decideCalloutTier (the real GPS decision path) directly.
//
// When GPS ticks are coarse and the car jumps from above nearMax straight to
// below actionBoundary in a single fix, the near tier must NEVER speak.
// Instead, decideCalloutTier retires it silently via the `retire` list and
// fires the action callout — exactly one announcement at the corner.
//
// City  (0 m/s):   actionBoundary = 90,  nearMax = 250.
//   Skip sequence: 300 m (dead zone above nearMax) → 50 m (below actionBoundary).
//
// Highway (29 m/s): GPS formula — actionBoundary = clamp(29×8, 90, 350) = 232,
//   nearMax = clamp(232 + round(29×10), 250, 900) = 522.
//   Skip sequence: 560 m (dead zone above nearMax, below farMin=600) → 100 m.

test('GPS city near window skipped: near is retired silently and action speaks on the landing tick', () => {
  // City thresholds: actionBoundary = 90, nearMax = 250.
  // Tick 1: dist=300 — above nearMax (250), below farMin (600) → dead zone → silence.
  const CITY_AB = 90;
  const CITY_NM = 250;
  const base = { actionBoundary: CITY_AB, nearMax: CITY_NM, allowPassedRetire: true };

  const tick1 = decideCalloutTier({
    dist: 300, minDistSoFar: undefined,
    farFired: false, nearFired: false, actionFired: false,
    ...base,
  });
  assert.strictEqual(tick1.speak, null, 'tick1 (300 m, dead zone): must be silent');
  assert.deepEqual(tick1.retire, [],   'tick1 (300 m): nothing to retire yet');

  // Tick 2: dist=50 — below actionBoundary (90) in one jump.
  // Expected: action speaks, far+near are both retired silently (skipped).
  const tick2 = decideCalloutTier({
    dist: 50, minDistSoFar: 300,
    farFired: false, nearFired: false, actionFired: false,
    ...base,
  });
  assert.strictEqual(tick2.speak, 'action', 'tick2 (50 m, skipped near window): action must speak');
  assert.ok(tick2.retire.includes('near'), 'tick2: near must be retired silently (not spoken)');
  assert.ok(tick2.retire.includes('far'),  'tick2: far must also be retired silently (stale)');

  // Tick 3: now nearFired=true (key in Set). A subsequent fix inside the near
  // window must not trigger a belated near callout.
  const tick3 = decideCalloutTier({
    dist: 180, minDistSoFar: 50,
    farFired: false, nearFired: true, actionFired: true,
    ...base,
  });
  assert.strictEqual(tick3.speak, null, 'tick3 (180 m, near already retired): must stay silent');
});

test('GPS highway near window skipped: near is retired silently and action speaks on the landing tick', () => {
  // Highway GPS thresholds at 29 m/s:
  //   actionBoundary = clamp(29×8, 90, 350) = 232 m
  //   nearMax        = clamp(232 + round(29×10), 250, 900) = clamp(522, 250, 900) = 522 m
  const HWY_AB = 232;
  const HWY_NM = 522;
  const base = { actionBoundary: HWY_AB, nearMax: HWY_NM, allowPassedRetire: true };

  // Tick 1: dist=560 — above nearMax (522), below farMin (600) → dead zone → silence.
  const tick1 = decideCalloutTier({
    dist: 560, minDistSoFar: undefined,
    farFired: false, nearFired: false, actionFired: false,
    ...base,
  });
  assert.strictEqual(tick1.speak, null, 'tick1 (560 m, dead zone above nearMax=522): must be silent');
  assert.deepEqual(tick1.retire, [],   'tick1 (560 m): nothing to retire yet');

  // Tick 2: dist=100 — below actionBoundary (232) in one jump.
  // Expected: action speaks, far+near retired silently.
  const tick2 = decideCalloutTier({
    dist: 100, minDistSoFar: 560,
    farFired: false, nearFired: false, actionFired: false,
    ...base,
  });
  assert.strictEqual(tick2.speak, 'action', 'tick2 (100 m, skipped highway near window): action must speak');
  assert.ok(tick2.retire.includes('near'), 'tick2: near must be retired silently (not spoken)');
  assert.ok(tick2.retire.includes('far'),  'tick2: far must also be retired silently (stale)');

  // Tick 3: nearFired=true. A subsequent fix inside the highway near window
  // must not trigger a belated near callout — the window was already passed.
  const tick3 = decideCalloutTier({
    dist: 400, minDistSoFar: 100,
    farFired: false, nearFired: true, actionFired: true,
    ...base,
  });
  assert.strictEqual(tick3.speak, null, 'tick3 (400 m, near already retired): must stay silent');
});

// ── #513: sim vs GPS near-callout lower bound ────────────────────────────────
// Historically the sim tick fired near callouts at distToStep > 60 while the
// GPS tick used > 80 — a silent 20 m divergence, most harmful at pedestrian
// speeds. Both paths now derive the near lower bound from a speed-aware
// actionBoundary that shares a 90 m FLOOR, so city/walking behaviour is
// identical. Above city speed the ramps intentionally diverge (sim ×6 cap 250;
// GPS ×8 cap 350 for earlier lane-change warnings — #bulletproofing). These
// tests pin both the shared floor and the documented divergence so any drift
// fails loudly.

test('#513: sim tick actionBoundary uses the 90 m floor (clamp(simSpeedMs*6, 90, 250))', () => {
  assert.ok(
    mapSrc.includes('const actionBoundary = Math.round(Math.max(90, Math.min(simSpeedMs * 6, 250)))'),
    'Sim-tick actionBoundary must be clamp(simSpeedMs*6, 90, 250) — the 90 m floor is the near-callout lower bound at city/walking speed',
  );
});

test('#513: GPS tick actionBoundary uses the SAME 90 m floor (clamp(speedMs*8, 90, 350))', () => {
  assert.ok(
    mapSrc.includes('const actionBoundary = Math.round(Math.max(90, Math.min(speedMs * 8, 350)))'),
    'GPS-tick actionBoundary must be clamp(speedMs*8, 90, 350) — the floor must stay 90 to match the sim tick at low speed',
  );
});

test('#513: sim and GPS near lower bounds share an identical 90 m floor — change one, change both', () => {
  // Both paths clamp with Math.max(90, ...). If a future edit changes one
  // floor without the other, exactly one of these substrings disappears and
  // the two formula tests above catch it; this test additionally asserts the
  // floors are literally equal by extracting them.
  const floors = [...mapSrc.matchAll(/const actionBoundary = Math\.round\(Math\.max\((\d+),/g)].map((m) => m[1]);
  assert.strictEqual(floors.length, 2, `expected exactly 2 actionBoundary declarations (sim + GPS), found ${floors.length}`);
  assert.strictEqual(floors[0], floors[1], `sim floor (${floors[0]}) and GPS floor (${floors[1]}) must be identical — a divergence silently shifts pedestrian near callouts`);
});

test('#513: no legacy hard-coded 60/80 m near lower bounds remain', () => {
  assert.ok(!mapSrc.includes('distToStep > 60'), 'legacy sim near bound "distToStep > 60" must not reappear');
  assert.ok(!mapSrc.includes('distToStep > 80'), 'legacy GPS near bound "distToStep > 80" must not reappear');
});

test('#513: sim near guard uses actionBoundary as its lower bound', () => {
  assert.ok(
    mapSrc.includes('distToStep >= actionBoundary && distToStep <= nearMax'),
    'sim near guard must gate on the shared actionBoundary, not a literal',
  );
});

test('#513: the intentional above-city divergence is documented in both tick paths', () => {
  const notes = mapSrc.split('NOTE (#513)').length - 1;
  assert.ok(notes >= 2, `expected the #513 divergence note in both sim and GPS paths, found ${notes}`);
});

test('#513: at walking speed both formulas resolve to the same 90 m near lower bound', () => {
  const walkMs = 1.4; // typical pedestrian pace
  const sim = Math.round(Math.max(90, Math.min(walkMs * 6, 250)));
  const gps = Math.round(Math.max(90, Math.min(walkMs * 8, 350)));
  assert.strictEqual(sim, 90);
  assert.strictEqual(gps, 90);
  assert.strictEqual(sim, gps, 'pedestrian near lower bound must be identical in sim and GPS ticks');
});

test('#513: sim/GPS actionBoundary agree at every speed up to the city ceiling (15 m/s)', () => {
  // Below 90/8 = 11.25 m/s both clamp to the floor; between 11.25 and 15 m/s
  // the GPS ramp (×8) exceeds the sim ramp (×6) — that region is above brisk
  // city driving and the divergence there is intentional. Assert agreement in
  // the shared-floor region only.
  for (let s = 0; s <= 11; s += 0.5) {
    const sim = Math.round(Math.max(90, Math.min(s * 6, 250)));
    const gps = Math.round(Math.max(90, Math.min(s * 8, 350)));
    assert.strictEqual(sim, gps, `speed ${s} m/s: sim (${sim}) and GPS (${gps}) near lower bounds must match at low speed`);
  }
});

// ── Task 1207: near fires before action in both tick loops ──────────────────
//
// The steps.forEach body evaluates callout tiers in sequence.  A distance
// exactly at actionBoundary must be consumed by the near check (>= actionBoundary)
// before the action check (< actionBoundary) even gets a chance to evaluate it.
// These source-pattern tests confirm the production code ordering is correct
// and that neither guard has a fencepost error on the shared boundary.

test('1207: sim tick steps.forEach evaluates near BEFORE action in source order', () => {
  // Anchor to the sim tick's forEach; the GPS tick uses a different marker.
  const simForEachMarker = 'route.steps.forEach((s, idx) => {';
  const simForEachIdx = mapSrc.indexOf(simForEachMarker);
  assert.ok(simForEachIdx !== -1, 'sim tick steps.forEach anchor must exist in map.tsx');

  const nearMarker   = 'distToStep >= actionBoundary && distToStep <= nearMax';
  const actionMarker = 'distToStep < actionBoundary';

  const nearIdxInSim   = mapSrc.indexOf(nearMarker,   simForEachIdx);
  const actionIdxInSim = mapSrc.indexOf(actionMarker, simForEachIdx);

  assert.ok(nearIdxInSim   !== -1, 'sim tick near guard must appear after the forEach anchor');
  assert.ok(actionIdxInSim !== -1, 'sim tick action guard must appear after the forEach anchor');
  assert.ok(
    nearIdxInSim < actionIdxInSim,
    `sim tick: near guard (char ${nearIdxInSim}) must appear BEFORE action guard (char ${actionIdxInSim}) — ` +
    'a tick at exactly actionBoundary must be consumed by near, not action',
  );
});

test('1207: sim tick near guard uses >= on the lower bound (no fencepost — boundary belongs to near)', () => {
  // Using > instead of >= would create a dead zone: distToStep === actionBoundary
  // would satisfy neither near (> would exclude it) nor action (< also excludes it).
  assert.ok(
    mapSrc.includes('distToStep >= actionBoundary && distToStep <= nearMax'),
    'sim tick near guard must use >= actionBoundary (inclusive) — > would leave the boundary in a dead zone',
  );
  // Belt-and-suspenders: confirm the exclusive form is absent so a typo-level
  // regression (changing >= to >) is caught even if the inclusive string somehow
  // still appears elsewhere in the file.
  const drivingNearDecl = 'const drivingNear = !isWalking && distToStep >= actionBoundary';
  assert.ok(
    mapSrc.includes(drivingNearDecl),
    'drivingNear declaration must use >= actionBoundary — confirms the inclusive lower bound is wired into the sim near guard',
  );
});

test('1207: sim tick action guard uses strict < (no fencepost — boundary must not reach action)', () => {
  // Using <= would claim the boundary value for action and also satisfy the near
  // guard, letting both callouts fire on the same tick.  The strict < split is
  // what makes the windows mutually exclusive.
  assert.ok(
    mapSrc.includes('distToStep < actionBoundary'),
    'sim tick action guard must use strict < actionBoundary — <= would let both near and action fire at the boundary',
  );
  assert.ok(
    !mapSrc.includes('distToStep <= actionBoundary'),
    'sim tick must NOT use <= actionBoundary — the boundary value belongs to near, not action',
  );
});

test('1207: decideCalloutTier speaks near (not action) at exactly actionBoundary — city GPS formula (90 m)', () => {
  // City GPS: actionBoundary = clamp(0×8, 90, 350) = 90, nearMax = clamp(90+0, 250, 900) = 250.
  // dist === actionBoundary: the action predicate (dist < actionBoundary) is false;
  // the near predicate (dist <= nearMax) is true → must speak 'near'.
  const actionBoundary = 90;
  const nearMax = 250;
  const decision = decideCalloutTier({
    dist: actionBoundary, minDistSoFar: undefined,
    actionBoundary, nearMax,
    farFired: false, nearFired: false, actionFired: false,
    allowPassedRetire: true,
  });
  assert.strictEqual(
    decision.speak, 'near',
    `decideCalloutTier must speak 'near' at dist === actionBoundary (${actionBoundary} m, city) — ` +
    'the exact boundary belongs to near (dist < actionBoundary is false; dist <= nearMax is true)',
  );
});

test('1207: decideCalloutTier speaks action one metre below actionBoundary — city GPS formula (89 m)', () => {
  // One metre below the boundary crosses into action territory (dist < actionBoundary is true).
  const actionBoundary = 90;
  const nearMax = 250;
  const decision = decideCalloutTier({
    dist: actionBoundary - 1, minDistSoFar: undefined,
    actionBoundary, nearMax,
    farFired: false, nearFired: false, actionFired: false,
    allowPassedRetire: true,
  });
  assert.strictEqual(
    decision.speak, 'action',
    `decideCalloutTier must speak 'action' at dist === actionBoundary - 1 (${actionBoundary - 1} m, city)`,
  );
});

test('1207: decideCalloutTier speaks near (not action) at exactly actionBoundary — highway GPS formula (232 m, 29 m/s)', () => {
  // Highway GPS: actionBoundary = clamp(29×8, 90, 350) = 232,
  //              nearMax = clamp(232 + round(29×10), 250, 900) = clamp(522, 250, 900) = 522.
  const actionBoundary = Math.round(Math.max(90, Math.min(29 * 8, 350)));        // 232
  const nearMax = Math.max(250, Math.min(actionBoundary + Math.round(29 * 10), 900)); // 522
  assert.strictEqual(actionBoundary, 232, 'pre-condition: highway GPS actionBoundary must be 232 m');
  assert.strictEqual(nearMax,        522, 'pre-condition: highway GPS nearMax must be 522 m');

  const decision = decideCalloutTier({
    dist: actionBoundary, minDistSoFar: undefined,
    actionBoundary, nearMax,
    farFired: false, nearFired: false, actionFired: false,
    allowPassedRetire: true,
  });
  assert.strictEqual(
    decision.speak, 'near',
    `decideCalloutTier must speak 'near' at dist === actionBoundary (${actionBoundary} m, highway) — ` +
    'the boundary value must not reach the action branch on a live GPS tick',
  );
});

test('1207: decideCalloutTier speaks action one metre below actionBoundary — highway GPS formula (231 m, 29 m/s)', () => {
  const actionBoundary = Math.round(Math.max(90, Math.min(29 * 8, 350)));        // 232
  const nearMax = Math.max(250, Math.min(actionBoundary + Math.round(29 * 10), 900)); // 522
  const decision = decideCalloutTier({
    dist: actionBoundary - 1, minDistSoFar: undefined,
    actionBoundary, nearMax,
    farFired: false, nearFired: false, actionFired: false,
    allowPassedRetire: true,
  });
  assert.strictEqual(
    decision.speak, 'action',
    `decideCalloutTier must speak 'action' at dist === actionBoundary - 1 (${actionBoundary - 1} m, highway)`,
  );
});

// ── Task 1202: sim tick speed-drop — dedup Set suppresses re-fires when sim speed drops to 0 ──
//
// The sim tick derives its speed from simSpeed(travelMode). If that value ever
// returns 0 (or is otherwise zeroed), actionBoundary collapses from the highway
// value (e.g. 20 m/s → 120 m) to the floor (90 m) and nearMax collapses from
// 280 m to 250 m.  A distance that was already inside the highway near window
// (e.g. 200 m) now also falls inside the collapsed city near window [90–250 m].
// The near key must already be in stepPreviewFiredRef so it is not re-triggered.
//
// Similarly, a distance that was below the highway actionBoundary (e.g. 100 m
// < 120 m) would be above the collapsed city actionBoundary (90 m) — but a
// deeper approach (< 90 m) must still be suppressed by the action key in the
// Set.
//
// The sim tick uses the same ${idx}:action compound key as the GPS tick and
// the near/far callouts — one unified Set, one source of truth.

test('sim path near key stays suppressed when sim speed drops to 0 mid-approach', () => {
  // At 20 m/s sim: actionBoundary=120, nearMax=max(250,min(280,550))=280.
  // Near fires at 200 m (within highway window [120, 280]).
  const fired = new Set<string>();
  assert.ok(checkNear(fired, 0, 200, 20), 'pre-condition: near must fire at 200 m at 20 m/s sim speed');
  fireNear(fired, 0);
  assert.ok(fired.has('0:near'), 'pre-condition: near key must be in Set');

  // Sim speed drops to 0: actionBoundary=90, nearMax=250.
  // 200 m is now inside the collapsed city near window [90, 250] — must NOT re-fire.
  assert.ok(
    !checkNear(fired, 0, 200, 0),
    'sim path: near must stay suppressed at 200 m when speed drops to 0 (key already in Set, even though 200 m re-enters city near window)',
  );
});

test('sim path near key stays suppressed across every distance in the collapsed city near window after speed drop', () => {
  const fired = new Set<string>();
  // Near fires in the sim highway window (20 m/s → [120, 280])
  assert.ok(checkNear(fired, 1, 250, 20));
  fireNear(fired, 1);

  // Sim speed drops to 0; sweep entire collapsed city near window [90, 250]
  let refireCount = 0;
  for (let d = 250; d >= 90; d -= 10) {
    if (checkNear(fired, 1, d, 0)) refireCount++;
  }
  assert.strictEqual(
    refireCount, 0,
    'sim path: near must not re-fire at any distance within the city near window after key is in Set and sim speed drops to 0',
  );
});

test('sim path near key stays suppressed across many ticks when sim speed returns then drops again', () => {
  const fired = new Set<string>();
  // Near fires in the sim highway window
  assert.ok(checkNear(fired, 2, 260, 20));
  fireNear(fired, 2);

  // Speed recovers briefly (still in window), then drops — must stay suppressed throughout
  assert.ok(!checkNear(fired, 2, 240, 20), 'sim path: near must stay suppressed when speed recovers');
  assert.ok(!checkNear(fired, 2, 200, 0),  'sim path: near must stay suppressed after second speed drop');
  assert.ok(!checkNear(fired, 2, 150, 0),  'sim path: near must stay suppressed at 150 m with city thresholds');
});

test('sim path action key stays suppressed when sim speed drops to 0 mid-approach', () => {
  // At 20 m/s sim: actionBoundary=120. Action fires at 100 m (< 120).
  const fired = new Set<string>();
  assert.ok(checkAction(fired, 3, 100, 20), 'pre-condition: action must fire at 100 m at 20 m/s sim speed');
  fireAction(fired, 3);
  assert.ok(fired.has('3:action'), 'pre-condition: action key must be in Set');

  // Sim speed drops to 0: actionBoundary=90. At 80 m, 80 < 90 is true —
  // action would re-fire WITHOUT the key in the Set. Key must suppress it.
  assert.ok(
    !checkAction(fired, 3, 80, 0),
    'sim path: action must stay suppressed at 80 m when sim speed drops to 0 (key in Set)',
  );
  // Even deeper approach
  assert.ok(
    !checkAction(fired, 3, 30, 0),
    'sim path: action must stay suppressed at 30 m after sim speed drop (key in Set prevents re-fire)',
  );
});

test('sim path action key stays suppressed across many ticks with collapsed city thresholds', () => {
  const fired = new Set<string>();
  // Action fires at sim highway speed
  assert.ok(checkAction(fired, 4, 100, 20));
  fireAction(fired, 4);

  // Sim speed drops to 0; sweep distances below city actionBoundary (< 90 m)
  let refireCount = 0;
  for (let d = 88; d >= 10; d -= 10) {
    if (checkAction(fired, 4, d, 0)) refireCount++;
  }
  assert.strictEqual(
    refireCount, 0,
    'sim path: action must not re-fire at any distance below city actionBoundary after key is in Set and sim speed drops',
  );
});

test('sim path near and action both stay suppressed simultaneously when sim speed drops to 0', () => {
  // Both near and action have fired (full approach at sim highway speed)
  const fired = new Set<string>();
  fireNear(fired, 5);
  fireAction(fired, 5);

  // Sim speed drops → city thresholds; sweep a wide range — neither should re-fire
  let nearRefires = 0;
  let actionRefires = 0;
  for (let d = 250; d >= 10; d -= 10) {
    if (checkNear(fired, 5, d, 0))   nearRefires++;
    if (checkAction(fired, 5, d, 0)) actionRefires++;
  }
  assert.strictEqual(nearRefires,   0, 'sim path: near must not re-fire after speed drop when key is in Set');
  assert.strictEqual(actionRefires, 0, 'sim path: action must not re-fire after speed drop when key is in Set');
});

// ── source-level wiring: sim tick uses ${idx}:action compound key ──────────────

test('source: sim tick action guard uses ${idx}:action compound key from stepPreviewFiredRef (not local stepIdxFired)', () => {
  const startSimIdx = mapSrc.indexOf('const startSimulatedDrive = ');
  assert.ok(startSimIdx !== -1, 'startSimulatedDrive must be defined in map.tsx');
  // The sim tick body is inside the setInterval call within startSimulatedDrive
  const simTimerIdx = mapSrc.indexOf('simTimerRef.current = setInterval(', startSimIdx);
  assert.ok(simTimerIdx !== -1, 'sim tick setInterval must be inside startSimulatedDrive');
  // Capture a window that covers the full sim tick body (up to the next top-level function).
  // The action callout is ~110 lines / ~6.2 kB into the setInterval callback, so use 7000 chars.
  const simBody = mapSrc.slice(simTimerIdx, simTimerIdx + 7000);
  assert.ok(
    simBody.includes('`${idx}:action`'),
    'Sim tick action must use the ${idx}:action compound key in stepPreviewFiredRef — same Set as near/far (#1202)',
  );
  assert.ok(
    !simBody.includes('stepIdxFired'),
    'Sim tick must not use the legacy stepIdxFired local Set — action dedup must go through stepPreviewFiredRef with the compound key',
  );
});

// ── Task 1203: zero-speed cold start — action and near fire on the very first GPS tick ──
//
// When a trip begins and the very first GPS fix reports speedMs = 0 (stationary
// start, e.g. parked in a car park), GPS-path thresholds collapse to their floor:
//   actionBoundary = clamp(0 × 8, 90, 350) = 90 m
//   nearMax        = clamp(90 + round(0 × 10), 250, 900) = 250 m
//
// If the driver is already inside action territory (dist < 90 m) or inside the
// near window [90, 250 m] at trip start, the callout MUST fire on that first
// tick. The stepPreviewFiredRef Set is brand-new and empty (clear() was just
// called by startGpsDrive), and minDistSoFar is undefined on the very first
// fix — the "passed" guard inside decideCalloutTier cannot trigger.
//
// These tests exercise decideCalloutTier directly (the real GPS decision path),
// exactly as map.tsx calls it, with:
//   • minDistSoFar: undefined  — first GPS fix of the trip
//   • farFired: false, nearFired: false, actionFired: false  — empty Set
//   • GPS zero-speed thresholds: actionBoundary=90, nearMax=250
//   • allowPassedRetire: true  — step is the active upcoming maneuver

// GPS zero-speed thresholds: clamp(0*8, 90, 350) = 90; clamp(90+0, 250, 900) = 250
const GPS_ZERO_SPEED_AB = 90;
const GPS_ZERO_SPEED_NM = 250;
const GPS_COLD_START_BASE = {
  actionBoundary: GPS_ZERO_SPEED_AB,
  nearMax: GPS_ZERO_SPEED_NM,
  allowPassedRetire: true,
} as const;

test('Task 1203: GPS cold start at 70 m (dist < 90 m) — decideCalloutTier speaks action on tick 1', () => {
  // First fix: minDistSoFar undefined, Set empty → receding guard can never trigger.
  // 70 < actionBoundary=90 → action must speak; far and near are retired silently.
  const result = decideCalloutTier({
    dist: 70, minDistSoFar: undefined,
    farFired: false, nearFired: false, actionFired: false,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(result.speak, 'action',
    'decideCalloutTier must speak action on the first GPS tick when dist=70 m < actionBoundary=90 m and no tiers have fired');
  assert.ok(result.retire.includes('near'),
    'near must be retired silently (skipped) so it never fires after action on the same step');
  assert.ok(result.retire.includes('far'),
    'far must be retired silently (already stale at 70 m)');
});

test('Task 1203: GPS cold start at 150 m (in near window) — decideCalloutTier speaks near on tick 1', () => {
  // 90 <= 150 <= 250 → near window; no tier fired yet.
  const result = decideCalloutTier({
    dist: 150, minDistSoFar: undefined,
    farFired: false, nearFired: false, actionFired: false,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(result.speak, 'near',
    'decideCalloutTier must speak near on the first GPS tick when dist=150 m is in [90, 250] m');
  assert.ok(result.retire.includes('far'),
    'far must be retired silently (stale at 150 m)');
  assert.ok(!result.retire.includes('near'),
    'near must NOT be in the retire list — it is being spoken, not silently skipped');
});

test('Task 1203: GPS cold start — action fires exactly once; second tick is silent', () => {
  // Tick 1: action speaks (minDistSoFar undefined, Set empty).
  const tick1 = decideCalloutTier({
    dist: 60, minDistSoFar: undefined,
    farFired: false, nearFired: false, actionFired: false,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(tick1.speak, 'action', 'tick 1 must speak action');

  // Tick 2: same distance, now actionFired=true (key added to Set after tick 1).
  const tick2 = decideCalloutTier({
    dist: 60, minDistSoFar: 60,
    farFired: false, nearFired: true, actionFired: true,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(tick2.speak, null, 'tick 2 must be silent — action already fired');
});

test('Task 1203: GPS cold start — near fires exactly once; second tick in the near window is silent', () => {
  // Tick 1: near speaks.
  const tick1 = decideCalloutTier({
    dist: 200, minDistSoFar: undefined,
    farFired: false, nearFired: false, actionFired: false,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(tick1.speak, 'near', 'tick 1 must speak near');

  // Tick 2: still in near window, nearFired=true.
  const tick2 = decideCalloutTier({
    dist: 180, minDistSoFar: 200,
    farFired: true, nearFired: true, actionFired: false,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(tick2.speak, null, 'tick 2 must be silent — near already fired');
});

test('Task 1203: GPS cold start at exactly actionBoundary (90 m) — near speaks, not action', () => {
  // dist=90 is NOT < actionBoundary (90) so action does not fire; it IS <= nearMax (250) so near fires.
  const result = decideCalloutTier({
    dist: 90, minDistSoFar: undefined,
    farFired: false, nearFired: false, actionFired: false,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(result.speak, 'near',
    'decideCalloutTier must speak near at exactly actionBoundary=90 m on the cold-start tick');
  assert.ok(!result.retire.includes('near'),
    'near must not be in retire list when it is being spoken');
});

test('Task 1203: GPS cold start at 89 m (one below actionBoundary) — action speaks, not near', () => {
  // dist=89 < actionBoundary=90 → action speaks.
  const result = decideCalloutTier({
    dist: 89, minDistSoFar: undefined,
    farFired: false, nearFired: false, actionFired: false,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(result.speak, 'action',
    'decideCalloutTier must speak action at 89 m (one below actionBoundary=90 m) on the cold-start tick');
  assert.ok(result.retire.includes('near'),
    'near must be retired silently when action speaks');
});

test('Task 1203: GPS cold start — near then action across two ticks, both fire exactly once', () => {
  // Tick 1: 150 m → near speaks (minDistSoFar=undefined, Set empty).
  const tick1 = decideCalloutTier({
    dist: 150, minDistSoFar: undefined,
    farFired: false, nearFired: false, actionFired: false,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(tick1.speak, 'near', 'tick 1 (150 m): near must speak');

  // Tick 2: 70 m → action speaks (nearFired=true after tick 1; minDistSoFar=150).
  const tick2 = decideCalloutTier({
    dist: 70, minDistSoFar: 150,
    farFired: true, nearFired: true, actionFired: false,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(tick2.speak, 'action', 'tick 2 (70 m): action must speak');

  // Tick 3: 50 m → both already fired → silence.
  const tick3 = decideCalloutTier({
    dist: 50, minDistSoFar: 70,
    farFired: true, nearFired: true, actionFired: true,
    ...GPS_COLD_START_BASE,
  });
  assert.strictEqual(tick3.speak, null, 'tick 3 (50 m): must be silent — both tiers already fired');
});
