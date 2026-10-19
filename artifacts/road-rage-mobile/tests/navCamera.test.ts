/**
 * Tests for the per-travel-mode navigation follow camera (task: walking
 * camera must stay street-level, and the manual zoom-in button must never
 * zoom OUT mid-drive).
 *
 * Layers tested:
 *   1. Behavioral — navCameraFor() / zoomInCameraFrom() from lib/navCamera.ts:
 *      mode → preset mapping, and zoom-in being strictly tighter (higher
 *      zoom, lower altitude) than every possible base camera.
 *   2. Source wiring in app/map.tsx — every nav follow/recenter/zoom-in call
 *      site uses navCameraFor(travelModeRef.current); no stale hardcoded
 *      follow presets remain.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DRIVE_NAV_CAMERA,
  WALK_NAV_CAMERA,
  IDLE_ZOOM_BASE,
  ZOOM_OUT_CEILING,
  navCameraFor,
  zoomInCameraFrom,
  zoomOutCameraFrom,
} from '../lib/navCamera';
import type { TravelMode } from '../lib/nav';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '..', 'app', 'map.tsx'), 'utf8');

// ─── behavioral: mode → preset ───────────────────────────────────────────────

test('driving mode uses the tight driving follow camera (55/18/250)', () => {
  assert.deepStrictEqual(navCameraFor('driving'), { pitch: 55, zoom: 18, altitude: 250 });
  assert.strictEqual(navCameraFor('driving'), DRIVE_NAV_CAMERA);
});

test('walking mode uses the street-level walking camera (60/19/130)', () => {
  assert.deepStrictEqual(navCameraFor('walking'), { pitch: 60, zoom: 19, altitude: 130 });
  assert.strictEqual(navCameraFor('walking'), WALK_NAV_CAMERA);
});

test('non-walking modes (bicycling, transit) fall back to the driving camera', () => {
  assert.strictEqual(navCameraFor('bicycling'), DRIVE_NAV_CAMERA);
  assert.strictEqual(navCameraFor('transit'), DRIVE_NAV_CAMERA);
});

test('walking camera is strictly closer to street level than driving', () => {
  assert.ok(WALK_NAV_CAMERA.zoom > DRIVE_NAV_CAMERA.zoom, 'walking zoom must be tighter');
  assert.ok(WALK_NAV_CAMERA.altitude < DRIVE_NAV_CAMERA.altitude, 'walking altitude must be lower');
});

// ─── behavioral: zoom-in is always tighter than the base camera ──────────────

const MODES: TravelMode[] = ['driving', 'walking', 'bicycling', 'transit'];

test('zoom-in is strictly tighter than the follow camera for every mode', () => {
  for (const mode of MODES) {
    const base = navCameraFor(mode);
    const zoomed = zoomInCameraFrom(base);
    assert.ok(zoomed.zoom > base.zoom, `${mode}: zoom-in must raise zoom`);
    assert.ok(zoomed.altitude < base.altitude, `${mode}: zoom-in must lower altitude`);
  }
});

test('zoom-in from the idle base is strictly tighter too', () => {
  const zoomed = zoomInCameraFrom(IDLE_ZOOM_BASE);
  assert.ok(zoomed.zoom > IDLE_ZOOM_BASE.zoom);
  assert.ok(zoomed.altitude < IDLE_ZOOM_BASE.altitude);
});

test('zoom-in altitude floors at 60 m and never inverts', () => {
  assert.deepStrictEqual(zoomInCameraFrom({ zoom: 19, altitude: 130 }), { zoom: 20, altitude: 65 });
  // Floor case: an already-very-low base clamps to 60, still not higher than base.
  assert.deepStrictEqual(zoomInCameraFrom({ zoom: 21, altitude: 70 }), { zoom: 22, altitude: 60 });
});

test('consecutive zoom-ins keep stepping in and hold at the 60 m altitude floor', () => {
  const first = zoomInCameraFrom(DRIVE_NAV_CAMERA);
  const second = zoomInCameraFrom(first);
  const third = zoomInCameraFrom(second);
  const fourth = zoomInCameraFrom(third);

  assert.deepStrictEqual(first, { zoom: 19, altitude: 125 });
  assert.deepStrictEqual(second, { zoom: 20, altitude: 63 });
  assert.deepStrictEqual(third, { zoom: 21, altitude: 60 });
  assert.deepStrictEqual(fourth, { zoom: 22, altitude: 60 });
});

// ─── behavioral: zoom-out steps out relative to the base camera ──────────────

test('zoom-out is strictly wider than the follow camera for every mode', () => {
  for (const mode of MODES) {
    const base = navCameraFor(mode);
    const zoomed = zoomOutCameraFrom(base);
    assert.ok(zoomed.zoom < base.zoom, `${mode}: zoom-out must lower zoom`);
    assert.ok(zoomed.altitude > base.altitude, `${mode}: zoom-out must raise altitude`);
  }
});

test('a walker steps out one level (19→18), not to a whole-city view', () => {
  assert.deepStrictEqual(zoomOutCameraFrom(WALK_NAV_CAMERA), { zoom: 18, altitude: 260 });
});

test('a driver steps out one level (18→17)', () => {
  assert.deepStrictEqual(zoomOutCameraFrom(DRIVE_NAV_CAMERA), { zoom: 17, altitude: 500 });
});

test('zoom-out from the idle base is strictly wider too', () => {
  const zoomed = zoomOutCameraFrom(IDLE_ZOOM_BASE);
  assert.ok(zoomed.zoom < IDLE_ZOOM_BASE.zoom);
  assert.ok(zoomed.altitude > IDLE_ZOOM_BASE.altitude);
});

test('zoom-out clamps at the city-view ceiling and never inverts', () => {
  // Already at (or past) the ceiling: stays clamped, never goes wider.
  assert.deepStrictEqual(zoomOutCameraFrom(ZOOM_OUT_CEILING), ZOOM_OUT_CEILING);
  assert.deepStrictEqual(zoomOutCameraFrom({ zoom: 11, altitude: 20000 }), ZOOM_OUT_CEILING);
  // One step above the ceiling clamps altitude to exactly the ceiling.
  assert.deepStrictEqual(zoomOutCameraFrom({ zoom: 13, altitude: 7000 }), {
    zoom: 12,
    altitude: 12000,
  });
});

test('consecutive zoom-outs keep stepping out until the city-view ceiling', () => {
  let camera: { zoom: number; altitude: number } = DRIVE_NAV_CAMERA;
  const targets: Array<{ zoom: number; altitude: number }> = [];
  for (let tap = 0; tap < 7; tap += 1) {
    camera = zoomOutCameraFrom(camera);
    targets.push(camera);
  }

  assert.deepStrictEqual(targets, [
    { zoom: 17, altitude: 500 },
    { zoom: 16, altitude: 1000 },
    { zoom: 15, altitude: 2000 },
    { zoom: 14, altitude: 4000 },
    { zoom: 13, altitude: 8000 },
    ZOOM_OUT_CEILING,
    ZOOM_OUT_CEILING,
  ]);
});

test('zoom-out mirrors zoom-in: a round trip returns to the mode camera zoom', () => {
  for (const mode of MODES) {
    const base = navCameraFor(mode);
    assert.strictEqual(zoomOutCameraFrom(zoomInCameraFrom(base)).zoom, base.zoom);
  }
});

// ─── source wiring: map.tsx call sites ───────────────────────────────────────

test('map.tsx imports the camera helpers from lib/navCamera', () => {
  assert.match(
    mapSrc,
    // Order-tolerant: the import list also carries speedAdaptiveNavCamera (#google-parity).
    /import\s*\{[^}]*navCameraFor,[^}]*zoomInCameraFrom,\s*zoomOutCameraFrom,\s*IDLE_ZOOM_BASE\s*\}\s*from\s*'@\/lib\/navCamera'/,
    'map.tsx must import navCameraFor/zoomInCameraFrom/zoomOutCameraFrom/IDLE_ZOOM_BASE from @/lib/navCamera',
  );
  assert.ok(
    !/const\s+(DRIVE|WALK)_NAV_CAMERA\s*=/.test(mapSrc),
    'map.tsx must not redefine the nav camera presets locally',
  );
});

test('all follow/recenter camera calls select the camera per travel mode', () => {
  const calls = mapSrc.match(/navCameraFor\(travelModeRef\.current, navOverviewRef\.current\)/g) ?? [];
  assert.ok(
    calls.length >= 4,
    `expected ≥4 navCameraFor(travelModeRef.current, navOverviewRef.current) call sites ` +
      `(sim tick, drive start, GPS tick, recenter/zoom-in), found ${calls.length}`,
  );
  // Every call site must pass the live travel-mode ref first; the overview
  // flag may be the ref mirror or a just-computed `next` (the toggle button).
  const wrongArg = mapSrc.match(/navCameraFor\((?!travelModeRef\.current[,)])/g) ?? [];
  assert.deepStrictEqual(wrongArg, [], 'navCameraFor must always receive travelModeRef.current first');
});

test('mid-drive recenter uses the mode camera, not a flat idle zoom', () => {
  const handlerStart = mapSrc.indexOf('const resumeFollowCamera = useCallback');
  const recenter = mapSrc.slice(handlerStart, handlerStart + 1500);
  assert.ok(handlerStart > -1, 'shared resumeFollowCamera handler must exist');
  assert.match(
    mapSrc,
    /onRecenter=\{resumeFollowCamera\}/,
    'the map control must use the shared resumeFollowCamera handler',
  );
  assert.match(
    recenter,
    /driveMode !== 'none'[\s\S]*?navCameraFor\(travelModeRef\.current, navOverviewRef\.current\)/,
    'resumeFollowCamera must return to navCameraFor(travelModeRef.current) mid-drive',
  );
});

test('zoom-in button keeps stepping from its previous target mid-drive', () => {
  const zoomIn = mapSrc.slice(mapSrc.indexOf('onZoomIn='));
  const body = zoomIn.slice(0, zoomIn.indexOf('onZoomOut='));
  assert.match(
    body,
    /driveMode !== 'none'\s*\?\s*navCameraFor\(travelModeRef\.current, navOverviewRef\.current\)\s*:\s*IDLE_ZOOM_BASE/,
    'onZoomIn base must be navCameraFor(travelModeRef.current) mid-drive, IDLE_ZOOM_BASE otherwise',
  );
  assert.match(
    body,
    /zoomInCameraFrom\(base\)/,
    'onZoomIn must apply zoomInCameraFrom to the base camera',
  );
  assert.match(
    body,
    /manualZoomCameraRef\.current\s*=\s*camera/,
    'onZoomIn must retain its target for the next tap',
  );
});

test('zoom-out button keeps stepping from its previous target, not a fixed preset', () => {
  const zoomOut = mapSrc.slice(mapSrc.indexOf('onZoomOut='));
  const body = zoomOut.slice(0, zoomOut.indexOf('onChooseMap='));
  assert.match(
    body,
    /driveMode !== 'none'\s*\?\s*navCameraFor\(travelModeRef\.current, navOverviewRef\.current\)\s*:\s*IDLE_ZOOM_BASE/,
    'onZoomOut base must be navCameraFor(travelModeRef.current) mid-drive, IDLE_ZOOM_BASE otherwise',
  );
  assert.match(
    body,
    /zoomOutCameraFrom\(base\)/,
    'onZoomOut must apply zoomOutCameraFrom to the base camera',
  );
  assert.match(
    body,
    /manualZoomCameraRef\.current\s*=\s*camera/,
    'onZoomOut must retain its target for the next tap',
  );
  assert.ok(
    !/animateCamera\(\{\s*zoom:\s*12,\s*altitude:\s*12000\s*\}/.test(body),
    'onZoomOut must not snap to the fixed 12/12000 city preset',
  );
});

test('recenter clears the manual zoom target before returning to follow view', () => {
  const handlerStart = mapSrc.indexOf('const resumeFollowCamera = useCallback');
  const recenter = mapSrc.slice(handlerStart, handlerStart + 1500);
  assert.ok(handlerStart > -1, 'shared resumeFollowCamera handler must exist');
  assert.match(
    recenter,
    /followPauseUntilRef\.current\s*=\s*0[\s\S]*?manualZoomCameraRef\.current\s*=\s*null/,
    'resumeFollowCamera must clear a manual zoom target before resuming follow mode',
  );
});
