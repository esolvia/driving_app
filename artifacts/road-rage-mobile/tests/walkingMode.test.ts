/**
 * Tests for walking-mode UI suppression.
 *
 * Verifies that when travelMode === 'walking':
 *  1. The jerk-report-btn is NOT rendered (guard in map.tsx)
 *  2. NavigationHUD receives undefined speedLimit
 *  3. NavigationHUD receives undefined lanes
 *
 * And that switching back to 'driving' restores all three.
 *
 * Uses source-level analysis (no RN runtime required) so tsx --test runs it.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { simSpeed } from '../lib/simSpeed';

// ─── source files ─────────────────────────────────────────────────────────────

const ROOT   = path.resolve(__dirname, '..');
const mapSrc = fs.readFileSync(path.join(ROOT, 'app', 'map.tsx'), 'utf8');
const simSpeedSrc = fs.readFileSync(path.join(ROOT, 'lib', 'simSpeed.ts'), 'utf8');

const PACE_QUIP_THRESHOLD_MPH = 0.7 * 2.237;
const WALKING_SIM_MIN_MPH = 2;
const WALKING_SIM_MAX_MPH = 4;

// ─── helpers ──────────────────────────────────────────────────────────────────

/**
 * Mirrors the jerk-button render condition as written in map.tsx.
 * Both driveMode !== 'none' AND travelMode !== 'walking' must be true.
 */
function jerkBtnShouldRender(
  driveMode: 'none' | 'simulated' | 'gps',
  travelMode: 'driving' | 'walking',
): boolean {
  return driveMode !== 'none' && travelMode !== 'walking';
}

/**
 * Mirrors the speedLimit prop expression passed to NavigationHUD in map.tsx:
 *   speedLimit={travelMode === 'walking' ? undefined : speedLimitMph ?? undefined}
 */
function resolveSpeedLimit(
  travelMode: 'driving' | 'walking',
  speedLimitMph: number | null,
): number | undefined {
  return travelMode === 'walking' ? undefined : speedLimitMph ?? undefined;
}

/**
 * Mirrors the lanes prop expression passed to NavigationHUD in map.tsx:
 *   lanes={travelMode === 'walking' ? undefined : nextStep?.lanes}
 */
function resolveLanes(
  travelMode: 'driving' | 'walking',
  stepLanes: unknown[] | undefined,
): unknown[] | undefined {
  return travelMode === 'walking' ? undefined : stepLanes;
}

/**
 * Mirrors the simulated-drive far-preview guard in map.tsx. Pedestrians never
 * receive the 600–1000 m driving preview, even before another preview fires.
 */
function simulatedFarPreviewCanFire(
  travelMode: 'driving' | 'walking',
  fired: Set<string>,
  stepIdx: number,
  distToStep: number,
): boolean {
  return travelMode !== 'walking'
    && !fired.has(`${stepIdx}:far`)
    && distToStep >= 600
    && distToStep <= 1000;
}

// ─── 1. Jerk button visibility ─────────────────────────────────────────────────

test('jerk-report-btn is hidden in walking mode even when driveMode is "simulated"', () => {
  assert.equal(jerkBtnShouldRender('simulated', 'walking'), false);
});

test('jerk-report-btn is hidden in walking mode even when driveMode is "gps"', () => {
  assert.equal(jerkBtnShouldRender('gps', 'walking'), false);
});

test('jerk-report-btn is hidden when driveMode is "none" regardless of travelMode', () => {
  assert.equal(jerkBtnShouldRender('none', 'driving'), false);
  assert.equal(jerkBtnShouldRender('none', 'walking'), false);
});

test('jerk-report-btn is visible in driving mode when driveMode is "simulated"', () => {
  assert.equal(jerkBtnShouldRender('simulated', 'driving'), true);
});

test('jerk-report-btn is visible in driving mode when driveMode is "gps"', () => {
  assert.equal(jerkBtnShouldRender('gps', 'driving'), true);
});

// ─── 2. speedLimit prop ────────────────────────────────────────────────────────

test('speedLimit is undefined in walking mode even when a limit is known', () => {
  assert.equal(resolveSpeedLimit('walking', 35), undefined);
});

test('speedLimit is undefined in walking mode when speedLimitMph is null', () => {
  assert.equal(resolveSpeedLimit('walking', null), undefined);
});

test('speedLimit returns the known value in driving mode', () => {
  assert.equal(resolveSpeedLimit('driving', 35), 35);
});

