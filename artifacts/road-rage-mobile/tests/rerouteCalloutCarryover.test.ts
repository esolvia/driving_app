/**
 * carryFiredKeysAcrossReroute (#silent-after-reroute)
 *
 * After a reroute, step indices change — per-index fired keys from the old
 * route must be translated to the new route's indices by maneuver location,
 * NOT blanket-cleared (re-announces heard turns) or kept as-is (silences the
 * new route's first callouts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carryFiredKeysAcrossReroute } from '../lib/offRoute';

const A = { lat: 40.7128, lon: -74.006 };
const B = { lat: 40.72, lon: -74.01 };
const C = { lat: 40.73, lon: -74.02 };

test('same physical maneuver keeps its fired tiers at the new index', () => {
  const oldSteps = [A, B, C];
  const fired = new Set(['1:far', '1:near', '2:far']);
  // Reroute drops step A; B is now index 0, C index 1.
  const carried = carryFiredKeysAcrossReroute(oldSteps, [B, C], fired);
  assert.deepEqual([...carried].sort(), ['0:far', '0:near', '1:far']);
});

test('a brand-new maneuver on the rerouted road starts unfired', () => {
  const carried = carryFiredKeysAcrossReroute([A], [B, C], new Set(['0:far', '0:action']));
  assert.equal(carried.size, 0, 'no shared intersections — everything must be speakable');
});

test('coordinate jitter under ~11 m still matches the same intersection', () => {
  const jittered = { lat: A.lat + 0.00003, lon: A.lon - 0.00003 };
  const carried = carryFiredKeysAcrossReroute([A], [jittered], new Set(['0:action']));
  assert.deepEqual([...carried], ['0:action']);
});

test('empty fired set carries nothing', () => {
  assert.equal(carryFiredKeysAcrossReroute([A, B], [A, B], new Set()).size, 0);
});

// ── Text-fallback matching (#repeat-callouts) ────────────────────────────────
// A drift-reroute can re-snap the SAME maneuver >11m away; the instruction
// text carries the fired state so "turn onto TN-153" isn't re-announced.

const FAR = { lat: 40.9, lon: -74.5 }; // way beyond the coordinate grid match

test('same unique instruction text carries fired tiers despite moved coordinates', () => {
  const oldSteps = [{ ...A, instruction: 'Turn right onto TN-153 N' }];
  const newSteps = [{ ...FAR, instruction: 'Turn right onto TN-153 N' }];
  const carried = carryFiredKeysAcrossReroute(oldSteps, newSteps, new Set(['0:far', '0:action']));
  assert.deepEqual([...carried].sort(), ['0:action', '0:far']);
});

test('ambiguous (duplicated) instruction text never carries — a later real turn must speak', () => {
  const oldSteps = [
    { ...A, instruction: 'Turn left onto Main St' },
    { ...B, instruction: 'Turn left onto Main St' },
  ];
  const newSteps = [
    { ...FAR, instruction: 'Turn left onto Main St' },
    { lat: 41.0, lon: -74.6, instruction: 'Turn left onto Main St' },
  ];
  const carried = carryFiredKeysAcrossReroute(oldSteps, newSteps, new Set(['0:action']));
  assert.equal(carried.size, 0, 'duplicate texts are not identifying');
});

test('short/empty instruction text is not identifying', () => {
  const carried = carryFiredKeysAcrossReroute(
    [{ ...A, instruction: 'Merge' }],
    [{ ...FAR, instruction: 'Merge' }],
    new Set(['0:action']),
  );
  assert.equal(carried.size, 0);
});

test('coordinate match still wins when text is missing', () => {
  const carried = carryFiredKeysAcrossReroute([A], [{ ...A }], new Set(['0:near']));
  assert.deepEqual([...carried], ['0:near']);
});
