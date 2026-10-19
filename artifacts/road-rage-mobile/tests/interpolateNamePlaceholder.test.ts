/**
 * Tests confirming interpolateName(quip, '') never leaves a raw '{name}'
 * substring in spoken output.
 *
 * Covers:
 *   1. Every INSULT_LIBRARY event that currently contains a {name} quip
 *   2. Both map.tsx speech gateways used by those events
 *   3. Edge cases:
 *      - {name} at the start of a string          e.g. '{name}, that was NOT the turn.'
 *      - {name} with exclamation, no comma        e.g. '{name}! THAT WAS THE TURN!'
 *      - {name}, with comma+space                 e.g. 'Rerouting, {name}. Again.'
 *      - {name} mid-sentence (generic)
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { interpolateName, INSULT_LIBRARY } from '../lib/insults';

const RAGE_LEVELS = [1, 2, 3] as const;
const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const namedEvents = (Object.entries(INSULT_LIBRARY) as [
  keyof typeof INSULT_LIBRARY,
  Record<(typeof RAGE_LEVELS)[number], string[]>,
][])
  .filter(([, pools]) =>
    RAGE_LEVELS.some((level) => pools[level].some((quip) => quip.includes('{name}'))),
  )
  .map(([event]) => event);

// ─── helper ──────────────────────────────────────────────────────────────────

function assertNoRawPlaceholder(quip: string, context: string): void {
  const result = interpolateName(quip, '');
  assert.ok(
    !result.includes('{name}'),
    `${context}\n  input:  "${quip}"\n  output: "${result}"\n  Expected no '{name}' in output.`,
  );
}

// ─── all name-bearing library events ──────────────────────────────────────────

describe('interpolateName — every name-bearing library event', () => {
  test('the library has name-bearing events to protect', () => {
    assert.ok(namedEvents.length > 0, 'Expected at least one {name}-bearing INSULT_LIBRARY event');
  });

  for (const event of namedEvents) {
    for (const level of RAGE_LEVELS) {
      const pool = INSULT_LIBRARY[event][level];

      for (let i = 0; i < pool.length; i++) {
        const quip = pool[i];
        if (!quip.includes('{name}')) continue;

        test(`${event}[${level}][${i}] strips {name} when the driver has no name`, () => {
          assertNoRawPlaceholder(quip, `${event}[${level}][${i}]`);
        });

        test(`${event}[${level}][${i}] inserts the driver's name`, () => {
          const result = interpolateName(quip, 'Jordan');
          assert.ok(result.includes('Jordan'), `${event}[${level}][${i}] did not include Jordan: "${result}"`);
          assert.ok(!result.includes('{name}'), `${event}[${level}][${i}] leaked a raw placeholder: "${result}"`);
        });
      }
    }
  }
});

// ─── map speech-path wiring ───────────────────────────────────────────────────

describe('map speech paths — name interpolation wiring', () => {
  const fireEventStart = mapSrc.indexOf('const fireEvent = useCallback');
  const fireEventEnd = mapSrc.indexOf('const fireEventRef = useRef(fireEvent)', fireEventStart);
  const fireEventBlock = mapSrc.slice(fireEventStart, fireEventEnd);
  const speakAiLineStart = mapSrc.indexOf('const speakAiLine = useCallback');
  const speakAiLineEnd = mapSrc.indexOf('// ── ETA share', speakAiLineStart);
  const speakAiLineBlock = mapSrc.slice(speakAiLineStart, speakAiLineEnd);

  for (const event of namedEvents) {
    test(`${event} reaches an interpolating map speech gateway`, () => {
      assert.ok(
        fireEventBlock.includes(
          'const fallback = characterFallback(event, rageLevel)',
        ),
        `${event} can use fireEvent, but fireEvent no longer retains its raw fallback template`,
      );
      assert.ok(
        fireEventBlock.includes('const text = interpolateName(template, driverNameRef.current)'),
        `${event} can use fireEvent, but its selected template is no longer interpolated with the live name before speakGuarded`,
      );
      assert.ok(
        speakAiLineBlock.includes('const fallback = interpolateName(fallbackText, driverNameRef.current)'),
        `${event} can use speakAiLine, but its failure fallback is no longer interpolated with the live name`,
      );
      assert.ok(
        speakAiLineBlock.includes('const text = interpolateName(template, driverNameRef.current)'),
        `${event} can use speakAiLine, but its selected template is no longer interpolated with the live name`,
      );
    });
  }
});

// ─── edge-case patterns ───────────────────────────────────────────────────────

describe('interpolateName edge cases — empty name', () => {
  test('{name} at start of string with comma: "{name}, that was NOT the turn."', () => {
    const quip = '{name}, that was NOT the turn. Unbelievable.';
    const result = interpolateName(quip, '');
    assert.ok(!result.includes('{name}'), `{name} not removed: "${result}"`);
    assert.ok(result.trim().length > 0, 'Result must retain sentence content');
    assert.ok(!/  /.test(result), `Double-space found: "${result}"`);
  });

  test('{name} at start of string with exclamation, no comma: "{name}! THAT WAS THE TURN!"', () => {
    const quip = '{name}! THAT WAS THE TURN! What is WRONG WITH YOU?!';
    const result = interpolateName(quip, '');
    assert.ok(!result.includes('{name}'), `{name} not removed: "${result}"`);
    assert.ok(result.trim().length > 0, 'Result must retain sentence content');
  });

  test('{name} mid-sentence with surrounding comma+space: "Rerouting, {name}. Again."', () => {
    const quip = 'Rerouting, {name}. Again.';
    const result = interpolateName(quip, '');
    assert.ok(!result.includes('{name}'), `{name} not removed: "${result}"`);
    assert.ok(result.trim().length > 0, 'Result must retain sentence content');
  });

  test('{name} with exclamation mid-sentence: "{name}! SLOW THE FUCK DOWN"', () => {
    const quip = '{name}! SLOW THE FUCK DOWN before you kill us both!';
    const result = interpolateName(quip, '');
    assert.ok(!result.includes('{name}'), `{name} not removed: "${result}"`);
    assert.ok(result.trim().length > 0, 'Result must retain sentence content');
  });

  test('{name} at start with trailing comma+space: "{name}, ease off the gas."', () => {
    const quip = '{name}, ease off the gas. This is not a race.';
    const result = interpolateName(quip, '');
    assert.ok(!result.includes('{name}'), `{name} not removed: "${result}"`);
    assert.ok(result.trim().length > 0, 'Result must retain sentence content');
    assert.ok(!/  /.test(result), `Double-space found: "${result}"`);
  });

  test('{name} as the only content returns empty or whitespace-only string', () => {
    const quip = '{name}';
    const result = interpolateName(quip, '');
    assert.ok(!result.includes('{name}'), `{name} not removed: "${result}"`);
    // Acceptable: empty string or trimmed empty
    assert.strictEqual(result.trim(), '', `Expected empty string, got: "${result}"`);
  });

  test('quip with no {name} is returned unchanged when name is empty', () => {
    const quip = 'You stupid motherfucker, that was the turn!';
    const result = interpolateName(quip, '');
    assert.strictEqual(result, quip, 'Plain quips must not be mutated');
  });

  test('no double-space is introduced in any removal pattern', () => {
    const quips = [
      '{name}, ease off the gas. This is not a race.',
      'Seriously, {name}? A wrong turn already?',
      '{name}, that was NOT the turn. Unbelievable.',
      '{name}, SLOW DOWN. The speed limit is not a suggestion.',
      '{name}, I am rerouting your mess. Pay attention this time.',
    ];
    for (const quip of quips) {
      const result = interpolateName(quip, '');
      assert.ok(
        !/  /.test(result),
        `Double-space after removal in "${quip}" → "${result}"`,
      );
    }
  });

  test('no leading or trailing whitespace in any removal result', () => {
    const quips = [
      '{name}, ease off the gas. This is not a race.',
      '{name}, that was NOT the turn. Unbelievable.',
      '{name}! THAT WAS THE TURN! What is WRONG WITH YOU?!',
      '{name}! SLOW THE FUCK DOWN before you kill us both!',
    ];
    for (const quip of quips) {
      const result = interpolateName(quip, '');
      assert.strictEqual(
        result,
        result.trim(),
        `Leading/trailing whitespace in result for "${quip}" → "${result}"`,
      );
    }
  });
});

// ─── completeness guard — covered events have {name} quips at every level ─────

describe('covered libraries contain {name} quips at every rage level', () => {
  for (const event of ['wrong_turn', 'speeding', 'reroute'] as const) {
    for (const level of RAGE_LEVELS) {
      test(`${event}[${level}] has at least one quip with {name}`, () => {
        const pool = INSULT_LIBRARY[event][level];
        const hasNameQuip = pool.some((q) => q.includes('{name}'));
        assert.ok(
          hasNameQuip,
          `Expected at least one ${event} quip at level ${level} to contain {name}.\nPool: ${JSON.stringify(pool)}`,
        );
      });
    }
  }
});
