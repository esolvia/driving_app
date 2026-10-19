/**
 * A driver can cross the 40 m arrival circle in one or two GPS readings. The
 * near-miss gate ends an active GPS trip once that partial streak has passed
 * well beyond the destination, without weakening the normal three-fix debounce.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

const ARRIVE_METERS = 40;
const ARRIVE_NEAR_MISS_METERS = 80;

function processArrivalTick(
  state: { arriveCount: number; stopped: boolean },
  distanceMeters: number,
  isActiveGpsDrive: boolean,
  accuracyMeters: number | null = 10,
): void {
  const arrivalFixOk =
    accuracyMeters != null && accuracyMeters > 0 && accuracyMeters <= 35;

  if (distanceMeters < ARRIVE_METERS && arrivalFixOk) {
    state.arriveCount += 1;
    return;
  }

  if (
    isActiveGpsDrive &&
    arrivalFixOk &&
    state.arriveCount >= 1 &&
    distanceMeters > ARRIVE_NEAR_MISS_METERS
  ) {
    state.stopped = true;
    return;
  }

  state.arriveCount = 0;
}

test('map.tsx declares the near-miss arrival radius', () => {
  assert.match(
    mapSrc,
    /const ARRIVE_NEAR_MISS_METERS\s*=\s*80/,
    'Expected an 80 m near-miss arrival threshold',
  );
});

test('near-miss fallback requires an active GPS drive and a prior qualifying arrival fix', () => {
  const distanceCheckIdx = mapSrc.indexOf('distToDest > ARRIVE_NEAR_MISS_METERS');
  assert.notEqual(distanceCheckIdx, -1, 'Expected near-miss distance check in map.tsx');
  const nearMissBlock = mapSrc.slice(distanceCheckIdx - 300, distanceCheckIdx + 700);
  assert.match(nearMissBlock, /driveModeRef\.current === 'gps'/);
  assert.match(nearMissBlock, /arrivalFixOk/);
  assert.match(nearMissBlock, /arriveCountRef\.current >= 1/);
  assert.match(nearMissBlock, /stopDrive\(destName\)/);
});

test('one qualifying in-range fix followed by passing the near-miss radius ends the trip', () => {
  const state = { arriveCount: 0, stopped: false };
  processArrivalTick(state, 35, true);
  processArrivalTick(state, 81, true);

  assert.equal(state.stopped, true);
});

test('leaving the arrival zone without passing the near-miss radius resets the normal debounce', () => {
  const state = { arriveCount: 0, stopped: false };
  processArrivalTick(state, 35, true);
  processArrivalTick(state, 60, true);

  assert.equal(state.stopped, false);
  assert.equal(state.arriveCount, 0);
});

test('a stale callback cannot trigger near-miss arrival after navigation ends', () => {
  const state = { arriveCount: 1, stopped: false };
  processArrivalTick(state, 81, false);

  assert.equal(state.stopped, false);
  assert.equal(state.arriveCount, 0);
});

test('a poor-accuracy far fix cannot turn GPS drift into a false arrival', () => {
  const state = { arriveCount: 0, stopped: false };
  processArrivalTick(state, 35, true, 10);
  processArrivalTick(state, 81, true, 60);

  assert.equal(state.stopped, false);
  assert.equal(state.arriveCount, 0);
});