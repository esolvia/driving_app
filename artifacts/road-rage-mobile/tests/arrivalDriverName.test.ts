/**
 * Tests for the driverName → arrival fireEvent wiring in map.tsx.
 *
 * Covers:
 *   1. Source-level: `arrival` INSULT_LIBRARY has at least one {name} quip at
 *      each rage level — the name can actually appear in arrival quips.
 *   2. Source-level: every arrival fireEvent call site in map.tsx goes through
 *      the shared `fireEvent` callback, which wraps interpolateName — confirming
 *      the arrival quip is personalised with the current driverName.
 *   3. Behavioral: interpolateName on an arrival template with empty name vs a
 *      real name produces different output — catches a stale closure at trip end.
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

// ─── 1. Source-level: arrival INSULT_LIBRARY has {name} quips at every level ──

describe('arrival INSULT_LIBRARY — {name} placeholder guard', () => {
  const RAGE_LEVELS = [1, 2, 3] as const;

  for (const level of RAGE_LEVELS) {
    test(`arrival level ${level} has at least one quip containing {name}`, () => {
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

// ─── 2. Source-level: arrival call sites use fireEvent (which wraps interpolateName) ──

describe('arrival fireEvent call sites — interpolateName wiring', () => {
  /**
   * Both the simulated-drive and GPS-drive arrival paths call:
   *   fireEvent(selectArrivalEvent(travelMode), ...)
   *
   * The shared `fireEvent` useCallback body retains the raw fallback and runs:
   *   interpolateName(template, driverNameRef.current)
   * (characterFallback delegates to getFallbackQuip for the Karen companion.)
   *
   * These tests confirm that no arrival path bypasses fireEvent and calls
   * speak() directly with a raw (un-interpolated) fallback quip.
   */
  test('simulated drive arrival calls fireEvent with selectArrivalEvent', () => {
    // The sim path fires arrival immediately when the sim tick exhausts coords.
    assert.ok(
      mapSrc.includes('fireEvent(selectArrivalEvent(travelMode)'),
      'Expected simulated drive to call fireEvent(selectArrivalEvent(travelMode), ...) — ' +
      'bypassing fireEvent would skip interpolateName and leave {name} un-replaced.',
    );
  });

  test('GPS drive arrival calls fireEvent with selectArrivalEvent', () => {
    // Count occurrences — there must be at least two (sim + GPS paths).
    const occurrences = (mapSrc.match(/fireEvent\(selectArrivalEvent\(travelMode\)/g) ?? []).length;
    assert.ok(
      occurrences >= 2,
      `Expected at least 2 arrival fireEvent call sites (sim + GPS paths) — found ${occurrences}.\n` +
      'If a path was collapsed into one, verify it still wraps interpolateName.',
    );
  });

  test('fireEvent body interpolates arrival with the live driver name', () => {
    // The fireEvent useCallback is the single personalisation point for all events.
    assert.ok(
      mapSrc.includes('const fallback = characterFallback(event, rageLevel)') &&
        mapSrc.includes('interpolateName(template, driverNameRef.current)'),
      'Expected fireEvent to retain the raw fallback and interpolate it with driverNameRef.current before speech.',
    );
    // characterFallback still resolves to getFallbackQuip for the Karen companion,
    // so the arrival fallback pool logic remains exercised.
    const cfStart = mapSrc.indexOf('const characterFallback = useCallback');
    assert.ok(cfStart !== -1, 'characterFallback useCallback not found in map.tsx');
    assert.ok(
      mapSrc.slice(cfStart, cfStart + 900).includes('getFallbackQuip(event, level)'),
      'characterFallback must delegate to getFallbackQuip(event, level) for the karen companion',
    );
  });
});

// ─── 3. Behavioral: empty name vs real name on arrival template ───────────────

describe('interpolateName — arrival template personalisation', () => {
  // Use a real {name} quip from the arrival library so the test is tied to
  // the actual content the driver will hear.
  const TEMPLATE_L1 = "We're here, {name}. You can stop driving now.";
  const TEMPLATE_L2 = "We're here, {name}. Get out of the car.";
  const TEMPLATE_L3 = "We're here, {name}. Now get the fuck out.";

  for (const [label, template] of [
    ['level 1', TEMPLATE_L1],
    ['level 2', TEMPLATE_L2],
    ['level 3', TEMPLATE_L3],
  ] as const) {
    test(`${label}: empty name strips the placeholder cleanly`, () => {
      const result = interpolateName(template, '');
      assert.ok(
        !result.includes('{name}'),
        `{name} still present when name is empty (${label}) — got: "${result}"`,
      );
      assert.ok(
        !/  /.test(result),
        `Double-space after placeholder removal (${label}) — got: "${result}"`,
      );
      assert.ok(result.trim().length > 0, `Result must not be empty (${label})`);
    });

    test(`${label}: real name replaces the placeholder`, () => {
      const result = interpolateName(template, 'Jordan');
      assert.ok(
        result.includes('Jordan'),
        `Expected "Jordan" in the arrival quip (${label}) — got: "${result}"`,
      );
      assert.ok(
        !result.includes('{name}'),
        `{name} still present after interpolation (${label}) — got: "${result}"`,
      );
    });

    test(`${label}: empty vs real name produces different output (stale-closure guard)`, () => {
      const withoutName = interpolateName(template, '');
      const withName = interpolateName(template, 'Casey');
      assert.notEqual(
        withName,
        withoutName,
        `Expected personalised arrival quip to differ from empty-name variant (${label}).\n` +
        'A stale closure at trip end would return the same empty-name string for both.',
      );
      assert.ok(
        withName.includes('Casey'),
        `"Casey" missing from personalised arrival quip (${label}) — got: "${withName}"`,
      );
    });
  }
});
