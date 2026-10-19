/**
 * Tests confirming the travelMode re-fetch fires with the correct mode even
 * when GPS origin arrives after the mode toggle (#138 / #190).
 *
 * Two paths in map.tsx are covered:
 *   A. Immediate path  — travelMode useEffect, origin already present.
 *   B. Deferred path   — origin arrives late; pendingModeRefetchRef gates a
 *                        second useEffect that fires once origin is set.
 *
 * Both paths must:
 *   1. Call fetchRoute with the mode that was active at the time of the toggle
 *      (not some stale earlier value).
 *   2. Set routing=true (loading indicator shown) before the fetch resolves.
 *
 * Uses source-level analysis + pure-function mirrors (no RN runtime required).
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

// ─── source ───────────────────────────────────────────────────────────────────

const __dir  = dirname(fileURLToPath(import.meta.url));
const ROOT   = path.resolve(__dir, '..');
const mapSrc = fs.readFileSync(path.join(ROOT, 'app', 'map.tsx'), 'utf8');

// ─── shared types ─────────────────────────────────────────────────────────────

type TravelMode = 'driving' | 'walking';
type DriveMode  = 'none' | 'simulated' | 'gps';

interface Origin      { latitude: number; longitude: number }
interface Destination { lat: number; lon: number }

// ─── pure-function mirror: immediate path (travelMode useEffect) ───────────────
//
// Mirrors the logic in map.tsx:
//
//   useEffect(() => {
//     if (driveMode !== 'none') return;
//     if (!destination) return;
//     if (!origin) {
//       pendingModeRefetchRef.current = true;
//       return;
//     }
//     pendingModeRefetchRef.current = false;
//     setRouting(true);
//     fetchRoute(..., travelMode);
//   }, [travelMode]);

interface ImmediatePathResult {
  pendingSet: boolean;    // pendingModeRefetchRef was set to true (deferred needed)
  routingSet: boolean;    // setRouting(true) was called (loading indicator shown)
  fetchCalled: boolean;   // fetchRoute was invoked
  fetchMode: TravelMode | null; // mode passed to fetchRoute
}

function runImmediatePath(
  travelMode: TravelMode,
  origin: Origin | null,
  destination: Destination | null,
  driveMode: DriveMode,
): ImmediatePathResult {
  const result: ImmediatePathResult = {
    pendingSet: false,
    routingSet: false,
    fetchCalled: false,
    fetchMode: null,
  };

  // guard: mid-drive never re-routes
  if (driveMode !== 'none') return result;
  // guard: no destination → mode change noted but no fetch yet
  if (!destination) return result;

  if (!origin) {
    // GPS is slow — park the flag for the deferred path
    result.pendingSet = true;
    return result;
  }

  // origin is present — fetch immediately
  result.routingSet  = true;
  result.fetchCalled = true;
  result.fetchMode   = travelMode; // always the current mode, never stale
  return result;
}

// ─── pure-function mirror: deferred path (origin useEffect) ───────────────────
//
// Mirrors the logic in map.tsx:
//
//   useEffect(() => {
//     if (!pendingModeRefetchRef.current) return;
//     if (!origin || !destination || driveMode !== 'none') return;
//     pendingModeRefetchRef.current = false;
//     setRouting(true);
//     fetchRoute(..., travelMode);
//   }, [origin]);

interface DeferredPathResult {
  pendingCleared: boolean;
  routingSet: boolean;
  fetchCalled: boolean;
  fetchMode: TravelMode | null;
}

function runDeferredPath(
  travelMode: TravelMode,
  origin: Origin | null,
  destination: Destination | null,
  driveMode: DriveMode,
  pendingModeRefetch: boolean,
): DeferredPathResult {
  const result: DeferredPathResult = {
    pendingCleared: false,
    routingSet: false,
    fetchCalled: false,
    fetchMode: null,
  };

  if (!pendingModeRefetch) return result;
  if (!origin || !destination || driveMode !== 'none') return result;

  result.pendingCleared = true;
  result.routingSet     = true;
  result.fetchCalled    = true;
  result.fetchMode      = travelMode; // uses the mode ref current at origin-arrival time
  return result;
}

// ─── fixtures ─────────────────────────────────────────────────────────────────

const ORIGIN: Origin           = { latitude: 40.7589, longitude: -73.9851 };
const DESTINATION: Destination = { lat: 40.6501, lon: -73.9496 };

// ─── A. Immediate path ────────────────────────────────────────────────────────

test('immediate path: driving mode — fetchRoute called with "driving" when origin present', () => {
  const r = runImmediatePath('driving', ORIGIN, DESTINATION, 'none');
  assert.ok(r.fetchCalled,       'fetchRoute must be called when origin is available');
  assert.equal(r.fetchMode, 'driving', 'fetchRoute must receive "driving" travelMode');
});

test('immediate path: walking mode — fetchRoute called with "walking" when origin present', () => {
  const r = runImmediatePath('walking', ORIGIN, DESTINATION, 'none');
  assert.ok(r.fetchCalled,       'fetchRoute must be called when origin is available');
  assert.equal(r.fetchMode, 'walking', 'fetchRoute must receive "walking" travelMode');
});

test('immediate path: routing (loading indicator) is set before fetch resolves', () => {
  const r = runImmediatePath('walking', ORIGIN, DESTINATION, 'none');
  assert.ok(r.routingSet, 'setRouting(true) must fire before the async fetch');
});

test('immediate path: mid-drive toggle is ignored — no fetch, no loading indicator', () => {
  const r = runImmediatePath('walking', ORIGIN, DESTINATION, 'gps');
  assert.equal(r.fetchCalled, false, 'fetchRoute must not fire mid-drive');
  assert.equal(r.routingSet,  false, 'routing must not be set mid-drive');
});

test('immediate path: no destination → no fetch', () => {
  const r = runImmediatePath('walking', ORIGIN, null, 'none');
  assert.equal(r.fetchCalled, false, 'fetchRoute must not fire without a destination');
  assert.equal(r.pendingSet,  false, 'pendingModeRefetch must not be set without a destination');
});

// ─── B. Deferred path — GPS is slow ──────────────────────────────────────────

test('deferred path: pendingModeRefetch is set when origin is missing at mode-switch time', () => {
  const r = runImmediatePath('walking', null /* no GPS yet */, DESTINATION, 'none');
  assert.equal(r.pendingSet,   true,  'pendingModeRefetchRef must be set to true');
  assert.equal(r.fetchCalled,  false, 'fetchRoute must NOT fire — origin is absent');
  assert.equal(r.routingSet,   false, 'routing must NOT be set — origin is absent');
});