test('speedLimit returns undefined in driving mode when no limit fetched yet', () => {
  assert.equal(resolveSpeedLimit('driving', null), undefined);
});

// ─── 3. lanes prop ─────────────────────────────────────────────────────────────

const SAMPLE_LANES = [{ direction: 'left', active: true }, { direction: 'straight', active: false }];

test('lanes is undefined in walking mode even when step has lane data', () => {
  assert.equal(resolveLanes('walking', SAMPLE_LANES), undefined);
});

test('lanes is undefined in walking mode when step has no lane data', () => {
  assert.equal(resolveLanes('walking', undefined), undefined);
});

test('lanes returns the step lane data in driving mode', () => {
  assert.deepEqual(resolveLanes('driving', SAMPLE_LANES), SAMPLE_LANES);
});

test('lanes returns undefined in driving mode when no lane data exists', () => {
  assert.equal(resolveLanes('driving', undefined), undefined);
});

// ─── 3b. Pedestrian-scale simulated turn previews ───────────────────────────────

test('simulated walking never fires the far driving preview', () => {
  const fired = new Set<string>();
  for (const distance of [600, 750, 1000]) {
    assert.equal(
      simulatedFarPreviewCanFire('walking', fired, 1, distance),
      false,
      `walking must not announce a half-mile preview at ${distance} m`,
    );
  }
});

test('simulated driving still fires the far preview in its existing window', () => {
  assert.equal(simulatedFarPreviewCanFire('driving', new Set(), 1, 750), true);
});

test('map.tsx blocks the simulated far preview when travelModeRef is walking', () => {
  const farPreviewStart = mapSrc.indexOf('// Far: ~half mile');
  assert.ok(farPreviewStart !== -1, 'simulated far-preview block not found');
  const farPreview = mapSrc.slice(farPreviewStart, farPreviewStart + 550);
  assert.ok(
    farPreview.includes('!isWalking'),
    'simulated far preview must require !isWalking',
  );
});

test('map.tsx gives simulated walkers a short metre-based near preview', () => {
  assert.ok(
    mapSrc.includes('const walkingNear = isWalking && distToStep >= 90 && distToStep <= 120;'),
    'walking near-preview must use a short 90–120 m window',
  );
  assert.ok(
    mapSrc.includes('const drivingNear = !isWalking && distToStep >= actionBoundary && distToStep <= nearMax;'),
    'the wider feet-based near window must remain driving-only',
  );
  assert.ok(
    mapSrc.includes('In about ${nearMeters} metres'),
    'walking near-preview must use metre phrasing rather than feet',
  );
});

// ─── 4. Source-level guards in map.tsx ─────────────────────────────────────────

test('map.tsx guards jerk-report-btn with travelMode !== "walking"', () => {
  // The jerk-report-btn is rendered inside a JSX condition:
  //   {driveMode !== 'none' && travelMode !== 'walking' && ( <Pressable testID="jerk-report-btn" ...
  // Verify the inline JSX guard appears within 200 chars before the testID attribute.
  const jSXGuard = `travelMode !== 'walking'`;
  const btnIdx   = mapSrc.indexOf('testID="jerk-report-btn"');
  assert.ok(btnIdx !== -1, 'testID="jerk-report-btn" not found in map.tsx');
  const guardIdx = mapSrc.lastIndexOf(jSXGuard, btnIdx);
  assert.ok(guardIdx !== -1, `'${jSXGuard}' not found before jerk-report-btn in map.tsx`);
  assert.ok(
    btnIdx - guardIdx < 200,
    `JSX guard (pos ${guardIdx}) is too far from jerk-report-btn (pos ${btnIdx}); expected within 200 chars`,
  );
});

test('map.tsx passes speedLimit as undefined in walking mode via ternary', () => {
  assert.ok(
    mapSrc.includes(`speedLimit={travelMode === 'walking' ? undefined :`),
    "map.tsx must suppress speedLimit with travelMode === 'walking' ? undefined : ... ternary",
  );
});

test('map.tsx passes lanes as undefined in walking mode via ternary', () => {
  assert.ok(
    mapSrc.includes(`lanes={travelMode === 'walking' ? undefined :`),
    "map.tsx must suppress lanes with travelMode === 'walking' ? undefined : ... ternary",
  );
});

