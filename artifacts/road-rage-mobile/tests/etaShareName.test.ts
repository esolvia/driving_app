/**
 * Tests for name interpolation in the ETA-share quip path.
 *
 * Covers:
 *   1. interpolateName — name set, name empty, multiple {name} occurrences
 *   2. eta_share library — at least one quip per rage level contains {name}
 *   3. handleShareETA source — speaks interpolateName(rawQuip, driverName),
 *      not the raw template string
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

// ─── interpolateName: name set ────────────────────────────────────────────────

describe('interpolateName — name is set', () => {
  test('substitutes {name} with the driver name', () => {
    assert.strictEqual(
      interpolateName('Hello, {name}!', 'Karen'),
      'Hello, Karen!',
    );
  });

  test('substitutes every occurrence when there are multiple {name} placeholders', () => {
    assert.strictEqual(
      interpolateName('{name}, you did it again, {name}.', 'Dave'),
      'Dave, you did it again, Dave.',
    );
  });

  test('leaves quips without {name} untouched when name is set', () => {
    const plain = 'You are a disaster.';
    assert.strictEqual(interpolateName(plain, 'Alex'), plain);
  });

  test('uses the exact name provided — no trimming or mutation', () => {
    assert.strictEqual(
      interpolateName('Move it, {name}!', 'Jo'),
      'Move it, Jo!',
    );
  });
});

// ─── interpolateName: name is empty ──────────────────────────────────────────

describe('interpolateName — name is empty string', () => {
  test('removes {name} and leaves no double-space', () => {
    const result = interpolateName('Hello, {name}!', '');
    assert.ok(
      !result.includes('{name}'),
      `Expected {name} to be removed — got: "${result}"`,
    );
    assert.ok(
      !/  /.test(result),
      `Expected no double-space after removal — got: "${result}"`,
    );
  });

  test('removes leading "{name}, " gracefully', () => {
    const result = interpolateName('{name}, that was NOT the turn.', '');
    assert.ok(!result.includes('{name}'), `{name} still present: "${result}"`);
    assert.ok(result.trim().length > 0, 'Result must not be empty');
  });

  test('removes trailing ", {name}" gracefully', () => {
    const result = interpolateName('Now everyone knows a menace is inbound, {name}.', '');
    assert.ok(!result.includes('{name}'), `{name} still present: "${result}"`);
    assert.ok(result.trim().length > 0, 'Result must not be empty');
  });

  test('removes standalone {name} without leaving leading/trailing whitespace', () => {
    const result = interpolateName('{name}', '');
    assert.strictEqual(result.trim(), '', `Expected empty string, got: "${result}"`);
  });

  test('multiple {name} occurrences all removed when name is empty', () => {
    const result = interpolateName('{name}, you did it again, {name}.', '');
    assert.ok(!result.includes('{name}'), `{name} still present: "${result}"`);
    assert.ok(!/  /.test(result), `Double-space found: "${result}"`);
  });

  test('plain quip (no {name}) returned unchanged when name is empty', () => {
    const plain = 'You are a walking disaster.';
    assert.strictEqual(interpolateName(plain, ''), plain);
  });
});

// ─── eta_share library: {name} quips must exist ──────────────────────────────

describe('eta_share INSULT_LIBRARY — {name} placeholder guard', () => {
  const RAGE_LEVELS = [1, 2, 3] as const;

  for (const level of RAGE_LEVELS) {
    test(`level ${level} has at least one quip containing {name}`, () => {
      const pool = INSULT_LIBRARY['eta_share'][level];
      const hasNameQuip = pool.some((q) => q.includes('{name}'));
      assert.ok(
        hasNameQuip,
        `Expected at least one eta_share quip at level ${level} to contain {name}.\n` +
        `Pool: ${JSON.stringify(pool)}`,
      );
    });
  }
});

// ─── handleShareETA source: speaks interpolated string ───────────────────────

describe('handleShareETA source-level wiring', () => {
  test('map.tsx imports interpolateName from @/lib/insults', () => {
    assert.ok(
      /import\s*\{[^}]*\binterpolateName\b[^}]*\}\s*from\s*['"]@\/lib\/insults['"]/.test(mapSrc),
      'Expected: interpolateName imported from @/lib/insults in map.tsx',
    );
  });

  // handleShareETA delegates voicing to speakAiLine, which interpolates with
  // driverNameRef.current at playback so an in-flight rename is respected.
  const speakAiLineBlock = mapSrc.slice(
    mapSrc.indexOf('const speakAiLine = useCallback'),
    mapSrc.indexOf('const speakAiLine = useCallback') + 2200,
  );

  test('speakAiLine (used by handleShareETA) applies the live driver name', () => {
    assert.ok(
      speakAiLineBlock.includes('interpolateName(template, driverNameRef.current)'),
      'Expected speakAiLine to interpolate with driverNameRef.current so the latest name reaches speech',
    );
  });

  test('speakAiLine passes the interpolated result directly to speak()', () => {
    // The resolved text (interpolated when present, else the fallback) goes to speak().
    assert.ok(
      speakAiLineBlock.includes('speak(text)'),
      'Expected: speak(text) in speakAiLine — the resolved/interpolated line must be spoken',
    );
  });

  test('handleShareETA supplies characterFallback(\'eta_share\', rageLevel) as the fallback', () => {
    assert.ok(
      mapSrc.includes("characterFallback('eta_share', rageLevel)"),
      "Expected: characterFallback('eta_share', rageLevel) in handleShareETA",
    );
  });

  test('characterFallback delegates to getFallbackQuip for the karen companion', () => {
    // For Karen the eta_share fallback still comes from getFallbackQuip.
    const cfBlock = mapSrc.slice(
      mapSrc.indexOf('const characterFallback = useCallback'),
      mapSrc.indexOf('const characterFallback = useCallback') + 900,
    );
    assert.ok(
      cfBlock.includes("companionCharacterRef.current === 'karen'") &&
        cfBlock.includes('getFallbackQuip(event, level)'),
      'Expected: characterFallback returns getFallbackQuip(event, level) for the karen companion',
    );
  });

  test('handleShareETA references driverName-bearing speakAiLine so the name value flows in', () => {
    // handleShareETA delegates to speakAiLine (which closes over driverName), so
    // the closure still sees the current name via speakAiLine.
    const handleShareBlock = mapSrc.slice(
      mapSrc.indexOf('handleShareETA = useCallback'),
      mapSrc.indexOf('}, [speakAiLine, characterFallback, rageLevel]') + 46,
    );
    assert.ok(
      handleShareBlock.includes('speakAiLine('),
      'Expected: handleShareETA delegates to speakAiLine, which carries the driverName interpolation',
    );
  });

  test('handleShareETA dependency array includes speakAiLine — stale closure guard', () => {
    // driverName is no longer a direct dep because speakAiLine owns the
    // interpolation; the dep array tracks speakAiLine/characterFallback/rageLevel instead.
    assert.ok(
      mapSrc.includes('[speakAiLine, characterFallback, rageLevel]'),
      'Expected: [speakAiLine, characterFallback, rageLevel] as the useCallback dep array for handleShareETA',
    );
  });
});
