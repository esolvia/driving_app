/**
 * Confirms the simulated speed helper returns a pedestrian-appropriate
 * pace in walking mode — walkers should never appear to be doing 25 mph.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { simSpeed } from '../lib/simSpeed';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── simSpeed helper — walking mode ──────────────────────────────────────────

describe('simSpeed — walking mode', () => {
  test('returns a speed below 8 mph (well within pedestrian range)', () => {
    for (let i = 0; i < 200; i++) {
      const speed = simSpeed('walking');
      assert.ok(
        speed < 8,
        `Expected walking simSpeed < 8 mph, got ${speed.toFixed(2)}`,
      );
    }
  });

  test('returns a speed of at least 2 mph (above the slow-pace threshold)', () => {
    for (let i = 0; i < 200; i++) {
      const speed = simSpeed('walking');
      assert.ok(
        speed >= 2,
        `Expected walking simSpeed >= 2 mph, got ${speed.toFixed(2)}`,
      );
    }
  });

  test('returns a speed strictly below 4 mph (2 + random() * 2)', () => {
    for (let i = 0; i < 200; i++) {
      const speed = simSpeed('walking');
      assert.ok(
        speed < 4,
        `Expected walking simSpeed < 4 mph, got ${speed.toFixed(2)}`,
      );
    }
  });
});

// ─── simSpeed helper — driving mode ──────────────────────────────────────────

describe('simSpeed — driving mode', () => {
  test('returns an urban driving speed within the inclusive 22–30 mph range', () => {
    for (let i = 0; i < 200; i++) {
      const speed = simSpeed('driving');
      assert.ok(
        speed >= 22 && speed <= 30,
        `Expected driving simSpeed within 22–30 mph, got ${speed.toFixed(2)}`,
      );
    }
  });
});

// ─── map.tsx source-level wiring ─────────────────────────────────────────────

describe('map.tsx — simSpeed wiring', () => {
  test('imports simSpeed from @/lib/simSpeed', () => {
    assert.ok(
      /import\s*\{[^}]*\bsimSpeed\b[^}]*\}\s*from\s*['"]@\/lib\/simSpeed['"]/.test(mapSrc),
      'Expected: simSpeed imported from @/lib/simSpeed in map.tsx',
    );
  });

  test('the sim loop samples once and sends that sample to the displayed speed state', () => {
    assert.ok(
      mapSrc.includes('const simulatedSpeedMph = simSpeed(travelModeRef.current);'),
      'Expected: the simulated drive interval to capture simSpeed in simulatedSpeedMph',
    );
    assert.ok(
      mapSrc.includes('setCurrentSpeedMph(simulatedSpeedMph);'),
      'Expected: the simulated speed sample to drive setCurrentSpeedMph',
    );
  });

  test('walking clean-run accumulation uses the exact speed displayed in the sim path', () => {
    const sampleStart = mapSrc.indexOf('const simulatedSpeedMph = simSpeed(travelModeRef.current);');
    assert.ok(sampleStart !== -1, 'Expected: simulated speed sample in map.tsx');
    const paceBlock = mapSrc.slice(sampleStart, sampleStart + 450);

    assert.ok(
      paceBlock.includes('walkingSpeedSumRef.current += simulatedSpeedMph;'),
      'Expected: walking accumulator to add the same simulatedSpeedMph shown in the HUD',
    );
    assert.equal(
      (paceBlock.match(/simSpeed\(travelModeRef\.current\)/g) ?? []).length,
      1,
      'Expected: exactly one random simSpeed sample per simulated tick',
    );
  });

  test('hardcoded 22 + Math.random() * 8 speed is no longer used as a bare argument to setCurrentSpeedMph', () => {
    // The old pattern must be gone from the sim loop call
    assert.ok(
      !mapSrc.includes('setCurrentSpeedMph(22 + Math.random()'),
      'Expected: old hardcoded driving-speed argument removed from setCurrentSpeedMph call site',
    );
  });

  test('NavigationHUD receives the live simulated speed state, which stays below 8 mph when walking', () => {
    const hudStart = mapSrc.indexOf('<NavigationHUD');
    assert.ok(hudStart !== -1, 'Expected NavigationHUD render call in map.tsx');

    const hudEnd = mapSrc.indexOf('/>', hudStart);
    assert.ok(hudEnd !== -1, 'Expected NavigationHUD render call to close');

    const hudProps = mapSrc.slice(hudStart, hudEnd);
    assert.ok(
      hudProps.includes('speedMph={currentSpeedMph}'),
      'Expected NavigationHUD speedMph prop to receive currentSpeedMph',
    );

    for (let i = 0; i < 200; i++) {
      const hudSpeed = simSpeed('walking');
      assert.ok(
        hudSpeed < 8,
        `Expected the walking HUD speed source to stay below 8 mph, got ${hudSpeed.toFixed(2)}`,
      );
    }
  });
});
