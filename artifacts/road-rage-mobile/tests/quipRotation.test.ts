/**
 * Tests deterministic quip rotation for navigation events.
 *
 * Each rage-level pool must expose every entry through getFallbackQuip so
 * drivers do not hear the same line repeatedly.
 */
import { test, describe, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { getFallbackQuip, INSULT_LIBRARY } from '../lib/insults';
import type { RageLevel } from '../contexts/RageContext';

let originalRandom: () => number;

beforeEach(() => {
  originalRandom = Math.random;
});

afterEach(() => {
  Math.random = originalRandom;
});

function mockRandomForIndex(targetIndex: number, poolSize: number): void {
  Math.random = () => (targetIndex + 0.5) / poolSize;
}

type RotatingEvent = 'wrong_turn' | 'reroute' | 'speeding';

function registerRotationTests(event: RotatingEvent): void {
  describe(`${event} quip rotation — every index is reachable`, () => {
    const RAGE_LEVELS: RageLevel[] = [1, 2, 3];

    for (const level of RAGE_LEVELS) {
      const pool = INSULT_LIBRARY[event][level];
      const poolSize = pool.length;

      describe(`rage level ${level} (${poolSize} quips)`, () => {
        for (let i = 0; i < poolSize; i++) {
          const expectedQuip = pool[i];
          test(`index ${i} selects its exact library entry`, () => {
            mockRandomForIndex(i, poolSize);
            assert.equal(
              getFallbackQuip(event, level),
              expectedQuip,
              `Expected ${event} quip index ${i} at rage level ${level}`,
            );
          });
        }

        test(`all ${poolSize} quips are distinct`, () => {
          assert.equal(
            new Set(pool).size,
            poolSize,
            `${event} rage ${level} has duplicate quips — check INSULT_LIBRARY`,
          );
        });
      });
    }
  });

  describe(`${event} quip rotation — pool health`, () => {
    const RAGE_LEVELS: RageLevel[] = [1, 2, 3];

    for (const level of RAGE_LEVELS) {
      test(`rage level ${level} has at least two quips`, () => {
        const pool = INSULT_LIBRARY[event][level];
        assert.ok(
          Array.isArray(pool) && pool.length >= 2,
          `${event} rage ${level} needs at least two quips for rotation`,
        );
      });
    }

    test('different random values select different level-two quips', () => {
      const pool = INSULT_LIBRARY[event][2];
      mockRandomForIndex(0, pool.length);
      const first = getFallbackQuip(event, 2);
      mockRandomForIndex(1, pool.length);
      const second = getFallbackQuip(event, 2);
      assert.notEqual(first, second);
    });
  });
}

registerRotationTests('wrong_turn');
registerRotationTests('reroute');
registerRotationTests('speeding');

function registerLaneGuidanceRotationTests(
  event: 'lane_guidance' | 'lane_guidance_repeat',
  label: string,
): void {
  describe(`${label} quip rotation — every index is reachable`, () => {
    const RAGE_LEVELS: RageLevel[] = [1, 2, 3];

    for (const level of RAGE_LEVELS) {
      const pool = INSULT_LIBRARY[event][level];
      const poolSize = pool.length;

      describe(`rage level ${level} (${poolSize} quips)`, () => {
        for (let i = 0; i < poolSize; i++) {
          const expectedQuip = pool[i];
          test(`index ${i} selects its exact library entry`, () => {
            mockRandomForIndex(i, poolSize);
            assert.equal(
              getFallbackQuip(event, level),
              expectedQuip,
              `Expected ${label} quip index ${i} at rage level ${level}`,
            );
          });
        }

        test(`all ${poolSize} quips are distinct`, () => {
          assert.equal(new Set(pool).size, poolSize);
        });
      });
    }
  });

  describe(`${label} quip rotation — pool health`, () => {
    const RAGE_LEVELS: RageLevel[] = [1, 2, 3];
    for (const level of RAGE_LEVELS) {
      test(`rage level ${level} has at least two quips`, () => {
        assert.ok(INSULT_LIBRARY[event][level].length >= 2);
      });
    }
  });
}

registerLaneGuidanceRotationTests('lane_guidance', 'lane_guidance');
registerLaneGuidanceRotationTests('lane_guidance_repeat', 'lane_guidance_repeat');

describe('wrong_turn and reroute pools are independent', () => {
  test('the same mock value selects each event’s own quip', () => {
    const wrongTurnPool = INSULT_LIBRARY.wrong_turn[1];
    const reroutePool = INSULT_LIBRARY.reroute[1];
    assert.ok(wrongTurnPool.length >= 2 && reroutePool.length >= 2);

    mockRandomForIndex(1, wrongTurnPool.length);
    assert.equal(getFallbackQuip('wrong_turn', 1), wrongTurnPool[1]);
    mockRandomForIndex(1, reroutePool.length);
    assert.equal(getFallbackQuip('reroute', 1), reroutePool[1]);
  });

  test('level-one wrong-turn and reroute pools share no strings', () => {
    const wrongTurnStrings = new Set(INSULT_LIBRARY.wrong_turn[1]);
    const rerouteStrings = new Set(INSULT_LIBRARY.reroute[1]);
    const overlap = [...wrongTurnStrings].filter((quip) => rerouteStrings.has(quip));
    assert.equal(overlap.length, 0, `Shared quips: ${overlap.join(', ')}`);
  });
});