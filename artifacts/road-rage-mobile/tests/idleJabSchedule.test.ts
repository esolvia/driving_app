import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getIdleJabDelayMs } from '../lib/idleJabSchedule';

const minute = 60_000;

test('Quiet mode returns no delay, so scheduleIdleJab does not create a timer', () => {
  assert.equal(getIdleJabDelayMs(0, false), null);
  assert.equal(getIdleJabDelayMs(0, true), null, 'Quiet also suppresses the fast first slot');
});

test('each frequency band schedules within its configured idle gap range', () => {
  const bands = [
    { frequency: 0, range: null },
    { frequency: 25, range: [5, 9] },
    { frequency: 50, range: [2.5, 5] },
    { frequency: 75, range: [1.5, 3] },
    { frequency: 100, range: [1, 2] },
  ] as const;

  for (const { frequency, range } of bands) {
    for (const random of [0, 0.999_999]) {
      const delay = getIdleJabDelayMs(frequency, false, () => random);
      if (range === null) {
        assert.equal(delay, null, 'Quiet must not schedule a timer');
      } else {
        assert.ok(delay !== null);
        assert.ok(delay >= range[0] * minute, `${frequency} must not fire before ${range[0]} minutes`);
        assert.ok(delay < range[1] * minute, `${frequency} must fire before ${range[1]} minutes`);
      }
    }
  }
});

test('the first idle slot stays in the fast 1–2 minute range for every non-Quiet band', () => {
  for (const frequency of [25, 50, 75, 100]) {
    const earliest = getIdleJabDelayMs(frequency, true, () => 0);
    const latest = getIdleJabDelayMs(frequency, true, () => 0.999_999);

    assert.equal(earliest, minute, `${frequency} first slot must start at one minute`);
    assert.ok(latest !== null && latest < 2 * minute, `${frequency} first slot must fire before two minutes`);
  }
});

test('the next scheduling call reads the updated mid-drive Quiet value', () => {
  const companionFreqRef = { current: 50 };
  const scheduleIdleJab = () => getIdleJabDelayMs(companionFreqRef.current, false, () => 0.5);

  assert.equal(scheduleIdleJab(), 3.75 * minute, 'Medium schedules before the setting changes');
  companionFreqRef.current = 0;
  assert.equal(scheduleIdleJab(), null, 'the next call must honor Quiet instead of a stale drive-start value');
});