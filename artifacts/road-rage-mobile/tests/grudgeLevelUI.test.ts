/**
 * Tests for the grudge badge emoji tiers and setGrudgeLevel clamping in
 * RageContext. (The legacy gate.tsx grudge UI was removed with the old
 * Karen setup screen — the wizard is now the only onboarding flow.)
 *
 * These are source-level tests — no component rendering required. They verify:
 *   1. The grudge badge emoji tiers change correctly based on the grudge value:
 *        0–1  →  😒  (no grudge / low)
 *        2–3  →  😠  (angry)
 *        4–5  →  🔥  (max hostility)
 *   2. `setGrudgeLevel` in RageContext delegates to `clampGrudgeLevel`, which
 *      enforces the 0–5 range before anything is persisted.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { clampGrudgeLevel, grudgeBadgeEmoji } from '../lib/grudge.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const contextSource = readFileSync(resolve(__dirname, '../contexts/RageContext.tsx'), 'utf8');

// ---------------------------------------------------------------------------
// 1. Grudge badge tier labels
//    grudgeLevel >= 4 → '🔥'   (max hostility)
//    grudgeLevel >= 2 → '😠'   (angry)
//    else             → '😒'   (no grudge / low)
// ---------------------------------------------------------------------------

const grudgeBarSource = readFileSync(
  resolve(__dirname, '../components/GrudgeBar.tsx'),
  'utf8',
);

describe('grudge badge emoji tiers', () => {
  // No-grudge tier (0–1)
  test('grudgeLevel 0 shows the no-grudge emoji (😒)', () => {
    assert.strictEqual(grudgeBadgeEmoji(0), '😒');
  });

  test('grudgeLevel 1 shows the no-grudge emoji (😒)', () => {
    assert.strictEqual(grudgeBadgeEmoji(1), '😒');
  });

  // Angry tier (2–3)
  test('grudgeLevel 2 shows the angry emoji (😠)', () => {
    assert.strictEqual(grudgeBadgeEmoji(2), '😠');
  });

  test('grudgeLevel 3 shows the angry emoji (😠)', () => {
    assert.strictEqual(grudgeBadgeEmoji(3), '😠');
  });

  // Max-hostility tier (4–5)
  test('grudgeLevel 4 shows the max-hostility emoji (🔥)', () => {
    assert.strictEqual(grudgeBadgeEmoji(4), '🔥');
  });

  test('grudgeLevel 5 (max) shows the max-hostility emoji (🔥)', () => {
    assert.strictEqual(grudgeBadgeEmoji(5), '🔥');
  });

  // Confirm tier boundaries are exactly right
  test('emoji changes from 😒 to 😠 at exactly grudgeLevel 2', () => {
    assert.notStrictEqual(grudgeBadgeEmoji(1), grudgeBadgeEmoji(2));
    assert.strictEqual(grudgeBadgeEmoji(2), '😠');
  });

  test('emoji changes from 😠 to 🔥 at exactly grudgeLevel 4', () => {
    assert.notStrictEqual(grudgeBadgeEmoji(3), grudgeBadgeEmoji(4));
    assert.strictEqual(grudgeBadgeEmoji(4), '🔥');
  });
});

// ---------------------------------------------------------------------------
// 2. setGrudgeLevel clamping — RageContext delegates to clampGrudgeLevel
// ---------------------------------------------------------------------------

describe('RageContext — setGrudgeLevel clamps before persisting', () => {
  test('RageContext source calls clampGrudgeLevel inside setGrudgeLevel', () => {
    // Source-level check: the setGrudgeLevel useCallback must use clampGrudgeLevel.
    assert.ok(
      contextSource.includes('clampGrudgeLevel'),
      'RageContext must call clampGrudgeLevel inside setGrudgeLevel',
    );
  });

  test('clampGrudgeLevel(0) stays at 0 — lower bound is not moved', () => {
    assert.strictEqual(clampGrudgeLevel(0), 0);
  });

  test('clampGrudgeLevel(5) stays at 5 — upper bound is not moved', () => {
    assert.strictEqual(clampGrudgeLevel(5), 5);
  });

  test('clampGrudgeLevel(-1) clamps to 0 — negative values are rejected', () => {
    assert.strictEqual(clampGrudgeLevel(-1), 0);
  });

  test('clampGrudgeLevel(6) clamps to 5 — values above max are rejected', () => {
    assert.strictEqual(clampGrudgeLevel(6), 5);
  });

  test('clampGrudgeLevel(100) clamps to 5 — large values never blow the badge', () => {
    assert.strictEqual(clampGrudgeLevel(100), 5);
  });

  test('clampGrudgeLevel(3.7) rounds to 4 — floats are rounded before clamping', () => {
    assert.strictEqual(clampGrudgeLevel(3.7), 4);
  });

  test('clampGrudgeLevel(4.4) rounds to 4 — rounds down correctly', () => {
    assert.strictEqual(clampGrudgeLevel(4.4), 4);
  });

  test('every clamped value maps to a valid badge emoji (no unknown tier)', () => {
    for (let raw = -5; raw <= 10; raw++) {
      const clamped = clampGrudgeLevel(raw);
      const emoji = grudgeBadgeEmoji(clamped);
      assert.ok(
        ['😒', '😠', '🔥'].includes(emoji),
        `clampGrudgeLevel(${raw}) = ${clamped} produced unexpected emoji: ${emoji}`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// 3. GrudgeBar wiring — the rendered badge icon must come from the shared
//    production helper, not a duplicated inline ternary or hardcoded emoji.
// ---------------------------------------------------------------------------

describe('GrudgeBar — badge icon is wired to grudgeBadgeEmoji', () => {
  test('GrudgeBar imports grudgeBadgeEmoji from lib/grudge', () => {
    assert.ok(
      /import\s*\{[^}]*grudgeBadgeEmoji[^}]*\}\s*from\s*'\.\.\/lib\/grudge'/.test(grudgeBarSource),
      'GrudgeBar.tsx must import grudgeBadgeEmoji from ../lib/grudge',
    );
  });

  test('GrudgeBar renders grudgeBadgeEmoji(clampedLevel) as the header icon', () => {
    assert.ok(
      grudgeBarSource.includes('{grudgeBadgeEmoji(clampedLevel)}'),
      'GrudgeBar.tsx must render grudgeBadgeEmoji(clampedLevel) in the header',
    );
  });

  test('GrudgeBar does not hardcode a tier emoji or duplicate the ternary inline', () => {
    for (const emoji of ['😒', '😠', '🔥', '💀']) {
      assert.ok(
        !grudgeBarSource.includes(emoji),
        `GrudgeBar.tsx must not hardcode ${emoji} — the tier mapping lives in lib/grudge.ts`,
      );
    }
  });
});