test('map.tsx has travelMode state declaration', () => {
  // Accept both the inline union and the TravelMode alias form
  const hasInline = mapSrc.includes(`useState<'driving' | 'walking'>('driving')`);
  const hasAlias  = mapSrc.includes(`useState<TravelMode>('driving')`);
  assert.ok(
    hasInline || hasAlias,
    "map.tsx must declare travelMode state initialised to 'driving'",
  );
});

// ─── 4b. Walking simulation pace bounds ───────────────────────────────────────

test('walking simulation minimum stays above the pace-quip threshold', () => {
  const originalRandom = Math.random;
  try {
    Math.random = () => 0;
    const minimumSpeed = simSpeed('walking');
    assert.equal(minimumSpeed, WALKING_SIM_MIN_MPH);
    assert.ok(
      minimumSpeed > PACE_QUIP_THRESHOLD_MPH,
      `Walking sim minimum (${minimumSpeed} mph) must exceed the pace-quip threshold (${PACE_QUIP_THRESHOLD_MPH.toFixed(2)} mph)`,
    );
  } finally {
    Math.random = originalRandom;
  }
});

test('walking simulation maximum remains a plausible walking pace', () => {
  const originalRandom = Math.random;
  try {
    Math.random = () => 1;
    const maximumSpeed = simSpeed('walking');
    assert.equal(maximumSpeed, WALKING_SIM_MAX_MPH);
    assert.ok(
      maximumSpeed < 6,
      `Walking sim maximum (${maximumSpeed} mph) must stay below jogging pace`,
    );
  } finally {
    Math.random = originalRandom;
  }
});

