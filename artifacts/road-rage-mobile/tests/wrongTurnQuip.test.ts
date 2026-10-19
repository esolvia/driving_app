/**
 * Regression tests for driver-name interpolation in off-route navigation quips.
 *
 * Both `wrong_turn` and `reroute` have `{name}` templates at every rage level.
 * Those events travel through fireEvent, so a missing interpolation would make
 * the driver hear the raw placeholder at the most frustrating point in a trip.
 */
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { INSULT_LIBRARY, interpolateName } from '../lib/insults';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const RAGE_LEVELS = [1, 2, 3] as const;
const DRIVER_NAME = 'Jordan';

describe('wrong-turn and reroute quips — driver-name interpolation', () => {
  for (const event of ['wrong_turn', 'reroute'] as const) {
    for (const level of RAGE_LEVELS) {
      test(`${event} level ${level} replaces {name} in every named quip`, () => {
        const namedQuips = INSULT_LIBRARY[event][level].filter((quip) =>
          quip.includes('{name}'),
        );

        assert.ok(
          namedQuips.length > 0,
          `Expected ${event} level ${level} to retain a {name} quip.`,
        );

        for (const quip of namedQuips) {
          const result = interpolateName(quip, DRIVER_NAME);
          assert.ok(
            result.includes(DRIVER_NAME),
            `Expected "${DRIVER_NAME}" in ${event} level ${level}: "${result}"`,
          );
          assert.ok(
            !result.includes('{name}'),
            `Raw {name} leaked from ${event} level ${level}: "${result}"`,
          );
        }
      });
    }
  }
});

describe('fireEvent — off-route fallback speech wiring', () => {
  test('interpolates the raw fallback with the live name before speak()', () => {
    const fireEventStart = mapSrc.indexOf('const fireEvent = useCallback(');
    assert.ok(fireEventStart >= 0, 'Expected fireEvent useCallback in map.tsx');

    const fireEventEnd = mapSrc.indexOf('\n  );', fireEventStart);
    assert.ok(fireEventEnd > fireEventStart, 'Expected fireEvent useCallback to close');

    const fireEventBody = mapSrc.slice(fireEventStart, fireEventEnd);
    assert.ok(
      fireEventBody.includes(
        'const fallback = characterFallback(event, rageLevel);',
      ),
      'fireEvent must retain the raw fallback template until speech.',
    );
    assert.ok(
      fireEventBody.includes('const speakFallback = () => speakGuarded(interpolateName(fallback, driverNameRef.current));') &&
        fireEventBody.includes('onError: speakFallback'),
      'fireEvent must interpolate the fallback with the live name in its guarded error path.',
    );
  });
});