/**
 * Unit tests for interpolateName() and the {name} placeholders in
 * wrong_turn, reroute, and speeding quips.
 *
 * Covers:
 *  - interpolateName() replaces {name} with the driver's name in each
 *    of the three events (wrong_turn, reroute, speeding) at every rage level
 *    that contains a {name} quip
 *  - interpolateName() removes the {name} placeholder (and surrounding
 *    whitespace/punctuation) cleanly when no name is supplied — no leftover
 *    "{name}" literal, no double-spaces, no leading/trailing whitespace
 *  - map.tsx wires interpolateName() to the fallback path so regressions are
 *    caught at the source level
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { interpolateName, INSULT_LIBRARY } from '../lib/insults';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── Source-level wiring assertions ──────────────────────────────────────────
// Verify map.tsx still imports and applies interpolateName in the fallback path
// so a refactor that silently drops the call is caught immediately.

test('map.tsx imports interpolateName from @/lib/insults', () => {
  assert.ok(
    mapSrc.includes('interpolateName'),
    'map.tsx must import interpolateName from @/lib/insults — it is the only name-injection mechanism',
  );
});

test('map.tsx applies interpolateName to the fallback quip', () => {
  assert.ok(
    mapSrc.includes('interpolateName('),
    'map.tsx must call interpolateName() when using the fallback quip so {name} is never spoken literally',
  );
});

// ─── interpolateName — name present ──────────────────────────────────────────

describe('interpolateName — name present: replaces {name} with the driver name', () => {
  const name = 'Sandra';

  test('basic single replacement', () => {
    const result = interpolateName('Hello, {name}!', name);
    assert.equal(result, 'Hello, Sandra!');
  });

  test('replacement at the start of a string', () => {
    const result = interpolateName('{name}, that was NOT the turn.', name);
    assert.equal(result, 'Sandra, that was NOT the turn.');
  });

  test('replacement in the middle of a string', () => {
    const result = interpolateName('I am rerouting your mess, {name}. Pay attention.', name);
    assert.equal(result, 'I am rerouting your mess, Sandra. Pay attention.');
  });

  test('replacement at the end of a string', () => {
    const result = interpolateName('Slow down, {name}', name);
    assert.equal(result, 'Slow down, Sandra');
  });

  test('replaces multiple {name} occurrences in one quip', () => {
    const result = interpolateName('{name}! I told you, {name}!', name);
    assert.equal(result, 'Sandra! I told you, Sandra!');
  });

  test('result contains no literal {name} after replacement', () => {
    const result = interpolateName('{name}, ease off the gas.', name);
    assert.ok(!result.includes('{name}'), `result must not contain "{name}": got "${result}"`);
  });
});

// ─── interpolateName — no name (empty string) ────────────────────────────────

describe('interpolateName — no name: removes placeholder without leaving artifacts', () => {
  const noName = '';

  test('removes ", {name}" at end of quip cleanly', () => {
    const result = interpolateName('Slow down, {name}', noName);
    assert.ok(!result.includes('{name}'), `"{name}" must be gone — got: "${result}"`);
    assert.ok(!/\s{2,}/.test(result), `no double-spaces — got: "${result}"`);
    assert.equal(result, result.trim(), `no leading/trailing whitespace — got: "${result}"`);
  });

  test('removes "{name}," at start of quip cleanly', () => {
    const result = interpolateName('{name}, that was NOT the turn.', noName);
    assert.ok(!result.includes('{name}'), `"{name}" must be gone — got: "${result}"`);
    assert.ok(!/\s{2,}/.test(result), `no double-spaces — got: "${result}"`);
    assert.equal(result, result.trim());
  });

  test('removes "{name}!" at start of quip cleanly', () => {
    const result = interpolateName('{name}! THAT WAS THE TURN!', noName);
    assert.ok(!result.includes('{name}'), `"{name}" must be gone — got: "${result}"`);
    assert.ok(!/\s{2,}/.test(result), `no double-spaces — got: "${result}"`);
    assert.equal(result, result.trim());
  });

  test('result is non-empty after removing placeholder from a quip with other text', () => {
    const result = interpolateName('{name}, ease off the gas. This is not a race.', noName);
    assert.ok(result.length > 0, `result must not be empty — got: "${result}"`);
    assert.ok(!result.includes('{name}'), `"{name}" must be gone — got: "${result}"`);
  });

  test('a quip with no placeholder is unchanged', () => {
    const quip = 'Are you blind? You missed the turn.';
    const result = interpolateName(quip, noName);
    assert.equal(result, quip);
  });
});

// ─── INSULT_LIBRARY — wrong_turn {name} quips ────────────────────────────────

describe('INSULT_LIBRARY wrong_turn — {name} quips interpolate correctly', () => {
  const nameQuips = ([] as Array<{ level: 1 | 2 | 3; quip: string }>).concat(
    ...[1, 2, 3].map((level) =>
      (INSULT_LIBRARY.wrong_turn[level as 1 | 2 | 3] ?? [])
        .filter((q) => q.includes('{name}'))
        .map((quip) => ({ level: level as 1 | 2 | 3, quip })),
    ),
  );

  test('wrong_turn library contains at least one {name} quip', () => {
    assert.ok(
      nameQuips.length > 0,
      'INSULT_LIBRARY.wrong_turn must contain at least one quip with a {name} placeholder — check insults.ts',
    );
  });

  for (const { level, quip } of nameQuips) {
    test(`level ${level}: interpolates name → no literal {name} in output`, () => {
      const result = interpolateName(quip, 'Alex');
      assert.ok(
        !result.includes('{name}'),
        `level ${level} quip "${quip}" still contains "{name}" after interpolation — got: "${result}"`,
      );
      assert.ok(result.includes('Alex'), `driver name "Alex" must appear in result — got: "${result}"`);
    });

    test(`level ${level}: empty name → no literal {name} and no double-spaces`, () => {
      const result = interpolateName(quip, '');
      assert.ok(
        !result.includes('{name}'),
        `level ${level} quip "${quip}" still contains "{name}" when name is empty — got: "${result}"`,
      );
      assert.ok(!/\s{2,}/.test(result), `double-space found in result — got: "${result}"`);
      assert.equal(result, result.trim(), `leading/trailing whitespace in result — got: "${result}"`);
    });
  }
});

// ─── INSULT_LIBRARY — reroute {name} quips ───────────────────────────────────

describe('INSULT_LIBRARY reroute — {name} quips interpolate correctly', () => {
  const nameQuips = ([] as Array<{ level: 1 | 2 | 3; quip: string }>).concat(
    ...[1, 2, 3].map((level) =>
      (INSULT_LIBRARY.reroute[level as 1 | 2 | 3] ?? [])
        .filter((q) => q.includes('{name}'))
        .map((quip) => ({ level: level as 1 | 2 | 3, quip })),
    ),
  );

  test('reroute library contains at least one {name} quip', () => {
    assert.ok(
      nameQuips.length > 0,
      'INSULT_LIBRARY.reroute must contain at least one quip with a {name} placeholder — check insults.ts',
    );
  });

  for (const { level, quip } of nameQuips) {
    test(`level ${level}: interpolates name → no literal {name} in output`, () => {
      const result = interpolateName(quip, 'Jordan');
      assert.ok(
        !result.includes('{name}'),
        `level ${level} quip "${quip}" still contains "{name}" after interpolation — got: "${result}"`,
      );
      assert.ok(result.includes('Jordan'), `driver name "Jordan" must appear in result — got: "${result}"`);
    });

    test(`level ${level}: empty name → no literal {name} and no double-spaces`, () => {
      const result = interpolateName(quip, '');
      assert.ok(
        !result.includes('{name}'),
        `level ${level} quip "${quip}" still contains "{name}" when name is empty — got: "${result}"`,
      );
      assert.ok(!/\s{2,}/.test(result), `double-space found in result — got: "${result}"`);
      assert.equal(result, result.trim(), `leading/trailing whitespace in result — got: "${result}"`);
    });
  }
});

// ─── INSULT_LIBRARY — eta_share {name} quips ─────────────────────────────────

describe('INSULT_LIBRARY eta_share — {name} quips interpolate correctly', () => {
  const nameQuips = ([] as Array<{ level: 1 | 2 | 3; quip: string }>).concat(
    ...[1, 2, 3].map((level) =>
      (INSULT_LIBRARY.eta_share[level as 1 | 2 | 3] ?? [])
        .filter((q) => q.includes('{name}'))
        .map((quip) => ({ level: level as 1 | 2 | 3, quip })),
    ),
  );

  test('eta_share library contains at least one {name} quip', () => {
    assert.ok(
      nameQuips.length > 0,
      'INSULT_LIBRARY.eta_share must contain at least one quip with a {name} placeholder — check insults.ts',
    );
  });

  test('handleShareETA in map.tsx routes the eta_share quip through the interpolated fallback path', () => {
    // handleShareETA fires the quip via speakAiLine('eta_share', ...), and
    // speakAiLine must interpolate its fallbackText so a censored/empty AI
    // reply or a failed request never speaks the raw "{name}" placeholder.
    assert.ok(
      /speakAiLine\(\s*'eta_share'/.test(mapSrc),
      "map.tsx handleShareETA must fire the eta_share quip through speakAiLine so interpolateName is applied",
    );
    // Scope to the speakAiLine body: fallback interpolation must live inside it
    // and happen only when the async request reaches playback.
    const start = mapSrc.indexOf('const speakAiLine = useCallback(');
    assert.ok(start >= 0, 'speakAiLine useCallback declaration not found in map.tsx');
    const body = mapSrc.slice(start, start + 3500);
    assert.ok(
      /const text = interpolateName\(template, driverNameRef\.current\)/.test(body),
      'speakAiLine censored-reply path must interpolate the selected fallback template with the live name',
    );
    assert.ok(
      /const fallback = interpolateName\(fallbackText, driverNameRef\.current\)/.test(body) &&
        /if \(fallback\) speak\(fallback\)/.test(body),
      'the request-failure branch must interpolate fallbackText with the live name before speech',
    );
    // No remaining direct speak of the raw fallbackText inside speakAiLine.
    assert.ok(
      !/speak\(fallbackText\)/.test(body),
      'speakAiLine must never speak raw fallbackText directly',
    );
  });

  for (const { level, quip } of nameQuips) {
    test(`level ${level}: interpolates name → no literal {name} in output`, () => {
      const result = interpolateName(quip, 'Morgan');
      assert.ok(
        !result.includes('{name}'),
        `level ${level} quip "${quip}" still contains "{name}" after interpolation — got: "${result}"`,
      );
      assert.ok(result.includes('Morgan'), `driver name "Morgan" must appear in result — got: "${result}"`);
    });

    test(`level ${level}: empty name → no literal {name} and no double-spaces`, () => {
      const result = interpolateName(quip, '');
      assert.ok(
        !result.includes('{name}'),
        `level ${level} quip "${quip}" still contains "{name}" when name is empty — got: "${result}"`,
      );
      assert.ok(!/\s{2,}/.test(result), `double-space found in result — got: "${result}"`);
      assert.equal(result, result.trim(), `leading/trailing whitespace in result — got: "${result}"`);
    });
  }
});

// ─── INSULT_LIBRARY — speeding {name} quips ──────────────────────────────────

describe('INSULT_LIBRARY speeding — {name} quips interpolate correctly', () => {
  const nameQuips = ([] as Array<{ level: 1 | 2 | 3; quip: string }>).concat(
    ...[1, 2, 3].map((level) =>
      (INSULT_LIBRARY.speeding[level as 1 | 2 | 3] ?? [])
        .filter((q) => q.includes('{name}'))
        .map((quip) => ({ level: level as 1 | 2 | 3, quip })),
    ),
  );

  test('speeding library contains at least one {name} quip', () => {
    assert.ok(
      nameQuips.length > 0,
      'INSULT_LIBRARY.speeding must contain at least one quip with a {name} placeholder — check insults.ts',
    );
  });

  for (const { level, quip } of nameQuips) {
    test(`level ${level}: interpolates name → no literal {name} in output`, () => {
      const result = interpolateName(quip, 'Taylor');
      assert.ok(
        !result.includes('{name}'),
        `level ${level} quip "${quip}" still contains "{name}" after interpolation — got: "${result}"`,
      );
      assert.ok(result.includes('Taylor'), `driver name "Taylor" must appear in result — got: "${result}"`);
    });

    test(`level ${level}: empty name → no literal {name} and no double-spaces`, () => {
      const result = interpolateName(quip, '');
      assert.ok(
        !result.includes('{name}'),
        `level ${level} quip "${quip}" still contains "{name}" when name is empty — got: "${result}"`,
      );
      assert.ok(!/\s{2,}/.test(result), `double-space found in result — got: "${result}"`);
      assert.equal(result, result.trim(), `leading/trailing whitespace in result — got: "${result}"`);
    });
  }
});
