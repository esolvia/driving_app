/**
 * Regression tests for the fullscreen parking-photo viewer (#953).
 *
 * Contract:
 *  - The parked-car info sheet's photo is wrapped in a Pressable that opens
 *    the fullscreen viewer (parkingPhotoViewerVisible).
 *  - The viewer is rendered with the parking spot's photoUri and a close
 *    handler that hides it again.
 *  - ParkingPhotoViewer itself supports pinch, pan, double-tap zoom, has a
 *    close button, and resets zoom state whenever it becomes visible.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getFocalZoomTranslation } from '../lib/photoZoom';

const mapSrc = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');
const viewerSrc = readFileSync(
  join(__dirname, '..', 'components', 'ParkingPhotoViewer.tsx'),
  'utf8',
);

test('map.tsx wraps the parking info photo in a Pressable that opens the viewer', () => {
  assert.match(mapSrc, /testID="parking-info-photo"/);
  const pressableIdx = mapSrc.indexOf('testID="parking-info-photo"');
  const window = mapSrc.slice(pressableIdx, pressableIdx + 400);
  assert.match(window, /setParkingPhotoViewerVisible\(true\)/);
  assert.match(window, /parkingSpot\.photoUri/);
});

test('map.tsx renders ParkingPhotoViewer with photoUri and a close handler', () => {
  assert.match(mapSrc, /<ParkingPhotoViewer/);
  const idx = mapSrc.indexOf('<ParkingPhotoViewer');
  const window = mapSrc.slice(idx, idx + 400);
  assert.match(window, /visible=\{parkingPhotoViewerVisible\}/);
  assert.match(window, /parkingSpot\?\.photoUri/);
  assert.match(window, /setParkingPhotoViewerVisible\(false\)/);
});

test('ParkingPhotoViewer supports pinch, pan and double-tap gestures', () => {
  assert.match(viewerSrc, /Gesture\.Pinch\(\)/);
  assert.match(viewerSrc, /Gesture\.Pan\(\)/);
  assert.match(viewerSrc, /numberOfTaps\(2\)/);
});

test('pinch zoom keeps a corner focal image point under the fingers', () => {
  const focalX = -140;
  const focalY = -230;
  const result = getFocalZoomTranslation({
    previousScale: 1,
    nextScale: 2,
    focalX,
    focalY,
    translateX: 0,
    translateY: 0,
    viewportWidth: 400,
    viewportHeight: 800,
  });

  // p = t + scale * imagePoint. The focal point is the image point at scale 1.
  assert.equal(result.x + 2 * focalX, focalX);
  assert.equal(result.y + 2 * focalY, focalY);
});

test('pinch zoom translation stays inside the visible image bounds', () => {
  const result = getFocalZoomTranslation({
    previousScale: 1,
    nextScale: 2,
    focalX: 1_000,
    focalY: -1_000,
    translateX: 0,
    translateY: 0,
    viewportWidth: 400,
    viewportHeight: 800,
  });

  assert.deepEqual(result, { x: -200, y: 400 });
});

test('pinch zoom does not move the image when scale is unchanged', () => {
  const result = getFocalZoomTranslation({
    previousScale: 2,
    nextScale: 2,
    focalX: -150,
    focalY: 250,
    translateX: 42,
    translateY: -99,
    viewportWidth: 400,
    viewportHeight: 800,
  });

  assert.deepEqual(result, { x: 42, y: -99 });
});

test('ParkingPhotoViewer has a close button and dismisses via onClose', () => {
  assert.match(viewerSrc, /testID="parking-photo-close"/);
  assert.match(viewerSrc, /onRequestClose=\{onClose\}/);
  assert.match(viewerSrc, /onPress=\{onClose\}/);
});

test('ParkingPhotoViewer resets zoom/pan state every time it opens', () => {
  // The reset effect must key off `visible` so a previous zoom never lingers.
  const effectIdx = viewerSrc.indexOf('if (visible) {');
  assert.notEqual(effectIdx, -1);
  const window = viewerSrc.slice(effectIdx, effectIdx + 400);
  assert.match(window, /scale\.value = 1/);
  assert.match(window, /translateX\.value = 0/);
  assert.match(window, /translateY\.value = 0/);
});