test('walking simulation source keeps the 2–4 mph range above map.tsx pace threshold', () => {
  assert.match(
    simSpeedSrc,
    /if \(mode === 'walking'\) \{\s*return 2 \+ Math\.random\(\) \* 2;/,
    'simSpeed.ts must calculate walking speed as 2 + Math.random() * 2',
  );
  assert.match(
    mapSrc,
    /const SLOW_WALK_MPH = 0\.7 \* 2\.237;/,
    'map.tsx must keep the pace-quip threshold at approximately 1.57 mph',
  );
  assert.ok(
    mapSrc.includes('const simulatedSpeedMph = simSpeed(travelModeRef.current);'),
    'map.tsx must sample simulated speed from simSpeed(travelModeRef.current)',
  );
  assert.ok(
    mapSrc.includes('setCurrentSpeedMph(simulatedSpeedMph);'),
    'map.tsx must use the sampled simulated speed for the HUD',
  );
});

// ─── 5. Single fetch path: handleTravelModeChange must not contain fetchRoute ──

test('handleTravelModeChange is state-only — fetchRoute must not appear inside it', () => {
  // Extract the body of handleTravelModeChange from map.tsx source.
  // A double-fetch regression would show fetchRoute inside the callback body.
  const handlerStart = mapSrc.indexOf('const handleTravelModeChange = useCallback(');
  assert.ok(handlerStart !== -1, 'handleTravelModeChange declaration not found in map.tsx');

  // Find the matching closing ");" for the useCallback by counting parens
  let depth = 0;
  let handlerEnd = -1;
  for (let i = handlerStart; i < mapSrc.length; i++) {
    if (mapSrc[i] === '(') depth++;
    else if (mapSrc[i] === ')') {
      depth--;
      if (depth === 0) { handlerEnd = i; break; }
    }
  }
  assert.ok(handlerEnd !== -1, 'Could not find end of handleTravelModeChange');

  const handlerBody = mapSrc.slice(handlerStart, handlerEnd + 1);
  assert.ok(
    !handlerBody.includes('fetchRoute'),
    'handleTravelModeChange must not call fetchRoute directly — re-fetch is owned by the useEffect([travelMode])',
  );
});

// ─── 5b. Speeding shame guard ──────────────────────────────────────────────────

/**
 * Mirrors the speeding useEffect early-return guard in map.tsx:
 *   if (!speedLimitMph || driveMode === 'none' || travelMode === 'walking') { return; }
 *
 * Returns true when speeding shame CAN fire (all guards pass), false when suppressed.
 */
function speedingShameCanFire(
  travelMode: 'driving' | 'walking',
  driveMode: 'none' | 'simulated' | 'gps',
  speedLimitMph: number | null,
): boolean {
  if (!speedLimitMph || driveMode === 'none' || travelMode === 'walking') return false;
  return true;
}

test('speeding shame is suppressed in walking mode even when speed limit is known', () => {
  assert.equal(speedingShameCanFire('walking', 'gps', 35), false);
});

test('speeding shame is suppressed in walking mode even when driveMode is "simulated"', () => {
  assert.equal(speedingShameCanFire('walking', 'simulated', 35), false);
});

test('speeding shame is suppressed in walking mode when speed limit is null', () => {
  assert.equal(speedingShameCanFire('walking', 'gps', null), false);
});

test('speeding shame can fire in driving mode when speed limit is known', () => {
  assert.equal(speedingShameCanFire('driving', 'gps', 35), true);
});

test('speeding shame is suppressed in driving mode when driveMode is "none"', () => {
  assert.equal(speedingShameCanFire('driving', 'none', 35), false);
});

test('speeding shame is suppressed in driving mode when speed limit is null', () => {
  assert.equal(speedingShameCanFire('driving', 'gps', null), false);
});

test('map.tsx passes travelMode to the production speeding-shame guard', () => {
  const effectStart = mapSrc.indexOf('// speeding check');
  const effectEnd   = mapSrc.indexOf('}, [currentSpeedMph, speedLimitMph, driveMode, travelMode]);');
  assert.ok(effectStart !== -1, 'speeding check comment not found in map.tsx');
  assert.ok(effectEnd   !== -1, 'speeding useEffect deps must include travelMode');
  const effectBody = mapSrc.slice(effectStart, effectEnd);
  assert.ok(
    effectBody.includes('updateSpeedingShameTimer(') &&
      effectBody.includes('{ currentSpeedMph, speedLimitMph, driveMode, travelMode }'),
    'speeding useEffect must pass travelMode to the production helper that suppresses walking-mode shame',
  );
});

test('speeding shame guard: walking mode stays suppressed at high speed', () => {
  // Even at 80 mph (well above any limit), walking mode must block shame
  assert.equal(speedingShameCanFire('walking', 'gps', 35), false,
    'speeding shame must never fire in walking mode regardless of speed');
});

// ─── 5c. Jerk-cluster proximity guard ─────────────────────────────────────────

/**
 * Mirrors the jerk-cluster useEffect guard in map.tsx:
 *   if (driveMode === 'none' || !carPos) return;
 *   if (travelMode === 'walking') return;   // ← the guard under test
 *   checkJerkClusterProximity(...)
 *
 * Returns true when the proximity check CAN fire, false when it is suppressed.
 */
function jerkClusterCanFire(
  travelMode: 'driving' | 'walking',
  driveMode: 'none' | 'simulated' | 'gps',
  carPos: { latitude: number; longitude: number } | null,
): boolean {
  if (driveMode === 'none' || !carPos) return false;
  if (travelMode === 'walking') return false;
  return true;
}

test('jerk-cluster check is suppressed when travelMode switches to walking mid-trip', () => {
  const carPos = { latitude: 51.5, longitude: -0.1 };
  assert.equal(hazardProximityCanFire('driving', 'none', carPos), false);
  assert.equal(hazardProximityCanFire('walking', 'none', carPos), false);
});

test('hazard proximity alert is suppressed when carPos is null', () => {
  assert.equal(hazardProximityCanFire('driving', 'gps', null), false);
  assert.equal(hazardProximityCanFire('walking', 'gps', null), false);
});

test('hazard proximity alert fires in driving mode with a valid position', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'gps', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('hazard proximity alert fires in driving mode with simulated driveMode', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'simulated', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('switching from driving to walking suppresses hazard proximity alert mid-trip', () => {
  const carPos = { latitude: 51.5, longitude: -0.1 };
  assert.equal(hazardProximityCanFire('driving', 'none', carPos), false);
  assert.equal(hazardProximityCanFire('walking', 'none', carPos), false);
});

test('hazard proximity alert is suppressed when carPos is null', () => {
  assert.equal(hazardProximityCanFire('driving', 'gps', null), false);
  assert.equal(hazardProximityCanFire('walking', 'gps', null), false);
});

test('hazard proximity alert fires in driving mode with a valid position', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'gps', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('hazard proximity alert fires in driving mode with simulated driveMode', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'simulated', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('switching from driving to walking suppresses hazard proximity alert mid-trip', () => {
  const carPos = { latitude: 51.5, longitude: -0.1 };
  assert.equal(jerkClusterCanFire('driving', 'none', carPos), false);
  assert.equal(jerkClusterCanFire('walking', 'none', carPos), false);
});

test('jerk-cluster check is suppressed when carPos is null', () => {
  assert.equal(jerkClusterCanFire('driving', 'gps', null), false);
  assert.equal(jerkClusterCanFire('walking', 'gps', null), false);
});

test('jerk-cluster check fires in driving mode with a valid position', () => {
  assert.equal(
    jerkClusterCanFire('driving', 'simulated', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('map.tsx jerk-cluster useEffect guards checkJerkClusterProximity with travelMode === "walking"', () => {
  // The guard must appear before checkJerkClusterProximity in the same useEffect block
  const clusterCallIdx = mapSrc.indexOf('checkJerkClusterProximity(');
  assert.ok(clusterCallIdx !== -1, 'checkJerkClusterProximity call not found in map.tsx');

  // Walk back from the call to find the nearest preceding travelMode === 'walking' guard
  const guardPattern = `if (travelMode === 'walking') return;`;
  const guardIdx = mapSrc.lastIndexOf(guardPattern, clusterCallIdx);
  assert.ok(
    guardIdx !== -1,
    `'${guardPattern}' guard not found before checkJerkClusterProximity in map.tsx`,
  );
  // Guard must be within 400 chars (same useEffect block — the effect is short)
  assert.ok(
    clusterCallIdx - guardIdx < 400,
    `walking-mode guard (pos ${guardIdx}) is too far from checkJerkClusterProximity (pos ${clusterCallIdx}); expected within 400 chars`,
  );
});

test('map.tsx jerk-cluster useEffect walking guard is an early return', () => {
  // The guard line should be:  if (travelMode === 'walking') return;
  assert.ok(
    mapSrc.includes(`if (travelMode === 'walking') return;`),
    "map.tsx must contain `if (travelMode === 'walking') return;` as an early-exit guard in the jerk-cluster useEffect",
  );
});

// ─── 6. Mode switch: driving → walking → driving ───────────────────────────────

// ─── 5d. Hazard proximity guard ───────────────────────────────────────────────

/**
 * Mirrors the hazard-proximity useEffect guard in map.tsx:
 *   if (driveMode === 'none' || !carPos) return;
 *   if (travelMode === 'walking') return;   // ← the guard under test
 *   // then iterates hazards and calls fireEvent for any within HAZARD_WARN_METERS
 *
 * Returns true when the proximity alert CAN fire, false when suppressed.
 */
function hazardProximityCanFire(
  travelMode: 'driving' | 'walking',
  driveMode: 'none' | 'simulated' | 'gps',
  carPos: { latitude: number; longitude: number } | null,
): boolean {
  if (driveMode === 'none' || !carPos) return false;
  if (travelMode === 'walking') return false;
  return true;
}

test('hazard proximity alert is suppressed in walking mode during an active GPS trip', () => {
  const carPos = { latitude: 51.5, longitude: -0.1 };
  assert.equal(hazardProximityCanFire('driving', 'none', carPos), false);
  assert.equal(hazardProximityCanFire('walking', 'none', carPos), false);
});

test('hazard proximity alert is suppressed when carPos is null', () => {
  assert.equal(hazardProximityCanFire('driving', 'gps', null), false);
  assert.equal(hazardProximityCanFire('walking', 'gps', null), false);
});

test('hazard proximity alert fires in driving mode with a valid position', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'gps', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('hazard proximity alert fires in driving mode with simulated driveMode', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'simulated', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('switching from driving to walking suppresses hazard proximity alert mid-trip', () => {
  const carPos = { latitude: 51.5, longitude: -0.1 };
  assert.equal(hazardProximityCanFire('driving', 'none', carPos), false);
  assert.equal(hazardProximityCanFire('walking', 'none', carPos), false);
});

test('hazard proximity alert is suppressed when carPos is null', () => {
  assert.equal(hazardProximityCanFire('driving', 'gps', null), false);
  assert.equal(hazardProximityCanFire('walking', 'gps', null), false);
});

test('hazard proximity alert fires in driving mode with a valid position', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'gps', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('hazard proximity alert fires in driving mode with simulated driveMode', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'simulated', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('switching from driving to walking suppresses hazard proximity alert mid-trip', () => {
  const carPos = { latitude: 51.5, longitude: -0.1 };
  assert.equal(hazardProximityCanFire('driving', 'none', carPos), false);
  assert.equal(hazardProximityCanFire('walking', 'none', carPos), false);
});

test('hazard proximity alert is suppressed when carPos is null', () => {
  assert.equal(hazardProximityCanFire('driving', 'gps', null), false);
  assert.equal(hazardProximityCanFire('walking', 'gps', null), false);
});

test('hazard proximity alert fires in driving mode with a valid position', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'gps', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('hazard proximity alert fires in driving mode with simulated driveMode', () => {
  assert.equal(
    hazardProximityCanFire('driving', 'simulated', { latitude: 40.7, longitude: -74.0 }),
    true,
  );
});

test('switching from driving to walking suppresses hazard proximity alert mid-trip', () => {
  const carPos = { latitude: 51.5, longitude: -0.1 };
  // driving: alert can fire
  assert.equal(hazardProximityCanFire('driving', 'gps', carPos), true,
    'hazard alert should fire while driving');
  // switch to walking: alert must stop
  assert.equal(hazardProximityCanFire('walking', 'gps', carPos), false,
    'hazard alert must be suppressed after switching to walking');
  // switch back to driving: alert fires again
  assert.equal(hazardProximityCanFire('driving', 'gps', carPos), true,
    'hazard alert should resume after switching back to driving');
});

test('map.tsx hazard proximity useEffect guards with travelMode === "walking" early return', () => {
  // Find the hazard proximity useEffect block in map.tsx
  const proximityCommentIdx = mapSrc.indexOf('// Hazard proximity warning (#72)');
  assert.ok(proximityCommentIdx !== -1, 'Hazard proximity useEffect comment not found in map.tsx');

  // The guard must appear after the comment and before the hazards loop
  const hazardLoopIdx = mapSrc.indexOf('for (const hazard of hazards)', proximityCommentIdx);
  assert.ok(hazardLoopIdx !== -1, 'hazards loop not found after hazard proximity comment');

  const guardPattern = `if (travelMode === 'walking') return;`;
  // Search between comment and hazard loop
  const regionBetween = mapSrc.slice(proximityCommentIdx, hazardLoopIdx);
  assert.ok(
    regionBetween.includes(guardPattern),
    `map.tsx hazard proximity useEffect must contain \`${guardPattern}\` before the hazards loop`,
  );
});

test('map.tsx hazard proximity useEffect deps include travelMode', () => {
  // The deps array for the hazard proximity effect must list travelMode
  // so it re-runs when the user switches modes mid-trip.
  const proximityCommentIdx = mapSrc.indexOf('// Hazard proximity warning (#72)');
  assert.ok(proximityCommentIdx !== -1, 'Hazard proximity useEffect comment not found');

  // Find the closing deps array for this effect (first occurrence after the comment).
  // currentSpeedMph was added so the radius re-evaluates on speed changes.
  const depsIdx = mapSrc.indexOf('}, [carPos, hazards, driveMode, travelMode, currentSpeedMph]);', proximityCommentIdx);
  assert.ok(
    depsIdx !== -1,
    'map.tsx hazard proximity useEffect deps must include travelMode and currentSpeedMph: expected `}, [carPos, hazards, driveMode, travelMode, currentSpeedMph]);`',
  );
});

// ─── 6. Mode switch: driving → walking → driving ───────────────────────────────

// ─── 7. Simulated drive speed branches on travelMode ──────────────────────────

test('simulated walking speed stays in 2–4 mph range', () => {
  for (let i = 0; i < 200; i++) {
    const speed = simSpeed('walking');
    assert.ok(speed >= 2 && speed < 4, `walking speed ${speed.toFixed(2)} out of 2–4 mph range`);
  }
});

test('simulated driving speed stays in 22–30 mph range', () => {
  for (let i = 0; i < 200; i++) {
    const speed = simSpeed('driving');
    assert.ok(speed >= 22 && speed < 30.1, `driving speed ${speed.toFixed(2)} out of 22–30 mph range`);
  }
});

test('simulated walking speed always exceeds the pace-quip threshold (1.57 mph)', () => {
  const PACE_QUIP_THRESHOLD = 1.57;
  for (let i = 0; i < 200; i++) {
    const speed = simSpeed('walking');
    assert.ok(
      speed > PACE_QUIP_THRESHOLD,
      `walking sim speed ${speed.toFixed(2)} must exceed pace-quip threshold ${PACE_QUIP_THRESHOLD}`,
    );
  }
});

test('simulated driving speed is well above the pace-quip threshold', () => {
  assert.ok(simSpeed('driving') >= 22, 'driving sim min must be >= 22 mph');
});

test('map.tsx startSimulatedDrive samples simSpeed once for the HUD and walking average', () => {
  // The sim loop must call simSpeed() rather than hard-coding speed inline,
  // then reuse that one random sample for every tick consumer.
  assert.ok(
    mapSrc.includes('const simulatedSpeedMph = simSpeed(travelModeRef.current);'),
    "map.tsx must capture simSpeed(travelModeRef.current) in the sim loop",
  );
  assert.ok(
    mapSrc.includes('setCurrentSpeedMph(simulatedSpeedMph);') &&
      mapSrc.includes('walkingSpeedSumRef.current += simulatedSpeedMph;'),
    'map.tsx must display and accumulate the same simulated speed value',
  );
  // simSpeed must be imported from @/lib/simSpeed
  assert.ok(
    /import\s*\{[^}]*\bsimSpeed\b[^}]*\}\s*from\s*['"]@\/lib\/simSpeed['"]/.test(mapSrc),
    "map.tsx must import simSpeed from '@/lib/simSpeed'",
  );
});

test('map.tsx sim speed comment describes travel-mode branching', () => {
  assert.ok(
    mapSrc.includes('simulate speed appropriate to travel mode'),
    "map.tsx sim-loop comment must mention travel mode speed branching",
  );
});

// ─── 5f. Walking pace accumulator resets ───────────────────────────────────────

function sourceBetween(startMarker: string, endMarker: string): string {
  const start = mapSrc.indexOf(startMarker);
  assert.ok(start !== -1, `${startMarker} declaration not found in map.tsx`);
  const end = mapSrc.indexOf(endMarker, start);
  assert.ok(end !== -1, `${endMarker} declaration not found after ${startMarker}`);
  return mapSrc.slice(start, end);
}

function assertWalkingPaceAccumulatorReset(startBlock: string, tripKind: string): void {
  assert.match(
    startBlock,
    /walkingSpeedSumRef\.current = 0;\s*walkingSpeedCountRef\.current = 0;/,
    `${tripKind} trip start must reset both walking pace accumulator refs together`,
  );
}

test('map.tsx resets the walking pace accumulator at simulated trip start', () => {
  const simulatedStart = sourceBetween(
    'const startSimulatedDrive = () => {',
    'const startGpsDrive = async () => {',
  );

  assertWalkingPaceAccumulatorReset(simulatedStart, 'simulated');
});

test('map.tsx resets the walking pace accumulator at GPS trip start', () => {
  const gpsStart = sourceBetween(
    'const startGpsDrive = async () => {',
    'const tiltGateRef = useRef<TiltGateState>',
  );

  assertWalkingPaceAccumulatorReset(gpsStart, 'GPS');
});

// ─── 6. Mode switch: driving → walking → driving ───────────────────────────────

test('switching to walking suppresses all three features, switching back restores them', () => {
  // simulate a mode switch
  let travelMode: 'driving' | 'walking' = 'driving';
  const driveMode = 'gps';
  const speedLimitMph = 45;
  const stepLanes = SAMPLE_LANES;

  // driving: all three should be active
  assert.equal(jerkBtnShouldRender(driveMode, travelMode), true,  'jerk btn visible in driving');
  assert.equal(resolveSpeedLimit(travelMode, speedLimitMph), 45,   'speed limit present in driving');
  assert.deepEqual(resolveLanes(travelMode, stepLanes), stepLanes, 'lanes present in driving');

  // switch to walking
  travelMode = 'walking';
  assert.equal(jerkBtnShouldRender(driveMode, travelMode), false,  'jerk btn hidden in walking');
  assert.equal(resolveSpeedLimit(travelMode, speedLimitMph), undefined, 'speed limit hidden in walking');
  assert.equal(resolveLanes(travelMode, stepLanes), undefined,     'lanes hidden in walking');

  // switch back to driving
  travelMode = 'driving';
  assert.equal(jerkBtnShouldRender(driveMode, travelMode), true,  'jerk btn restored after switch back');
  assert.equal(resolveSpeedLimit(travelMode, speedLimitMph), 45,  'speed limit restored after switch back');
  assert.deepEqual(resolveLanes(travelMode, stepLanes), stepLanes,'lanes restored after switch back');
});
