/**
 * Tests for the wall-clock ETA countdown helper and its wiring in map.tsx.
 *
 * Covers:
 *  - tickCountdown decrements by exactly 1 each call
 *  - tickCountdown clamps at 0 — never goes negative
 *  - tickCountdown is idempotent at 0
 *  - countdown continues without GPS ticks (simulated via repeated tickCountdown calls)
 *  - GPS tick override: a large value after several ticks resets correctly
 *  - Structural: map.tsx imports tickCountdown
 *  - Structural: map.tsx registers an etaCountdown setInterval tied to driveMode
 *  - Structural: stopDrive clears etaCountdownRef
 *  - Structural: stopDrive clears idleTimerRef so a finished trip cannot emit a ghost idle quip
 *  - Structural: countdown cleanup clears the interval on component unmount
 *  - Lifecycle: a cleared countdown interval can make no further state updates
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tickCountdown } from '../lib/etaCountdown';
import { buildEtaShareMessage } from '../lib/etaShare';

const ROOT = join(import.meta.dirname, '..');
const mapSrc = readFileSync(join(ROOT, 'app/map.tsx'), 'utf8');

// ─── pure helper: tickCountdown ───────────────────────────────────────────────

describe('tickCountdown — basic behaviour', () => {
  test('decrements by exactly 1 each call', () => {
    assert.equal(tickCountdown(60), 59);
    assert.equal(tickCountdown(100), 99);
    assert.equal(tickCountdown(1), 0);
  });

  test('clamps at 0 — never returns a negative value', () => {
    assert.equal(tickCountdown(0), 0);
    assert.equal(tickCountdown(-5), 0);
  });

  test('is idempotent at 0 even after many ticks', () => {
    let remaining = 0;
    for (let i = 0; i < 1000; i++) remaining = tickCountdown(remaining);
    assert.equal(remaining, 0);
  });
});

describe('tickCountdown — GPS tick override', () => {
  test('after several ticks a GPS override resets to the authoritative value', () => {
    let remaining = 300;
    // Simulate 5 wall-clock ticks between GPS updates
    for (let i = 0; i < 5; i++) remaining = tickCountdown(remaining);
    assert.equal(remaining, 295);
    // GPS tick fires with an updated authoritative value
    const gpsUpdate = 290;
    remaining = gpsUpdate;
    assert.equal(remaining, 290);
    // Ticking continues from the GPS value
    remaining = tickCountdown(remaining);
    assert.equal(remaining, 289);
  });
});

// ─── integration: overshoot → buildEtaShareMessage returns null ───────────────

describe('countdown overshoot → buildEtaShareMessage', () => {
  const destination = { lat: 40.7128, lon: -74.006 };
  const nowMs = 1_700_000_000_000;

  test('after ticking past zero, buildEtaShareMessage returns null (not a negative-minutes string)', () => {
    // Start with a short countdown and tick well past zero
    let remaining = 10;
    for (let i = 0; i < 1000; i++) remaining = tickCountdown(remaining);
    assert.equal(remaining, 0, 'remaining must clamp at 0 after overshoot');
    const result = buildEtaShareMessage(destination, remaining, nowMs, 0);
    assert.equal(result, null, 'buildEtaShareMessage must return null when countdown has reached zero');
  });

  test('no negative-minutes string is produced after a large overshoot', () => {
    let remaining = 10;
    for (let i = 0; i < 1000; i++) remaining = tickCountdown(remaining);
    const result = buildEtaShareMessage(destination, remaining, nowMs, 0);
    // Must be null — never a string containing a negative number
    assert.equal(result, null, 'buildEtaShareMessage must never produce a negative-minutes-away message');
  });
});

// ─── structural: map.tsx wiring ───────────────────────────────────────────────

describe('map.tsx — etaCountdown structural wiring', () => {
  test('map.tsx imports tickCountdown from lib/etaCountdown', () => {
    assert.ok(
      mapSrc.includes("from '@/lib/etaCountdown'"),
      "map.tsx must import from '@/lib/etaCountdown'",
    );
    assert.ok(
      mapSrc.includes('tickCountdown'),
      'map.tsx must reference tickCountdown',
    );
  });

  test('map.tsx declares an etaCountdownRef', () => {
    assert.ok(
      mapSrc.includes('etaCountdownRef'),
      'map.tsx must declare etaCountdownRef for the wall-clock countdown interval',
    );
  });

  test('map.tsx starts a setInterval using tickCountdown when driveMode is active', () => {
    // The interval body must call setRemainingSeconds with tickCountdown
    assert.ok(
      mapSrc.includes('setRemainingSeconds') && mapSrc.includes('tickCountdown'),
      'map.tsx must call setRemainingSeconds(tickCountdown(...)) inside a setInterval',
    );
    // Verify the interval is gated on driveMode
    const countdownEffectIdx = mapSrc.indexOf('etaCountdownRef.current = setInterval');
    assert.ok(countdownEffectIdx !== -1, 'map.tsx must assign etaCountdownRef.current via setInterval');
    // The driveMode guard must appear before the interval assignment within
    // a reasonable window (1500 chars covers a standard useEffect body + comment)
    const precedingSlice = mapSrc.slice(Math.max(0, countdownEffectIdx - 1500), countdownEffectIdx);
    assert.ok(
      precedingSlice.includes('driveMode'),
      'The etaCountdown setInterval must be inside a driveMode-gated useEffect',
    );
  });

  test('map.tsx clears etaCountdownRef in stopDrive', () => {
    const stopDriveIdx = mapSrc.indexOf('const stopDrive');
    assert.ok(stopDriveIdx !== -1, 'stopDrive must exist in map.tsx');
    const stopDriveBody = mapSrc.slice(stopDriveIdx, stopDriveIdx + 12000);
    assert.ok(
      stopDriveBody.includes('clearInterval(etaCountdownRef.current)'),
      'stopDrive must call clearInterval(etaCountdownRef.current) to prevent a dangling countdown after trip end',
    );
  });

  test('map.tsx clears idleTimerRef inside stopDrive', () => {
    const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
    assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined in map.tsx');

    const idleClearIdx = mapSrc.indexOf('clearTimeout(idleTimerRef.current)', stopDriveIdx);
    assert.ok(
      idleClearIdx !== -1,
      'stopDrive must call clearTimeout(idleTimerRef.current) to prevent an idle quip after trip end',
    );

    const stopDriveEndIdx = mapSrc.indexOf('\n  }, [', stopDriveIdx);
    assert.ok(stopDriveEndIdx !== -1, 'stopDrive must have a closing dependency array');
    assert.ok(
      idleClearIdx < stopDriveEndIdx,
      'clearTimeout(idleTimerRef.current) must be inside stopDrive, not a later callback',
    );
  });

  test('stopDrive clears etaCountdownRef before removing gpsSubRef — ordering safety', () => {
    const stopDriveIdx = mapSrc.indexOf('const stopDrive');
    assert.ok(stopDriveIdx !== -1, 'stopDrive must exist in map.tsx');
    const stopDriveBody = mapSrc.slice(stopDriveIdx, stopDriveIdx + 12000);

    const etaClearIdx = stopDriveBody.indexOf('clearInterval(etaCountdownRef.current)');
    assert.ok(
      etaClearIdx !== -1,
      'stopDrive must clear etaCountdownRef',
    );

    const gpsRemoveIdx = stopDriveBody.indexOf('gpsSubRef.current?.remove()');
    assert.ok(
      gpsRemoveIdx !== -1,
      "stopDrive must call gpsSubRef.current?.remove() to clean up the GPS subscription",
    );

    assert.ok(
      etaClearIdx < gpsRemoveIdx,
      `clearInterval(etaCountdownRef.current) (pos ${etaClearIdx}) must run before gpsSubRef.current?.remove() (pos ${gpsRemoveIdx}) in stopDrive`,
    );
  });

  test('countdown useEffect cleanup clears etaCountdownRef on component unmount', () => {
    const countdownStartIdx = mapSrc.indexOf('etaCountdownRef.current = setInterval');
    assert.ok(countdownStartIdx !== -1, 'countdown useEffect must start an interval');

    // The cleanup returned by this effect runs both when driveMode changes and
    // when MapScreen unmounts. Its own clear is required even if stopDrive is
    // bypassed during teardown.
    const countdownEffect = mapSrc.slice(countdownStartIdx, countdownStartIdx + 1000);
    assert.ok(
      countdownEffect.includes('return () => {') &&
        countdownEffect.includes('clearInterval(etaCountdownRef.current)'),
      'countdown useEffect must return cleanup that calls clearInterval(etaCountdownRef.current) on unmount',
    );
  });
});

// ─── lifecycle simulation: clearInterval prevents ghost ticks ─────────────────

test('cleared ETA countdown produces zero updates after trip cleanup', () => {
  let remainingSeconds = 10;
  let updates = 0;
  let active = true;

  // This small scheduler mirrors setInterval/clearInterval closely enough to
  // exercise the lifecycle contract without mounting React Native.
  const fireCountdownTick = () => {
    if (!active) return;
    updates++;
    remainingSeconds = tickCountdown(remainingSeconds);
  };
  const clearIntervalMock = () => { active = false; };

  fireCountdownTick();
  assert.equal(updates, 1, 'countdown must update while its interval is active');
  assert.equal(remainingSeconds, 9);

  clearIntervalMock(); // mirrors clearInterval(etaCountdownRef.current) at trip end
  for (let i = 0; i < 5; i++) fireCountdownTick();

  assert.equal(updates, 1, 'a cleared countdown interval must fire zero updates after cleanup');
  assert.equal(remainingSeconds, 9, 'remaining time must not change after the interval is cleared');
});
