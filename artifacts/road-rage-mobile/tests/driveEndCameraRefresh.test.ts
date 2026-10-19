/**
 * Regression guard for the one-shot camera refresh at drive end. Short trips
 * commonly end inside the already loaded camera area, and must not spend an
 * additional camera API request.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '..', 'app', 'map.tsx'), 'utf8');

const stopDrive = mapSrc.slice(
  mapSrc.indexOf('const stopDrive = useCallback'),
  mapSrc.indexOf('// ── Road Trip Mode'),
);

test('drive-end camera refresh fetches only outside the loaded area while the layer is on', () => {
  const refresh = stopDrive.slice(
    stopDrive.indexOf('// Refresh the camera layer once around the arrival point'),
    stopDrive.indexOf('\n  // eslint-disable-next-line react-hooks/exhaustive-deps'),
  );

  assert.match(
    refresh,
    /if\s*\(\s*showCamerasRef\.current\s*&&\s*finalPosForCameras\s*\)/,
    'camera refresh must be disabled when the camera layer is off',
  );
  assert.match(refresh, /const\s+last\s*=\s*lastCameraBboxRef\.current/);
  assert.match(
    refresh,
    /finalPosForCameras\.latitude\s*<\s*last\.minLat\s*\|\|\s*finalPosForCameras\.latitude\s*>\s*last\.maxLat/,
    'latitude inside the last bbox must not count as outside',
  );
  assert.match(
    refresh,
    /finalPosForCameras\.longitude\s*<\s*last\.minLon\s*\|\|\s*finalPosForCameras\.longitude\s*>\s*last\.maxLon/,
    'longitude inside the last bbox must not count as outside',
  );

  const outsideGuard = refresh.indexOf('if (outside)');
  const reportsFetch = refresh.indexOf('fetchCameraReports(bbox)');
  const camerasFetch = refresh.indexOf('fetchCameras(bbox)');
  assert.ok(outsideGuard !== -1, 'an outside-bbox guard must exist');
  assert.ok(
    reportsFetch > outsideGuard && camerasFetch > outsideGuard,
    'both drive-end camera fetches must remain inside the outside-bbox guard',
  );
});