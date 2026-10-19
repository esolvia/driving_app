import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createWakeWarningToastController, type WakeWarningKind } from '../lib/wakeWarningToast';

test('a successful transcription prevents an older permission check from re-showing the warning', () => {
  let visible: WakeWarningKind | null = null;
  const timers: Array<() => void> = [];
  const controller = createWakeWarningToastController({
    setWarning: (warning) => { visible = warning; },
    setTimer: (callback) => {
      timers.push(callback);
      return callback as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimer: () => {},
  });

  const pendingPermissionWarning = controller.beginAsyncWarning();
  assert.equal(visible, null, 'permission is still being checked, so no toast is visible yet');

  // Karen hears the driver before the prior permission request finishes.
  controller.clear();
  assert.equal(visible, null);
  assert.equal(
    controller.showIfCurrent(pendingPermissionWarning, 'deaf'),
    false,
    'the outdated permission result must not restore the toast',
  );
  assert.equal(visible, null);
  assert.equal(timers.length, 0, 'the stale warning must not schedule an auto-dismiss');
});

test('replacing a warning invalidates its old auto-dismiss timer instead of stacking timers', () => {
  let visible: WakeWarningKind | null = null;
  const timers: Array<() => void> = [];
  const delays: number[] = [];
  const controller = createWakeWarningToastController({
    setWarning: (warning) => { visible = warning; },
    setTimer: (callback, delayMs) => {
      timers.push(callback);
      delays.push(delayMs);
      return callback as unknown as ReturnType<typeof setTimeout>;
    },
    // Deliberately leave the callback runnable to prove the version guard works
    // even if a platform has already queued the cleared timer.
    clearTimer: () => {},
  });

  controller.show('deaf');
  controller.show('silent');
  assert.equal(visible, 'silent');
  assert.equal(timers.length, 2);
  assert.deepEqual(delays, [6000, 6000], 'each current warning auto-dismisses after six seconds');

  timers[0]();
  assert.equal(visible, 'silent', 'the replaced toast timer must not clear the current warning');

  timers[1]();
  assert.equal(visible, null, 'the current warning still auto-dismisses');
});