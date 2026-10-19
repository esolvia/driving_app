/**
 * A reroute can fail while audio is muted. The spoken failure line is then
 * deliberately gated, so the driver needs a short visible warning instead.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const src = fs.readFileSync(path.join(__dirname, '..', 'app', 'map.tsx'), 'utf8');

test('muted reroute failure displays a visible warning for four seconds', () => {
  const helperStart = src.indexOf('const showMutedRerouteFailure = useCallback');
  assert.ok(helperStart !== -1, 'a shared muted reroute-failure toast helper must exist');
  const helper = src.slice(helperStart, helperStart + 550);

  assert.ok(helper.includes('setRerouteFailureToast(true)'), 'helper must show the warning');
  assert.ok(
    helper.includes('setTimeout') &&
      helper.includes('setRerouteFailureToast(false)') &&
      helper.includes('4000'),
    'warning must auto-dismiss after roughly four seconds',
  );
});

test('reroute catch only shows the warning while voice is muted', () => {
  const rerouteStart = src.indexOf("fireEvent(\n              'reroute_failed'");
  assert.ok(rerouteStart !== -1, 'reroute failure event must be present');
  const failurePath = src.slice(rerouteStart, rerouteStart + 700);

  assert.ok(
    failurePath.includes('if (!voiceOnRef.current) showMutedRerouteFailure()'),
    'reroute failure must show the visible warning only when voice is muted',
  );
});

test('reroute failure warning is rendered with clear driver-facing copy', () => {
  assert.ok(src.includes('testID="reroute-failure-toast"'), 'warning toast must be rendered');
  assert.ok(
    src.includes('Reroute failed — following old route'),
    'warning must explain that navigation continues on the old route',
  );
});