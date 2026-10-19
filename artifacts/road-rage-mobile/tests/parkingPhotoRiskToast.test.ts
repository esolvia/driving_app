/**
 * Parking-photo durability warning regression coverage.
 *
 * The warning must disappear after its six-second lifetime and move below the
 * wake-permission warning instead of rendering on the same top coordinate.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const mapSrc = readFileSync(join(__dirname, '..', 'app', 'map.tsx'), 'utf8');

test('at-risk parking photo warning clears its active timer and hides after six seconds', () => {
  const triggerIdx = mapSrc.indexOf('if (durablePhotoUri && !isDurableParkingPhotoUri(durablePhotoUri))');
  assert.notEqual(triggerIdx, -1, 'the at-risk photo warning trigger must exist');
  const trigger = mapSrc.slice(triggerIdx, triggerIdx + 900);

  assert.match(trigger, /clearTimeout\(parkingPhotoAtRiskTimerRef\.current\)/);
  assert.match(trigger, /const timer = setTimeout\(\(\) => \{/);
  assert.match(trigger, /parkingPhotoAtRiskTimerRef\.current = null/);
  assert.match(trigger, /setParkingPhotoAtRisk\(false\)/);
  assert.match(trigger, /\}, 6000\)/);
  assert.match(trigger, /parkingPhotoAtRiskTimerRef\.current = timer/);
});

test('at-risk parking photo warning moves below other visible top notices', () => {
  const toastIdx = mapSrc.indexOf('testID="parking-photo-risk-toast"');
  assert.notEqual(toastIdx, -1, 'the at-risk photo warning toast must exist');
  const toast = mapSrc.slice(toastIdx, toastIdx + 900);

  assert.match(toast, /wakeWarning\s*\?/);
  assert.match(toast, /isRecalculating \|\| routeFoundFlash \? 200 : 150/);
  assert.match(toast, /isRecalculating \|\| routeFoundFlash \|\| rerouteFailureToast \? 150 : 80/);
  assert.match(toast, /: 80/);
  assert.match(
    toast,
    /top: insets\.top \+ webTop \+ \(\s*wakeWarning\s*\?/,
    'the offset must be calculated from wake-warning visibility, not fixed at its position',
  );
});