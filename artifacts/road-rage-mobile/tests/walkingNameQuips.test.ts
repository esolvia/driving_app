/**
 * Regression guards for named walking quips.
 *
 * Walking starts and arrivals are dispatched through map.tsx's shared
 * fireEvent helper. That helper is the single speech boundary that replaces
 * `{name}` in both server replies and canned fallbacks. A direct speech path
 * must not be introduced here, or drivers can hear the placeholder literally.
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INSULT_LIBRARY,
  interpolateName,
  selectArrivalEvent,
  selectStartEvent,
} from '../lib/insults';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSource = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const RAGE_LEVELS = [1, 2, 3] as const;

describe('walking quips — name interpolation', () => {
  for (const event of ['walking_greeting', 'walking_arrival'] as const) {
    for (const level of RAGE_LEVELS) {
      const namedQuip = INSULT_LIBRARY[event][level].find((quip) =>
        quip.includes('{name}'),
      );

      test(`${event} level ${level} replaces the driver name`, () => {
        assert.ok(namedQuip, `${event} level ${level} needs a {name} quip`);
        const spoken = interpolateName(namedQuip, 'Jordan');
        assert.ok(spoken.includes('Jordan'), `Expected a named ${event} quip: "${spoken}"`);
        assert.ok(!spoken.includes('{name}'), `Raw placeholder reached speech: "${spoken}"`);
      });

      test(`${event} level ${level} strips the placeholder without a name`, () => {
        assert.ok(namedQuip, `${event} level ${level} needs a {name} quip`);
        const spoken = interpolateName(namedQuip, '');
        assert.ok(!spoken.includes('{name}'), `Empty-name ${event} leaked a placeholder: "${spoken}"`);
        assert.ok(spoken.length > 0, `Empty-name ${event} quip must remain speakable`);
      });
    }
  }
});

describe('walking event call sites — shared speech dispatcher', () => {
  test('walking starts and arrivals resolve to their walking-specific events', () => {
    assert.equal(selectStartEvent('walking'), 'walking_greeting');
    assert.equal(selectArrivalEvent('walking'), 'walking_arrival');
  });

  test('the shared fireEvent dispatcher interpolates every AI reply and fallback', () => {
    const fireEventStart = mapSource.indexOf('const fireEvent = useCallback(');
    assert.ok(fireEventStart >= 0, 'Expected shared fireEvent dispatcher in map.tsx');
    const fireEventBody = mapSource.slice(fireEventStart, fireEventStart + 5_000);

    assert.match(
      fireEventBody,
      /const fallback = characterFallback\(event, rageLevel\)/,
      'Walking fallback quips must remain raw until speech.',
    );
    assert.match(
      fireEventBody,
      /interpolateName\(template, driverNameRef\.current\)/,
      'Walking AI and fallback quips must use the live name before speech.',
    );
  });

  test('every walking start/arrival call site uses the shared dispatcher', () => {
    assert.match(
      mapSource,
      /fireEvent\(\s*'walking_greeting'/,
      'Walk-back greeting must be fired through fireEvent.',
    );

    const starts = mapSource.match(/fireEvent\(\s*selectStartEvent\(travelMode\)/g) ?? [];
    assert.ok(starts.length >= 2, 'Both simulated and GPS trip starts must use fireEvent(selectStartEvent(...)).');

    const arrivals = mapSource.match(
      /fireEvent(?:Ref\.current)?\(\s*selectArrivalEvent\(travelMode\)/g,
    ) ?? [];
    assert.ok(
      arrivals.length >= 4,
      'Every simulated, GPS, and background arrival must use the shared fireEvent dispatcher.',
    );
  });
});