test('deferred path: when origin later arrives, fetchRoute fires with the toggled mode ("walking")', () => {
  // Step 1 — mode switch while GPS is slow
  const step1 = runImmediatePath('walking', null, DESTINATION, 'none');
  assert.ok(step1.pendingSet, 'precondition: pending flag must be set');

  // Step 2 — origin arrives; deferred useEffect runs
  const step2 = runDeferredPath('walking', ORIGIN, DESTINATION, 'none', step1.pendingSet);
  assert.ok(step2.fetchCalled,              'fetchRoute must fire once origin arrives');
  assert.equal(step2.fetchMode, 'walking',  'fetchRoute must receive "walking" — the mode at toggle time');
});

test('deferred path: routing (loading indicator) is set when deferred fetch fires', () => {
  const step1 = runImmediatePath('walking', null, DESTINATION, 'none');
  const step2 = runDeferredPath('walking', ORIGIN, DESTINATION, 'none', step1.pendingSet);
  assert.ok(step2.routingSet, 'setRouting(true) must fire in the deferred path too');
});

test('deferred path: pending flag is cleared after the deferred fetch fires', () => {
  const step1 = runImmediatePath('driving', null, DESTINATION, 'none');
  const step2 = runDeferredPath('driving', ORIGIN, DESTINATION, 'none', step1.pendingSet);
  assert.ok(step2.pendingCleared, 'pendingModeRefetchRef must be reset to false after deferred fetch');
});

