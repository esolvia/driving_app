/**
 * Regression coverage for the NavigationHUD "then" chip.
 *
 * The mobile test runner intentionally does not mount React Native components,
 * so this verifies the component's render branch directly and exercises the
 * same transit/non-transit display decision with representative RouteSteps.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';

import type { RouteStep } from '../lib/nav';

const hudSrc = readFileSync(resolve(__dirname, '../components/NavigationHUD.tsx'), 'utf8');

type ThenChip =
  | { kind: 'transit'; icon: string; label: string }
  | { kind: 'turn'; maneuver: string; label: string };

/**
 * Mirrors the two visible values selected by NavigationHUD's thenStrip.
 * Its fixtures make the user-facing mixed-route expectations explicit, while
 * the source assertions below ensure the HUD keeps using those expressions.
 */
function thenChip(step: RouteStep): ThenChip {
  if (step.transit) {
    const vehicleType = step.transit.vehicleType.toUpperCase();
    const icon = vehicleType.includes('BUS')
      ? 'bus'
      : vehicleType === 'SUBWAY' || vehicleType === 'METRO_RAIL'
        ? 'subway-variant'
        : vehicleType === 'TRAM' || vehicleType === 'LIGHT_RAIL' || vehicleType === 'CABLE_CAR'
          ? 'tram'
          : vehicleType === 'FERRY'
            ? 'ferry'
            : 'train';
    return {
      kind: 'transit',
      icon,
      label: step.transit.lineShortName ?? step.transit.lineName,
    };
  }

  return {
    kind: 'turn',
    maneuver: step.maneuverType ?? 'straight',
    label: step.instruction,
  };
}

const baseStep = {
  distanceMeters: 120,
  lat: 40.7128,
  lon: -74.006,
};

test('then chip shows a transit icon and short line name for a transit boarding', () => {
  const chip = thenChip({
    ...baseStep,
    instruction: 'Board the M15',
    maneuverType: 'straight',
    transit: {
      vehicleType: 'BUS',
      lineName: 'First/Second Avenues',
      lineShortName: 'M15',
    },
  });

  assert.deepEqual(chip, { kind: 'transit', icon: 'bus', label: 'M15' });
});

test('then chip falls back to the transit line name when short name is absent', () => {
  const chip = thenChip({
    ...baseStep,
    instruction: 'Board the express train',
    maneuverType: 'straight',
    transit: {
      vehicleType: 'SUBWAY',
      lineName: 'A Express',
    },
  });

  assert.deepEqual(chip, { kind: 'transit', icon: 'subway-variant', label: 'A Express' });
});

test('then chip shows the turn arrow and instruction when the following step is not transit', () => {
  const chip = thenChip({
    ...baseStep,
    instruction: 'Turn right onto Broadway',
    maneuverType: 'right',
  });

  assert.deepEqual(chip, {
    kind: 'turn',
    maneuver: 'right',
    label: 'Turn right onto Broadway',
  });
});

test('NavigationHUD renders the checked transit and turn chip branches', () => {
  const thenStripStart = hudSrc.indexOf('testID="then-chip"');
  const thenStripEnd = hudSrc.indexOf('</View>', thenStripStart);
  assert.notEqual(thenStripStart, -1, 'NavigationHUD must render the then chip');
  assert.notEqual(thenStripEnd, -1, 'NavigationHUD then chip must close');

  const thenStrip = hudSrc.slice(thenStripStart, thenStripEnd);
  assert.match(
    thenStrip,
    /thenStep\.transit\s*\?\s*\([\s\S]*testID="then-transit-icon"[\s\S]*name=\{transitIconName\(thenStep\.transit\.vehicleType\)\}[\s\S]*thenStep\.transit\.lineShortName\s*\?\?\s*thenStep\.transit\.lineName/,
    'Transit then steps must show the transit icon and short-name → line-name fallback',
  );
  assert.match(
    thenStrip,
    /:\s*\([\s\S]*<TurnArrow maneuver=\{thenStep\.maneuverType\s*\?\?\s*'straight'\}\s+size=\{20\}\s*\/>[\s\S]*\{thenStep\.instruction\}/,
    'Non-transit then steps must show the turn arrow and instruction',
  );
});