/**
 * Tests for {name} interpolation in greeting and arrival quip paths.
 *
 * Covers:
 *   1. greeting INSULT_LIBRARY — at least one quip per rage level contains {name}
 *   2. arrival INSULT_LIBRARY  — at least one quip per rage level contains {name}
 *   3. interpolateName with a set name returns the driver's actual name, not "{name}"
 *   4. interpolateName with an empty name strips the placeholder cleanly
 *   5. fireEvent source-level wiring — map.tsx wraps getFallbackQuip with
 *      interpolateName(getFallbackQuip(event, rageLevel), driverName) for ALL events,
 *      which means greeting and arrival quips are interpolated before being spoken.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { interpolateName, INSULT_LIBRARY } from '../lib/insults';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

const RAGE_LEVELS = [1, 2, 3] as const;

// ─── greeting library: {name} quips must exist ───────────────────────────────

describe('greeting INSULT_LIBRARY — {name} placeholder guard', () => {
  for (const level of RAGE_LEVELS) {
    test(`level ${level} has at least one quip containing {name}`, () => {
      const pool = INSULT_LIBRARY['greeting'][level];
      const hasNameQuip = pool.some((q) => q.includes('{name}'));
      assert.ok(
        hasNameQuip,
        `Expected at least one greeting quip at level ${level} to contain {name}.\n` +
          `Pool: ${JSON.stringify(pool)}`,
      );
    });
  }
});

// ─── arrival library: {name} quips must exist ────────────────────────────────

describe('arrival INSULT_LIBRARY — {name} placeholder guard', () => {
  for (const level of RAGE_LEVELS) {
    test(`level ${level} has at least one quip containing {name}`, () => {
      const pool = INSULT_LIBRARY['arrival'][level];
      const hasNameQuip = pool.some((q) => q.includes('{name}'));
      assert.ok(
        hasNameQuip,
        `Expected at least one arrival quip at level ${level} to contain {name}.\n` +
          `Pool: ${JSON.stringify(pool)}`,
      );
    });
  }
});

// ─── interpolateName: name set — driver hears their name ─────────────────────

describe('interpolateName — greeting/arrival quips with name set', () => {
  test('greeting quip: driver name replaces {name}', () => {
    const raw = "Alright, {name}. Let's get this over with.";
    const result = interpolateName(raw, 'Sandra');
    assert.ok(
      !result.includes('{name}'),
      `Expected {name} to be replaced — got: "${result}"`,
    );
    assert.ok(
      result.includes('Sandra'),
      `Expected driver name "Sandra" in result — got: "${result}"`,
    );
  });

  test('arrival quip: driver name replaces {name}', () => {
    const raw = "We're here, {name}. You can stop driving now.";
    const result = interpolateName(raw, 'Marcus');
    assert.ok(
      !result.includes('{name}'),
      `Expected {name} to be replaced — got: "${result}"`,
    );
    assert.ok(
      result.includes('Marcus'),
      `Expected driver name "Marcus" in result — got: "${result}"`,
    );
  });

  test('all greeting {name} quips at every rage level resolve to the driver name', () => {
    const driverName = 'Taylor';
    for (const level of RAGE_LEVELS) {
      for (const raw of INSULT_LIBRARY['greeting'][level]) {
        const result = interpolateName(raw, driverName);
        assert.ok(
          !result.includes('{name}'),
          `greeting level ${level}: {name} not replaced in "${raw}" — got: "${result}"`,
        );
        if (raw.includes('{name}')) {
          assert.ok(
            result.includes(driverName),
            `greeting level ${level}: "${driverName}" missing from result of "${raw}" — got: "${result}"`,
          );
        }
      }
    }
  });

  test('all arrival {name} quips at every rage level resolve to the driver name', () => {
    const driverName = 'Jordan';
    for (const level of RAGE_LEVELS) {
      for (const raw of INSULT_LIBRARY['arrival'][level]) {
        const result = interpolateName(raw, driverName);
        assert.ok(
          !result.includes('{name}'),
          `arrival level ${level}: {name} not replaced in "${raw}" — got: "${result}"`,
        );
        if (raw.includes('{name}')) {
          assert.ok(
            result.includes(driverName),
            `arrival level ${level}: "${driverName}" missing from result of "${raw}" — got: "${result}"`,
          );
        }
      }
    }
  });
});

// ─── interpolateName: name empty — placeholder stripped cleanly ───────────────

describe('interpolateName — greeting/arrival quips with empty name', () => {
  test('greeting quip: {name} removed, no double-space, non-empty result', () => {
    const raw = "Alright, {name}. Let's get this over with.";
    const result = interpolateName(raw, '');
    assert.ok(
      !result.includes('{name}'),
      `Expected {name} to be removed — got: "${result}"`,
    );
    assert.ok(!/  /.test(result), `Double-space found after removal — got: "${result}"`);
    assert.ok(result.trim().length > 0, `Result must not be empty — got: "${result}"`);
  });

  test('arrival quip: {name} removed, no double-space, non-empty result', () => {
    const raw = "We're here, {name}. Get out of the car.";
    const result = interpolateName(raw, '');
    assert.ok(
      !result.includes('{name}'),
      `Expected {name} to be removed — got: "${result}"`,
    );
    assert.ok(!/  /.test(result), `Double-space found after removal — got: "${result}"`);
    assert.ok(result.trim().length > 0, `Result must not be empty — got: "${result}"`);
  });

  test('all greeting {name} quips at every rage level strip gracefully when name is empty', () => {
    for (const level of RAGE_LEVELS) {
      for (const raw of INSULT_LIBRARY['greeting'][level]) {
        if (!raw.includes('{name}')) continue;
        const result = interpolateName(raw, '');
        assert.ok(
          !result.includes('{name}'),
          `greeting level ${level}: {name} not stripped from "${raw}" — got: "${result}"`,
        );
        assert.ok(
          !/  /.test(result),
          `greeting level ${level}: double-space after strip in "${raw}" — got: "${result}"`,
        );
        assert.ok(
          result.trim().length > 0,
          `greeting level ${level}: result is empty after stripping "${raw}"`,
        );
      }
    }
  });

  test('all arrival {name} quips at every rage level strip gracefully when name is empty', () => {
    for (const level of RAGE_LEVELS) {
      for (const raw of INSULT_LIBRARY['arrival'][level]) {
        if (!raw.includes('{name}')) continue;
        const result = interpolateName(raw, '');
        assert.ok(
          !result.includes('{name}'),
          `arrival level ${level}: {name} not stripped from "${raw}" — got: "${result}"`,
        );
        assert.ok(
          !/  /.test(result),
          `arrival level ${level}: double-space after strip in "${raw}" — got: "${result}"`,
        );
        assert.ok(
          result.trim().length > 0,
          `arrival level ${level}: result is empty after stripping "${raw}"`,
        );
      }
    }
  });
});

// ─── fireEvent source-level wiring ───────────────────────────────────────────
//
// fireEvent retains one raw fallback and interpolates it with driverNameRef.current
// at playback, covering every NavigationEvent including greeting and arrival.
// These tests confirm that call is present so no future refactor can silently
// remove the interpolation for specific events.

describe('fireEvent source-level wiring — interpolateName covers greeting and arrival', () => {
  test('map.tsx imports interpolateName from @/lib/insults', () => {
    assert.ok(
      /import\s*\{[^}]*\binterpolateName\b[^}]*\}\s*from\s*['"]@\/lib\/insults['"]/.test(mapSrc),
      'Expected: interpolateName imported from @/lib/insults in map.tsx',
    );
  });

  test('fireEvent retains a raw characterFallback for all events', () => {
    // characterFallback delegates to getFallbackQuip for the Karen companion.
    assert.ok(
      mapSrc.includes('const fallback = characterFallback(event, rageLevel)'),
      'Expected fireEvent to retain characterFallback as a raw template until playback',
    );
    const cfStart = mapSrc.indexOf('const characterFallback = useCallback');
    assert.ok(cfStart !== -1, 'characterFallback useCallback not found in map.tsx');
    assert.ok(
      mapSrc.slice(cfStart, cfStart + 900).includes('getFallbackQuip(event, level)'),
      'characterFallback must delegate to getFallbackQuip(event, level) for the karen companion',
    );
  });

  test('fireEvent interpolates fallback with the live name before speak()', () => {
    assert.ok(
      /speakGuarded\(interpolateName\(fallback,\s*driverNameRef\.current\)\)/.test(mapSrc),
      'Expected fallback playback to interpolate with driverNameRef.current in map.tsx',
    );
  });

  test('fireEvent dependency array includes driverName — stale closure guard', () => {
    // driverName must be in the useCallback dep array so fireEvent always sees
    // the current name value, not a snapshot from mount.
    assert.ok(
      /\[rageLevel,\s*speak,\s*addRageEvent,\s*driverName/.test(mapSrc),
      'Expected: driverName in fireEvent useCallback dependency array — stale closure would send raw "{name}" to the driver',
    );
  });

  test('map.tsx imports getFallbackQuip from @/lib/insults', () => {
    assert.ok(
      /import\s*\{[^}]*\bgetFallbackQuip\b[^}]*\}\s*from\s*['"]@\/lib\/insults['"]/.test(mapSrc),
      'Expected: getFallbackQuip imported from @/lib/insults in map.tsx',
    );
  });
});