test('deferred path: driving mode preserved end-to-end through late GPS arrival', () => {
  const step1 = runImmediatePath('driving', null, DESTINATION, 'none');
  const step2 = runDeferredPath('driving', ORIGIN, DESTINATION, 'none', step1.pendingSet);
  assert.ok(step2.fetchCalled,             'fetchRoute must fire');
  assert.equal(step2.fetchMode, 'driving', 'fetchRoute must receive "driving"');
});

test('deferred path: no-op when pendingModeRefetch is false (origin arrived before mode switch)', () => {
  // origin was already present → immediate path handled it → pending remains false
  const r = runDeferredPath('walking', ORIGIN, DESTINATION, 'none', false /* no pending */);
  assert.equal(r.fetchCalled, false, 'deferred path must not fire when pending flag is false');
  assert.equal(r.routingSet,  false, 'routing must not be set when pending flag is false');
});

test('deferred path: suppressed mid-drive even if pending flag is set (safety guard)', () => {
  // Edge: mode was switched, GPS was slow, then a drive started before origin arrived
  const r = runDeferredPath('walking', ORIGIN, DESTINATION, 'gps', true /* pending */);
  assert.equal(r.fetchCalled, false, 'deferred fetch must not fire during an active drive');
});

// ─── C. Source-level structural checks ────────────────────────────────────────

test('map.tsx declares pendingModeRefetchRef as a boolean ref', () => {
  assert.ok(
    mapSrc.includes('pendingModeRefetchRef = useRef<boolean>(false)'),
    'pendingModeRefetchRef must be declared as useRef<boolean>(false)',
  );
});

test('map.tsx travelMode useEffect sets pendingModeRefetchRef when origin is missing', () => {
  // The immediate useEffect must contain the "no origin → set pending" branch
  const effectStart = mapSrc.indexOf('// Re-fetch route when travelMode changes');
  assert.ok(effectStart !== -1, '"Re-fetch route when travelMode changes" comment not found');

  // Locate }, [travelMode]); closing bracket
  const depsMarker = '}, [travelMode]);';
  const effectEnd  = mapSrc.indexOf(depsMarker, effectStart);
  assert.ok(effectEnd !== -1, '}, [travelMode]); closing not found after travelMode useEffect');

  const effectBody = mapSrc.slice(effectStart, effectEnd + depsMarker.length);
  assert.ok(
    effectBody.includes('pendingModeRefetchRef.current = true'),
    'travelMode useEffect must set pendingModeRefetchRef.current = true when origin is absent',
  );
});

test('map.tsx deferred useEffect deps are [origin] so it fires exactly when origin arrives', () => {
  assert.ok(
    mapSrc.includes('// eslint-disable-next-line react-hooks/exhaustive-deps\n  }, [origin]);'),
    'deferred re-fetch useEffect must have [origin] as its only dependency',
  );
});

test('map.tsx deferred useEffect calls fetchRoute with travelMode (not a hardcoded mode)', () => {
  // Find the deferred useEffect block
  const deferredComment = '// Deferred re-fetch: fires when origin becomes available after a mode toggle';
  const deferredStart   = mapSrc.indexOf(deferredComment);
  assert.ok(deferredStart !== -1, 'Deferred re-fetch comment not found in map.tsx');

  const depsMarker  = '}, [origin]);';
  const deferredEnd = mapSrc.indexOf(depsMarker, deferredStart);
  assert.ok(deferredEnd !== -1, '}, [origin]); closing not found after deferred useEffect');

  const deferredBody = mapSrc.slice(deferredStart, deferredEnd + depsMarker.length);

  assert.ok(
    deferredBody.includes('fetchRoute('),
    'deferred useEffect must call fetchRoute',
  );
  assert.ok(
    deferredBody.includes('travelMode,') || deferredBody.includes('travelMode\n'),
    'deferred fetchRoute call must pass travelMode (not a hardcoded string)',
  );
  assert.ok(
    !deferredBody.includes(`'driving'`) && !deferredBody.includes(`'walking'`),
    'deferred fetchRoute must not hardcode a mode string — it must read the state variable',
  );
});

