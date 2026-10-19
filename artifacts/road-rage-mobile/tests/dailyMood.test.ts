import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { getMoodOfDay, MOODS } from '../lib/dailyMood.js';

describe('MOODS array integrity', () => {
  it('every mood entry has a non-empty label, tone, and emoji', () => {
    MOODS.forEach((mood, idx) => {
      assert.ok(
        typeof mood.label === 'string' && mood.label.trim().length > 0,
        `MOODS[${idx}] has a missing or empty label`,
      );
      assert.ok(
        typeof mood.tone === 'string' && mood.tone.trim().length > 0,
        `MOODS[${idx}] (label: "${mood.label}") has a missing or empty tone`,
      );
      assert.ok(
        typeof mood.emoji === 'string' && mood.emoji.trim().length > 0,
        `MOODS[${idx}] (label: "${mood.label}") has a missing or empty emoji`,
      );
    });
  });
});

describe('getMoodOfDay', () => {
  it('always returns a valid DailyMood with label, tone, and emoji', () => {
    const mood = getMoodOfDay('2026-08-05');
    assert.ok(mood, 'should return a mood object');
    assert.ok(typeof mood.label === 'string' && mood.label.length > 0, 'label should be a non-empty string');
    assert.ok(typeof mood.tone === 'string' && mood.tone.length > 0, 'tone should be a non-empty string');
    assert.ok(typeof mood.emoji === 'string' && mood.emoji.length > 0, 'emoji should be a non-empty string');
  });

  it('is deterministic — same date always returns the same mood', () => {
    const date = '2026-08-05';
    const first = getMoodOfDay(date);
    const second = getMoodOfDay(date);
    assert.deepEqual(first, second, 'repeated calls on the same date must return identical moods');
  });

  it('uses today\'s date when no argument is supplied', () => {
    const today = new Date().toISOString().slice(0, 10);
    const moodNoArg = getMoodOfDay();
    const moodWithDate = getMoodOfDay(today);
    assert.deepEqual(moodNoArg, moodWithDate, 'no-arg call should match explicit today call');
  });

  it('no two consecutive days share the same mood across a 30-day window', () => {
    const start = new Date('2026-08-01');
    let prevMood = getMoodOfDay(start.toISOString().slice(0, 10));

    for (let d = 1; d < 30; d++) {
      const date = new Date(start);
      date.setUTCDate(start.getUTCDate() + d);
      const dateStr = date.toISOString().slice(0, 10);
      const mood = getMoodOfDay(dateStr);

      assert.notEqual(
        mood.label,
        prevMood.label,
        `day ${d} (${dateStr}) shares the same mood label "${mood.label}" as the previous day`,
      );

      prevMood = mood;
    }
  });

  it('all 30 mood labels in a window are unique — no repeats', () => {
    const start = new Date('2026-08-01');
    const labels: string[] = [];

    for (let d = 0; d < 30; d++) {
      const date = new Date(start);
      date.setUTCDate(start.getUTCDate() + d);
      const dateStr = date.toISOString().slice(0, 10);
      labels.push(getMoodOfDay(dateStr).label);
    }

    const unique = new Set(labels);
    assert.equal(
      unique.size,
      30,
      `Expected 30 unique mood labels in a 30-day window, got ${unique.size}. Duplicates: ${
        labels.filter((l, i) => labels.indexOf(l) !== i).join(', ')
      }`,
    );
  });

  it('all 30 moods are unique in any rolling 30-day window — varied start dates', () => {
    // Windows chosen to cover mid-year, cross-year, epoch-boundary-crossing,
    // pre-epoch (negative dayIndex), and leap-day-spanning cases.
    const startDates = [
      '2026-06-15', // mid-year
      '2026-12-20', // crosses into 2027
      '2019-12-15', // starts before the 2020-01-01 base epoch, crosses it
      '2020-01-01', // exactly at the base epoch
      '2019-11-01', // fully before the epoch (negative day indices)
      '2024-02-15', // spans leap day 2024-02-29
      '2031-08-09', // far future, arbitrary
    ];

    for (const startStr of startDates) {
      const startMs = new Date(startStr + 'T12:00:00Z').getTime();
      const labels: string[] = [];

      for (let d = 0; d < 30; d++) {
        const dateStr = new Date(startMs + d * 86_400_000).toISOString().slice(0, 10);
        labels.push(getMoodOfDay(dateStr).label);
      }

      const seen = new Set<string>();
      for (const label of labels) {
        assert.ok(
          !seen.has(label),
          `Window starting ${startStr}: duplicate mood label "${label}" within 30 days`,
        );
        seen.add(label);
      }
      assert.equal(
        seen.size,
        30,
        `Window starting ${startStr}: expected 30 unique moods, got ${seen.size}`,
      );
    }
  });

  it('every rolling 30-day window across a continuous 120-day span is duplicate-free', () => {
    // Sliding-window sweep starting before the epoch and crossing it,
    // so every window offset relative to the mod-30 cycle is exercised.
    const startMs = new Date('2019-12-01T12:00:00Z').getTime();
    const labels: string[] = [];
    const dates: string[] = [];

    for (let d = 0; d < 120; d++) {
      const dateStr = new Date(startMs + d * 86_400_000).toISOString().slice(0, 10);
      dates.push(dateStr);
      labels.push(getMoodOfDay(dateStr).label);
    }

    for (let w = 0; w + 30 <= labels.length; w++) {
      const window = labels.slice(w, w + 30);
      const dup = window.find((l, i) => window.indexOf(l) !== i);
      assert.equal(
        dup,
        undefined,
        `Window starting ${dates[w]}: mood label "${dup}" repeats within the 30-day window`,
      );
    }
  });

  it('uniqueness holds across epoch boundaries (days 25-34)', () => {
    // Epoch 0 ends on day 29, epoch 1 starts on day 30.
    // Spanning the boundary should still produce no consecutive duplicates.
    const base = new Date('2020-01-01T12:00:00Z'); // same base as the implementation
    const labels: string[] = [];

    for (let d = 25; d <= 34; d++) {
      const date = new Date(base.getTime() + d * 86_400_000);
      labels.push(getMoodOfDay(date.toISOString().slice(0, 10)).label);
    }

    for (let i = 1; i < labels.length; i++) {
      assert.notEqual(
        labels[i],
        labels[i - 1],
        `Consecutive duplicate "${labels[i]}" at cross-epoch position ${i}`,
      );
    }
  });

  it('no two consecutive days share the same mood across a full year (365 days)', () => {
    const start = new Date('2026-01-01T12:00:00Z');
    const dates: string[] = [];

    for (let d = 0; d < 365; d++) {
      const date = new Date(start.getTime() + d * 86_400_000);
      dates.push(date.toISOString().slice(0, 10));
    }

    for (let i = 1; i < dates.length; i++) {
      const prevDate = dates[i - 1]!;
      const currDate = dates[i]!;
      const prevMood = getMoodOfDay(prevDate);
      const currMood = getMoodOfDay(currDate);

      assert.notEqual(
        currMood.label,
        prevMood.label,
        `Consecutive collision: "${currMood.label}" on both ${prevDate} and ${currDate}`,
      );
    }
  });
});
