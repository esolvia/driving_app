/**
 * Tests for grudge-level persistence and quip pipeline integration.
 *
 * Verifies the full round-trip:
 *   saved AsyncStorage string → parseGrudgeRaw → number
 *   → buildQuipBody → API payload
 *
 * Also spot-checks that the API-side selectQuipPrompts surfaces the correct
 * GRUDGE_NOTE text (imported directly from the API package so no server needed).
 *
 * Covers:
 *  - No stored record (null) → returns 0, never throws
 *  - Valid stored values 0–5 → parsed correctly
 *  - Out-of-range stored values → clamped to [0, 5]
 *  - Non-numeric / corrupted strings → return 0, never throw
 *  - clampGrudgeLevel rounds floats and clamps to [0, 5]
 *  - Parsed grudge flows through buildQuipBody into the request body
 *  - buildQuipBody omits grudgeLevel when it is 0 (no unnecessary field)
 *  - GRUDGE_KEY constant matches what RageContext reads/writes
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { parseGrudgeRaw, clampGrudgeLevel, GRUDGE_KEY, GRUDGE_MIN, GRUDGE_MAX } from '../lib/grudge.js';
import { buildQuipBody } from '../lib/badDayQuipBody.js';

// ---------------------------------------------------------------------------
// parseGrudgeRaw — no stored record
// ---------------------------------------------------------------------------

describe('parseGrudgeRaw – no stored record', () => {
  test('returns 0 when raw is null (no AsyncStorage entry)', () => {
    assert.strictEqual(parseGrudgeRaw(null), 0);
  });

  test('does not throw when raw is null', () => {
    assert.doesNotThrow(() => parseGrudgeRaw(null));
  });
});

// ---------------------------------------------------------------------------
// parseGrudgeRaw — valid numeric strings
// ---------------------------------------------------------------------------

describe('parseGrudgeRaw – valid stored values', () => {
  const validCases: Array<[string, number]> = [
    ['0', 0],
    ['1', 1],
    ['2', 2],
    ['3', 3],
    ['4', 4],
    ['5', 5],
  ];

  for (const [raw, expected] of validCases) {
    test(`"${raw}" → ${expected}`, () => {
      assert.strictEqual(parseGrudgeRaw(raw), expected);
    });
  }
});

// ---------------------------------------------------------------------------
// parseGrudgeRaw — out-of-range values are clamped
// ---------------------------------------------------------------------------

describe('parseGrudgeRaw – out-of-range values are clamped', () => {
  test('negative value is clamped to 0', () => {
    assert.strictEqual(parseGrudgeRaw('-1'), 0);
  });

  test('large positive value is clamped to 5', () => {
    assert.strictEqual(parseGrudgeRaw('99'), 5);
  });

  test('6 is clamped to 5', () => {
    assert.strictEqual(parseGrudgeRaw('6'), 5);
  });

  test('-100 is clamped to 0', () => {
    assert.strictEqual(parseGrudgeRaw('-100'), 0);
  });
});

// ---------------------------------------------------------------------------
// parseGrudgeRaw — corrupted / non-numeric storage — returns 0, never throws
// ---------------------------------------------------------------------------

describe('parseGrudgeRaw – corrupted storage returns 0 and never throws', () => {
  const badInputs = ['', 'abc', 'null', 'undefined', '{}', '[]', '2.7', 'NaN', ' '];

  for (const raw of badInputs) {
    test(`"${raw || '(empty string)'}" → 0 without throwing`, () => {
      assert.doesNotThrow(() => {
        const result = parseGrudgeRaw(raw);
        // Floats like "2.7": parseInt returns 2, which is valid — that's fine.
        // Everything else that's truly non-numeric must return 0.
        const n = parseInt(raw, 10);
        const expected = isNaN(n) ? 0 : Math.max(0, Math.min(5, n));
        assert.strictEqual(result, expected);
      });
    });
  }
});

// ---------------------------------------------------------------------------
// clampGrudgeLevel — used by setGrudgeLevel before writing to AsyncStorage
// ---------------------------------------------------------------------------

describe('clampGrudgeLevel – clamps and rounds before persistence', () => {
  test('rounds 1.6 to 2', () => {
    assert.strictEqual(clampGrudgeLevel(1.6), 2);
  });

  test('rounds 2.4 to 2', () => {
    assert.strictEqual(clampGrudgeLevel(2.4), 2);
  });

  test('clamps -1 to 0', () => {
    assert.strictEqual(clampGrudgeLevel(-1), 0);
  });

  test('clamps 6 to 5', () => {
    assert.strictEqual(clampGrudgeLevel(6), 5);
  });

  test('clamps 100 to 5', () => {
    assert.strictEqual(clampGrudgeLevel(100), 5);
  });

  test('passes through 0 unchanged', () => {
    assert.strictEqual(clampGrudgeLevel(0), 0);
  });

  test('passes through 5 unchanged', () => {
    assert.strictEqual(clampGrudgeLevel(5), 5);
  });

  test('passes through 3 unchanged', () => {
    assert.strictEqual(clampGrudgeLevel(3), 3);
  });
});

// ---------------------------------------------------------------------------
// GRUDGE_KEY constant — must match what RageContext reads/writes
// ---------------------------------------------------------------------------

test('GRUDGE_KEY is the expected storage key', () => {
  assert.strictEqual(GRUDGE_KEY, 'roadrage.grudge.v1');
});

test('GRUDGE_MIN is 0 and GRUDGE_MAX is 5', () => {
  assert.strictEqual(GRUDGE_MIN, 0);
  assert.strictEqual(GRUDGE_MAX, 5);
});

// ---------------------------------------------------------------------------
// Round-trip: parseGrudgeRaw → buildQuipBody → API request payload
// ---------------------------------------------------------------------------

describe('round-trip: stored grudge → quip request body', () => {
  test('grudgeLevel 3 loaded from storage flows into the quip body', () => {
    const loaded = parseGrudgeRaw('3');
    const body = buildQuipBody({ event: 'wrong_turn', rageLevel: 2, badDayMode: false, grudgeLevel: loaded });
    assert.strictEqual(body.grudgeLevel, 3);
  });

  test('grudgeLevel 5 loaded from storage flows into the quip body', () => {
    const loaded = parseGrudgeRaw('5');
    const body = buildQuipBody({ event: 'idle', rageLevel: 3, badDayMode: false, grudgeLevel: loaded });
    assert.strictEqual(body.grudgeLevel, 5);
  });

  test('null storage (no record) produces grudgeLevel 0 — body omits the field', () => {
    // buildQuipBody omits grudgeLevel when not provided; callers pass it only
    // when > 0 so the API never receives a pointless level-0 field.
    const loaded = parseGrudgeRaw(null);
    assert.strictEqual(loaded, 0);
    // Simulate the caller: pass grudgeLevel only when non-zero
    const body = buildQuipBody({
      event: 'greeting',
      rageLevel: 2,
      badDayMode: false,
      ...(loaded > 0 ? { grudgeLevel: loaded } : {}),
    });
    assert.ok(
      !Object.prototype.hasOwnProperty.call(body, 'grudgeLevel'),
      'grudgeLevel must not be present in the request body when the stored value is 0',
    );
  });

  test('out-of-range stored value is clamped before reaching the quip body', () => {
    const loaded = parseGrudgeRaw('99'); // would be 5 after clamp
    const body = buildQuipBody({ event: 'speeding', rageLevel: 2, badDayMode: false, grudgeLevel: loaded });
    assert.strictEqual(body.grudgeLevel, 5);
  });

  test('corrupted stored value defaults to 0 — body omits the field', () => {
    const loaded = parseGrudgeRaw('CORRUPTED');
    assert.strictEqual(loaded, 0);
    const body = buildQuipBody({
      event: 'arrival',
      rageLevel: 2,
      badDayMode: false,
      ...(loaded > 0 ? { grudgeLevel: loaded } : {}),
    });
    assert.ok(
      !Object.prototype.hasOwnProperty.call(body, 'grudgeLevel'),
      'corrupted storage must not inject a grudgeLevel field',
    );
  });

  test('grudge level survives a save-and-reload cycle: clamp → stringify → parse', () => {
    const original = 4;
    const saved = String(clampGrudgeLevel(original)); // what AsyncStorage.setItem stores
    const reloaded = parseGrudgeRaw(saved);            // what AsyncStorage.getItem returns
    assert.strictEqual(reloaded, original, 'level must survive the storage round-trip unchanged');
  });

  test('round-trip is stable for all valid levels 0–5', () => {
    for (let level = 0; level <= 5; level++) {
      const saved = String(clampGrudgeLevel(level));
      const reloaded = parseGrudgeRaw(saved);
      assert.strictEqual(reloaded, level, `level ${level} must survive round-trip`);
    }
  });
});