test('map.tsx deferred useEffect shows routing=true (loading indicator) before fetch', () => {
  const deferredComment = '// Deferred re-fetch: fires when origin becomes available after a mode toggle';
  const deferredStart   = mapSrc.indexOf(deferredComment);
  const depsMarker      = '}, [origin]);';
  const deferredEnd     = mapSrc.indexOf(depsMarker, deferredStart);
  const deferredBody    = mapSrc.slice(deferredStart, deferredEnd);

  assert.ok(
    deferredBody.includes('setRouting(true)'),
    'deferred useEffect must call setRouting(true) to show the loading indicator',
  );

  // setRouting(true) must appear before the fetchRoute call
  const routingPos = deferredBody.indexOf('setRouting(true)');
  const fetchPos   = deferredBody.indexOf('fetchRoute(');
  assert.ok(
    routingPos < fetchPos,
    'setRouting(true) must appear before fetchRoute in the deferred path',
  );
});

test('map.tsx immediate travelMode useEffect also shows routing=true before fetch', () => {
  const immediateComment = '// Re-fetch route when travelMode changes';
  const immediateStart   = mapSrc.indexOf(immediateComment);
  const depsMarker       = '}, [travelMode]);';
  const immediateEnd     = mapSrc.indexOf(depsMarker, immediateStart);
  const immediateBody    = mapSrc.slice(immediateStart, immediateEnd);

  assert.ok(
    immediateBody.includes('setRouting(true)'),
    'travelMode useEffect must call setRouting(true)',
  );

  const routingPos = immediateBody.indexOf('setRouting(true)');
  const fetchPos   = immediateBody.indexOf('fetchRoute(');
  assert.ok(
    routingPos < fetchPos,
    'setRouting(true) must appear before fetchRoute in the immediate path',
  );
});

test('map.tsx travelMode useEffect guards against mid-drive re-fetch with driveMode !== "none" check', () => {
  const immediateComment = '// Re-fetch route when travelMode changes';
  const immediateStart   = mapSrc.indexOf(immediateComment);
  const depsMarker       = '}, [travelMode]);';
  const immediateEnd     = mapSrc.indexOf(depsMarker, immediateStart);
  const immediateBody    = mapSrc.slice(immediateStart, immediateEnd);

  assert.ok(
    immediateBody.includes(`driveMode !== 'none'`),
    `travelMode useEffect must guard with driveMode !== 'none' to prevent mid-drive re-routes`,
  );
});

// ─── D. Drive-starts-before-GPS sequence ──────────────────────────────────────
//
// Timing window:
//   1. User switches travel mode while GPS origin is absent → pendingModeRefetchRef set
//   2. User starts a simulated drive (driveMode becomes 'simulated')
//   3. GPS origin finally arrives → deferred useEffect fires
//   4. driveMode guard ('none' check) must block the fetch
//
// The deferred path mirror already receives driveMode, so we exercise the
// exact three-step sequence here and assert both fetchCalled and routingSet
// remain false.

