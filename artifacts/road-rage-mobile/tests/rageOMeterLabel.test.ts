/**
 * Unit tests for the Rage-O-Meter label-tier logic.
 *
 * Tiers:
 *   0–24   chill
 *   25–49  annoyed
 *   50–74  furious
 *   75–100 unhinged
 *
 * Also confirms label tier and colour tier stay in sync at every boundary.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rageLabel } from '../lib/rageOMeterLabel';
import {
  rageColorForScore,
  TIER_GREEN,
  TIER_AMBER,
  TIER_ORANGE,
  TIER_RED,
} from '../lib/rageOMeterColor';

// ── chill tier (0–24) ────────────────────────────────────────────────────────

test('score 0 → chill', () => {
  assert.strictEqual(rageLabel(0), 'chill');
});

test('score 24 → chill (last score before annoyed)', () => {
  assert.strictEqual(rageLabel(24), 'chill');
});

// ── annoyed tier (25–49) ─────────────────────────────────────────────────────

test('score 25 → annoyed (first annoyed score)', () => {
  assert.strictEqual(rageLabel(25), 'annoyed');
});

test('score 49 → annoyed (last score before furious)', () => {
  assert.strictEqual(rageLabel(49), 'annoyed');
});

// ── furious tier (50–74) ─────────────────────────────────────────────────────

test('score 50 → furious (first furious score)', () => {
  assert.strictEqual(rageLabel(50), 'furious');
});

test('score 74 → furious (last score before unhinged)', () => {
  assert.strictEqual(rageLabel(74), 'furious');
});

// ── unhinged tier (75–100) ───────────────────────────────────────────────────

test('score 75 → unhinged (first unhinged score)', () => {
  assert.strictEqual(rageLabel(75), 'unhinged');
});

test('score 100 → unhinged (maximum score)', () => {
  assert.strictEqual(rageLabel(100), 'unhinged');
});

// ── label sequence across all boundary scores ─────────────────────────────────

test('label sequence across all boundary scores is chill→annoyed→furious→unhinged', () => {
  const scores   = [0, 24, 25, 49, 50, 74, 75, 100];
  const expected = [
    'chill',    // 0
    'chill',    // 24
    'annoyed',  // 25
    'annoyed',  // 49
    'furious',  // 50
    'furious',  // 74
    'unhinged', // 75
    'unhinged', // 100
  ];
  const actual = scores.map(rageLabel);
  assert.deepEqual(actual, expected);
});

// ── exhaustive sweep: label tier and colour tier agree at every integer 0–100 ──

/**
 * Maps each label to the expected colour constant so the sweep can assert both
 * directions (label→tier and color→tier) without repeating the threshold logic.
 */
const LABEL_TO_COLOR: Record<string, string> = {
  chill:    TIER_GREEN,
  annoyed:  TIER_AMBER,
  furious:  TIER_ORANGE,
  unhinged: TIER_RED,
};

test('label tier and colour tier agree at every integer score 0–100', () => {
  for (let score = 0; score <= 100; score++) {
    const label = rageLabel(score);
    const color = rageColorForScore(score);
    const expectedColor = LABEL_TO_COLOR[label];
    assert.strictEqual(
      color,
      expectedColor,
      `score ${score}: label='${label}' expected color '${expectedColor}' but got '${color}'`,
    );
  }
});

// ── combined: label tier matches colour tier at every boundary ────────────────

test('label tier and colour tier agree at all boundary scores', () => {
  const boundaries: Array<{ score: number; label: string; color: string }> = [
    { score: 0,   label: 'chill',    color: TIER_GREEN  },
    { score: 24,  label: 'chill',    color: TIER_GREEN  },
    { score: 25,  label: 'annoyed',  color: TIER_AMBER  },
    { score: 49,  label: 'annoyed',  color: TIER_AMBER  },
    { score: 50,  label: 'furious',  color: TIER_ORANGE },
    { score: 74,  label: 'furious',  color: TIER_ORANGE },
    { score: 75,  label: 'unhinged', color: TIER_RED    },
    { score: 100, label: 'unhinged', color: TIER_RED    },
  ];

  for (const { score, label, color } of boundaries) {
    assert.strictEqual(
      rageLabel(score),
      label,
      `score ${score}: expected label '${label}'`,
    );
    assert.strictEqual(
      rageColorForScore(score),
      color,
      `score ${score}: expected color '${color}'`,
    );
  }
});
