/**
 * Back-to-back turn chaining (#city-precision).
 *
 * City grids put maneuvers less than a block apart; the action callout must
 * chain the immediate next turn ("…, then turn left onto Oak Ave") so the
 * driver is never surprised by the second one.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chainedActionInstruction, CHAIN_NEXT_TURN_METERS } from '../lib/cityCallouts';

const step = (instruction: string, distanceMeters: number, maneuverType = 'turn-right') =>
  ({ instruction, distanceMeters, maneuverType });

test('chains when the next turn is under the chain threshold', () => {
  const steps = [step('Turn right onto State St', 90), step('Turn left onto Oak Ave', 400, 'turn-left')];
  assert.equal(
    chainedActionInstruction(steps, 0),
    'Turn right onto State St, then turn left onto oak ave',
  );
});

test('does not chain when the next turn is a full block or more away', () => {
  const steps = [step('Turn right onto State St', CHAIN_NEXT_TURN_METERS), step('Turn left onto Oak Ave', 400, 'turn-left')];
  assert.equal(chainedActionInstruction(steps, 0), 'Turn right onto State St');
});

test('does not chain into an arrive step', () => {
  const steps = [step('Turn right onto State St', 60), step('Arrive at destination', 0, 'arrive')];
  assert.equal(chainedActionInstruction(steps, 0), 'Turn right onto State St');
});

test('does not chain into a depart step', () => {
  const steps = [step('Turn right onto State St', 60), step('Head north', 100, 'depart')];
  assert.equal(chainedActionInstruction(steps, 0), 'Turn right onto State St');
});

test('last step never chains', () => {
  const steps = [step('Turn right onto State St', 60)];
  assert.equal(chainedActionInstruction(steps, 0), 'Turn right onto State St');
});

test('zero/invalid step distance never chains (defensive)', () => {
  assert.equal(
    chainedActionInstruction([step('Turn right', 0), step('Turn left', 50, 'turn-left')], 0),
    'Turn right',
  );
  assert.equal(
    chainedActionInstruction([step('Turn right', NaN), step('Turn left', 50, 'turn-left')], 0),
    'Turn right',
  );
});

test('missing index returns empty string', () => {
  assert.equal(chainedActionInstruction([], 0), '');
});