test('drive-before-GPS: full sequence — mode switch, then simulated drive starts, then origin arrives — deferred fetch must not fire', () => {
  // Step 1 — user switches mode while GPS is absent
  const step1 = runImmediatePath('walking', null /* no GPS */, DESTINATION, 'none');
  assert.ok(step1.pendingSet,   'precondition: pending flag must be set after mode switch with no origin');
  assert.equal(step1.fetchCalled, false, 'precondition: no fetch in step 1 — origin absent');

  // Step 2 — user starts a simulated drive before GPS arrives
  //   driveMode transitions from 'none' to 'simulated'
  //   (pure state change — no function to call; driveMode passed to deferred path below)
  const driveModeAfterStart: DriveMode = 'simulated';

  // Step 3 — GPS origin finally arrives; deferred useEffect body runs
  const step3 = runDeferredPath('walking', ORIGIN, DESTINATION, driveModeAfterStart, step1.pendingSet);

  assert.equal(step3.fetchCalled, false,
    'deferred fetchRoute must NOT fire — driveMode guard blocks it while drive is active');
  assert.equal(step3.routingSet,  false,
    'routing (loading indicator) must NOT be shown — fetch was blocked by driveMode guard');
});

test('drive-before-GPS: gps drive mode also blocks the deferred fetch', () => {
  // Same sequence but the user triggered a real GPS drive instead of simulated
  const step1 = runImmediatePath('driving', null, DESTINATION, 'none');
  assert.ok(step1.pendingSet, 'precondition: pending flag must be set');

  const step3 = runDeferredPath('driving', ORIGIN, DESTINATION, 'gps', step1.pendingSet);

  assert.equal(step3.fetchCalled, false,
    'deferred fetchRoute must NOT fire during a GPS drive');
  assert.equal(step3.routingSet,  false,
    'routing must NOT be set during a GPS drive');
});

test('drive-before-GPS: pending flag is NOT cleared when the deferred fetch is blocked', () => {
  // If driveMode guard fires, pendingCleared should remain false (the ref stays true)
  // so a future stop-drive → re-enable path knows there was a pending mode change.
  const step1 = runImmediatePath('walking', null, DESTINATION, 'none');
  const step3 = runDeferredPath('walking', ORIGIN, DESTINATION, 'simulated', step1.pendingSet);

  assert.equal(step3.pendingCleared, false,
    'pending flag must NOT be cleared when the deferred fetch is suppressed by driveMode guard');
});

test('drive-before-GPS: once drive ends (driveMode back to none) a subsequent deferred run would fire normally', () => {
  // Demonstrates the inverse: after the drive stops, a fresh origin-arrives
  // event with pending=true and driveMode='none' DOES fire — confirming the
  // guard is the only barrier.
  const step1 = runImmediatePath('walking', null, DESTINATION, 'none');
  assert.ok(step1.pendingSet, 'precondition: pending must be set');

  // Drive ends → driveMode back to 'none'
  const afterDriveEnds = runDeferredPath('walking', ORIGIN, DESTINATION, 'none', step1.pendingSet);

  assert.ok(afterDriveEnds.fetchCalled,
    'deferred fetch MUST fire once driveMode returns to none — guard is lifted');
  assert.equal(afterDriveEnds.fetchMode, 'walking',
    'deferred fetch must use the correct travel mode after drive ends');
});

// ─── E. Source-level check: deferred useEffect guards driveMode ───────────────

test('map.tsx deferred useEffect guards against mid-drive re-fetch with driveMode !== "none" check', () => {
  const deferredComment = '// Deferred re-fetch: fires when origin becomes available after a mode toggle';
  const deferredStart   = mapSrc.indexOf(deferredComment);
  assert.ok(deferredStart !== -1, 'Deferred re-fetch comment not found in map.tsx');

  const depsMarker  = '}, [origin]);';
  const deferredEnd = mapSrc.indexOf(depsMarker, deferredStart);
  assert.ok(deferredEnd !== -1, '}, [origin]); closing not found after deferred useEffect');

  const deferredBody = mapSrc.slice(deferredStart, deferredEnd + depsMarker.length);

  assert.ok(
    deferredBody.includes(`driveMode !== 'none'`),
    `deferred useEffect must include driveMode !== 'none' guard to block re-fetch when a drive is active`,
  );
});
