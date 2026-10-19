/**
 * Tests for the pan-friendly follow camera (Task: pausing follow ~10s after a
 * manual mid-drive pan without ever misclassifying the camera's own
 * programmatic animations as pans).
 *
 * Layers tested:
 *   1. Behavioral — shouldPauseFollowOnRegionSettle() / isFollowPaused() from
 *      lib/followPause.ts, the exact functions handleCameraRegionChange and
 *      the GPS/sim ticks use. Includes the stale-position false-pan
 *      regression: a region settling on the CURRENT car position must never
 *      pause, no matter how far the car moved since the last render.
 *   2. Source wiring in app/map.tsx — the GPS and simulated ticks update
 *      carPosRef synchronously BEFORE the follow animateCamera, both follow
 *      call sites are gated on isFollowPaused, the visible re-center chip
 *      clears the pause, and drive starts reset it.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FOLLOW_PAUSE_MS,
  FOLLOW_PAN_DRIFT_METERS,
  isFollowPaused,
  PROGRAMMATIC_CAMERA_SETTLE_MS,
  shouldPauseFollowOnRegionSettle,
} from '../lib/followPause';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ~0.009° latitude ≈ 1000 m
const P = (lat: number, lon: number) => ({ latitude: lat, longitude: lon });
const BASE = P(40.75, -73.98);
const FAR = P(40.76, -73.98); // ≈ 1.1 km north — well past the drift threshold
const NEAR = P(40.7501, -73.98); // ≈ 11 m north — within the threshold

// ── behavioral: isFollowPaused ────────────────────────────────────────────────
test('isFollowPaused true before the deadline, false at/after it', () => {
  assert.equal(isFollowPaused(1000, 2000), true);
  assert.equal(isFollowPaused(2000, 2000), false);
  assert.equal(isFollowPaused(3000, 2000), false);
  assert.equal(isFollowPaused(1000, 0), false); // never paused
});

// ── behavioral: region-settle pan detection ──────────────────────────────────
test('far region settle during an active drive pauses following', () => {
  assert.equal(
    shouldPauseFollowOnRegionSettle({
      driveActive: true, now: 5000, pauseUntil: 0, carPos: BASE, region: FAR,
    }),
    true,
  );
});

test('region settling on the car (programmatic follow animation) never pauses', () => {
  assert.equal(
    shouldPauseFollowOnRegionSettle({
      driveActive: true, now: 5000, pauseUntil: 0, carPos: BASE, region: NEAR,
    }),
    false,
  );
});

test('REGRESSION: fast-moving sim car — region settles on the CURRENT position, not a stale one', () => {
  // The sim tick can advance the car >250m between renders. The detector is
  // handed the synchronously-updated carPosRef, so the camera's own animation
  // completing at the new position must NOT read as a manual pan…
  const currentCarPos = FAR;
  assert.equal(
    shouldPauseFollowOnRegionSettle({
      driveActive: true, now: 5000, pauseUntil: 0, carPos: currentCarPos, region: FAR,
    }),
    false,
  );
  // …whereas comparing against the stale pre-tick position would have
  // (incorrectly) crossed the threshold. Documents why the sync ref matters.
  assert.equal(
    shouldPauseFollowOnRegionSettle({
      driveActive: true, now: 5000, pauseUntil: 0, carPos: BASE, region: FAR,
    }),
    true,
  );
});

test('no pause when idle, already paused, or car position unknown', () => {
  const base = { now: 5000, pauseUntil: 0, carPos: BASE, region: FAR } as const;
  assert.equal(shouldPauseFollowOnRegionSettle({ ...base, driveActive: false }), false);
  // already paused → a parked far-away view must not extend the pause
  assert.equal(
    shouldPauseFollowOnRegionSettle({ ...base, driveActive: true, pauseUntil: 5000 + FOLLOW_PAUSE_MS }),
    false,
  );
  assert.equal(
    shouldPauseFollowOnRegionSettle({ ...base, driveActive: true, carPos: null }),
    false,
  );
});

test('REGRESSION: a programmatic route fit cannot restart an expired manual-pause window', () => {
  const pauseUntil = 10_000;
  const fitStartedAt = 9_900;
  const routeFitCompletesAwayFromCar = FAR;

  // The driver's peek is still respected while the reroute settles.
  assert.equal(isFollowPaused(fitStartedAt, pauseUntil), true);
  // Once the pause expires, the next GPS tick gets exactly one normal
  // car-centered follow animation. Its settle remains at the car and cannot
  // create another pause.
  assert.equal(isFollowPaused(pauseUntil, pauseUntil), false);
  assert.equal(
    shouldPauseFollowOnRegionSettle({
      driveActive: true,
      now: pauseUntil,
      pauseUntil,
      carPos: BASE,
      region: BASE,
    }),
    false,
  );
  // A concurrent route fit may instead settle on its overview, far from the
  // car. It must not masquerade as a new manual pan after the old pause ends.
  assert.equal(
    shouldPauseFollowOnRegionSettle({
      driveActive: true,
      now: pauseUntil,
      pauseUntil,
      programmaticCameraUntil: fitStartedAt + PROGRAMMATIC_CAMERA_SETTLE_MS,
      carPos: BASE,
      region: routeFitCompletesAwayFromCar,
    }),
    false,
  );
  // The suppression is deliberately short-lived; a real later pan still wins.
  assert.equal(
    shouldPauseFollowOnRegionSettle({
      driveActive: true,
      now: fitStartedAt + PROGRAMMATIC_CAMERA_SETTLE_MS,
      pauseUntil,
      programmaticCameraUntil: fitStartedAt + PROGRAMMATIC_CAMERA_SETTLE_MS,
      carPos: BASE,
      region: routeFitCompletesAwayFromCar,
    }),
    true,
  );
});

test('REGRESSION: a reroute during a manual pause resumes with one follow move at expiry', () => {
  const pauseUntil = 10_000;
  let followAnimations = 0;
  const followTick = (now: number) => {
    if (!isFollowPaused(now, pauseUntil)) followAnimations += 1;
  };

  // The route can update while the driver is peeking around without moving the
  // camera. The next tick at the exact deadline resumes the normal follow once.
  followTick(pauseUntil - 1);
  followTick(pauseUntil);
  assert.equal(followAnimations, 1);
});

test('drift threshold and pause duration are sane', () => {
  assert.equal(FOLLOW_PAUSE_MS, 10_000);
  assert.equal(FOLLOW_PAN_DRIFT_METERS, 250);
  assert.equal(PROGRAMMATIC_CAMERA_SETTLE_MS, 1_500);
});

// ── source wiring: carPosRef updated synchronously before the follow camera ──
test('simulated tick syncs carPosRef before its follow animateCamera call', () => {
  // Locate the sim tick body (the setInterval inside startSimulatedDrive).
  const tickStart = mapSrc.indexOf('simTimerRef.current = setInterval');
  assert.ok(tickStart > -1, 'sim tick not found');
  const tick = mapSrc.slice(tickStart, tickStart + 3000);
  const refIdx = tick.indexOf('carPosRef.current = pos');
  const camIdx = tick.indexOf('animateCamera');
  assert.ok(refIdx > -1, 'sim tick must set carPosRef.current synchronously');
  assert.ok(camIdx > -1, 'sim tick follow animateCamera not found');
  assert.ok(refIdx < camIdx, 'carPosRef sync must happen BEFORE the follow camera animates');
});

test('GPS watch callback syncs carPosRef before its follow animateCamera call', () => {
  // Anchor on the drive watch specifically — an earlier idle-location watch
  // exists higher in the file.
  const watchStart = mapSrc.indexOf('const sub = await Location.watchPositionAsync');
  assert.ok(watchStart > -1, 'GPS watch not found');
  // Window widened: the road-snap block (#google-parity) and the GPS-recovery
  // announcement (#bulletproofing) sit between the carPosRef sync and the
  // follow camera call.
  const cb = mapSrc.slice(watchStart, watchStart + 8000);
  const refIdx = cb.indexOf('carPosRef.current = pos');
  const camIdx = cb.indexOf('animateCamera');
  assert.ok(refIdx > -1, 'GPS callback must set carPosRef.current synchronously');
  assert.ok(camIdx > -1, 'GPS follow animateCamera not found');
  assert.ok(refIdx < camIdx, 'carPosRef sync must happen BEFORE the follow camera animates');
});

// ── source wiring: both follow call sites are pause-gated ────────────────────
test('both GPS and sim follow cameras are gated on isFollowPaused', () => {
  const gates = mapSrc.match(/!isFollowPaused\(Date\.now\(\), followPauseUntilRef\.current\)/g) ?? [];
  assert.ok(gates.length >= 2, `expected both follow call sites gated, found ${gates.length}`);
});

// ── source wiring: pause lifecycle ───────────────────────────────────────────
test('re-center chip clears the pause; pan handler and region fallback set it; drive starts reset it', () => {
  assert.ok(
    /const resumeFollowCamera = useCallback\(\(\) => \{\s*\n\s*followPauseUntilRef\.current = 0;\s*\n\s*setFollowPauseUntil\(0\)/.test(mapSrc),
    'recenter must clear both the follow ref and visible paused state first',
  );
  assert.ok(mapSrc.includes('testID="follow-camera-recenter-chip"'), 'paused follow camera needs a visible re-center chip');
  assert.ok(mapSrc.includes('onPress={resumeFollowCamera}'), 're-center chip must resume the follow camera');
  assert.match(
    mapSrc,
    /const expiryTimer = setTimeout\([\s\S]*?setFollowPauseUntil\(0\)[\s\S]*?\}, remaining\)/,
    'visible paused state must clear when the pause deadline expires',
  );
  assert.ok(mapSrc.includes('onPanDrag={handleMapPanDrag}'), 'MapView must wire onPanDrag');
  const sets = mapSrc.match(/followPauseUntilRef\.current = Date\.now\(\) \+ FOLLOW_PAUSE_MS/g) ?? [];
  assert.ok(sets.length >= 2, 'both the pan gesture and the region fallback must set the pause');
  const resets = mapSrc.match(/followPauseUntilRef\.current = 0; \/\/ fresh trip always starts following/g) ?? [];
  assert.equal(resets.length, 2, 'both drive starts must reset the pause');
});

test('every route fit marks its own camera settle as programmatic before fitting', () => {
  const fits = [...mapSrc.matchAll(/mapRef\.current\?\.fitToCoordinates/g)];
  assert.ok(fits.length >= 6, 'expected route overview fits to remain present');
  for (const fit of fits) {
    const preceding = mapSrc.slice(Math.max(0, fit.index! - 180), fit.index);
    assert.match(
      preceding,
      /markProgrammaticCameraMove\(\);/,
      'a route fit must suppress drift fallback until its programmatic settle completes',
    );
  }
  const handler = mapSrc.slice(
    mapSrc.indexOf('const handleCameraRegionChange'),
    mapSrc.indexOf('// Clear any pending pan-refetch'),
  );
  assert.match(handler, /programmaticCameraUntil:\s*programmaticCameraUntilRef\.current/);
});

test('reroute success installs the new route without starting a competing route-fit animation', () => {
  const rerouteSuccess = mapSrc.slice(
    mapSrc.indexOf('const reroutingAlternatives = beginRouteAlternativesReload(newRoute);'),
    mapSrc.indexOf('// Lock stays held until GPS confirms the driver is back on the new route,'),
  );
  assert.ok(rerouteSuccess.length > 0, 'reroute success transaction not found');
  assert.doesNotMatch(
    rerouteSuccess,
    /fitToCoordinates|animateCamera/,
    'reroute must leave the paused peek view alone; the normal pause-gated follow tick recenters later',
  );
});
