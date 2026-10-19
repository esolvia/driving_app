/**
 * Tests for the Bad Day countdown helpers.
 *
 * Part A — countdown display (task #206):
 *   Guards the Math.ceil choice that keeps the minutes-left display honest:
 *   - When the timer fires (badDayUntil ← null), minutesLeft must be 0.
 *   - While the timer is running (badDayUntil > now), minutesLeft must be > 0.
 *   - At the 1 ms boundary (only 1 ms left), Math.ceil produces 1, not 0,
 *     so the UI never shows "0 min left" while the mode is still active.
 *
 * Part B — countdown strip (task #209):
 *   Guards two contracts:
 *   1. countdownColor() returns the right colour tier at each threshold.
 *   2. stripWidthFraction() is proportional to minutesLeft / 60 and stays in [0, 1].
 *
 * Pure logic only — no React Native environment needed.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { BAD_DAY_DURATION_MS } from '../lib/rageConstants.js';
import {
  countdownColor,
  stripWidthFraction,
  COLOR_FULL,
  COLOR_WARN,
  COLOR_URGENT,
  TOTAL_MINUTES,
} from '../lib/badDayCountdown.js';

// ── shared source handles ─────────────────────────────────────────────────────

const __dir = dirname(fileURLToPath(import.meta.url));
const ctxSrc = readFileSync(join(__dir, '../contexts/RageContext.tsx'), 'utf8');
const btnSrc = readFileSync(join(__dir, '../components/BadDayButton.tsx'), 'utf8');
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── helpers ───────────────────────────────────────────────────────────────────

/** Parse an rgb(r,g,b) string into a numeric triple. */
function parseRgb(s: string): [number, number, number] {
  const m = s.match(/rgb\((\d+),(\d+),(\d+)\)/);
  assert.ok(m, `Not a valid rgb() string: "${s}"`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Parse a hex colour (#rrggbb) into a numeric triple. */
function parseHex(h: string): [number, number, number] {
  return [
    parseInt(h.slice(1, 3), 16),
    parseInt(h.slice(3, 5), 16),
    parseInt(h.slice(5, 7), 16),
  ];
}

// =============================================================================
// PART A — countdown display (deriveCountdown / Math.ceil)
// =============================================================================

/**
 * Replicates the RageContext derivation:
 *
 *   const badDayMode = badDayUntil !== null && badDayUntil > Date.now();
 *   const badDayMinutesLeft = badDayMode
 *     ? Math.ceil((badDayUntil! - Date.now()) / 60_000)
 *     : 0;
 *
 * Accepts an explicit `now` so tests are deterministic.
 */
function deriveCountdown(
  badDayUntil: number | null,
  now: number,
): { badDayMode: boolean; badDayMinutesLeft: number } {
  const badDayMode = badDayUntil !== null && badDayUntil > now;
  const badDayMinutesLeft = badDayMode
    ? Math.ceil((badDayUntil! - now) / 60_000)
    : 0;
  return { badDayMode, badDayMinutesLeft };
}

// ── Core invariant: mode and minutes are always consistent ────────────────────

test('when timer fires (badDayUntil = null), minutesLeft is 0', () => {
  const now = Date.now();
  const { badDayMode, badDayMinutesLeft } = deriveCountdown(null, now);
  assert.strictEqual(badDayMode, false, 'badDayMode must be false when badDayUntil is null');
  assert.strictEqual(badDayMinutesLeft, 0, 'minutesLeft must be 0 when timer has fired');
});

test('when timer has expired (badDayUntil <= now), minutesLeft is 0', () => {
  const now = 1_000_000;
  const { badDayMode, badDayMinutesLeft } = deriveCountdown(now - 1, now);
  assert.strictEqual(badDayMode, false);
  assert.strictEqual(badDayMinutesLeft, 0);
});

test('when timer is running, minutesLeft is > 0', () => {
  const now = 1_000_000;
  const until = now + BAD_DAY_DURATION_MS;
  const { badDayMode, badDayMinutesLeft } = deriveCountdown(until, now);
  assert.strictEqual(badDayMode, true);
  assert.ok(badDayMinutesLeft > 0, `expected minutesLeft > 0, got ${badDayMinutesLeft}`);
});

test('badDayMode: true always implies minutesLeft > 0', () => {
  const now = 1_000_000;
  const remainders = [
    1,
    60_000,
    60_000 - 1,
    60_000 + 1,
    BAD_DAY_DURATION_MS - 1,
    BAD_DAY_DURATION_MS,
  ];
  for (const ms of remainders) {
    const { badDayMode, badDayMinutesLeft } = deriveCountdown(now + ms, now);
    assert.strictEqual(badDayMode, true, `badDayMode should be true when ${ms} ms remain`);
    assert.ok(
      badDayMinutesLeft > 0,
      `minutesLeft must be > 0 when badDayMode is true (${ms} ms remain, got ${badDayMinutesLeft})`,
    );
  }
});

test('badDayMode: false always implies minutesLeft === 0', () => {
  const now = 1_000_000;
  const cases: Array<number | null> = [null, now, now - 1, now - 60_000];
  for (const badDayUntil of cases) {
    const { badDayMode, badDayMinutesLeft } = deriveCountdown(badDayUntil, now);
    assert.strictEqual(badDayMode, false, `badDayMode should be false for until=${badDayUntil}`);
    assert.strictEqual(
      badDayMinutesLeft, 0,
      `minutesLeft must be 0 when badDayMode is false (until=${badDayUntil})`,
    );
  }
});

// ── Math.ceil boundary — the critical off-by-one guard ───────────────────────

test('Math.ceil: 1 ms remaining shows 1 minute, not 0', () => {
  const now = 1_000_000;
  const { badDayMode, badDayMinutesLeft } = deriveCountdown(now + 1, now);
  assert.strictEqual(badDayMode, true, 'mode must still be active with 1 ms left');
  assert.strictEqual(badDayMinutesLeft, 1,
    'Math.ceil(0.001/60) rounds up to 1 — UI never shows 0 while mode is active');
});

test('Math.ceil: exactly 60 000 ms (1 min) remaining shows 1 minute', () => {
  const now = 1_000_000;
  const { badDayMinutesLeft } = deriveCountdown(now + 60_000, now);
  assert.strictEqual(badDayMinutesLeft, 1);
});

test('Math.ceil: 60 001 ms remaining shows 2 minutes (ceil rounds up)', () => {
  const now = 1_000_000;
  const { badDayMinutesLeft } = deriveCountdown(now + 60_001, now);
  assert.strictEqual(badDayMinutesLeft, 2);
});

test('Math.ceil: 59 999 ms remaining shows 1 minute (just under a full minute)', () => {
  const now = 1_000_000;
  const { badDayMinutesLeft } = deriveCountdown(now + 59_999, now);
  assert.strictEqual(badDayMinutesLeft, 1);
});

test('at full BAD_DAY_DURATION_MS, minutesLeft equals 60', () => {
  const now = 1_000_000;
  const { badDayMinutesLeft } = deriveCountdown(now + BAD_DAY_DURATION_MS, now);
  assert.strictEqual(badDayMinutesLeft, 60, 'fresh activation should show 60 minutes');
});

// ── Transition at the moment the timer fires ──────────────────────────────────

test('last-ms-before-expiry transition: mode active → fired drops to 0', () => {
  const now = 1_000_000;
  const until = now + 1;

  const before = deriveCountdown(until, now);
  assert.strictEqual(before.badDayMode, true);
  assert.strictEqual(before.badDayMinutesLeft, 1, 'must show 1 while still active');

  const after = deriveCountdown(null, now + 1);
  assert.strictEqual(after.badDayMode, false);
  assert.strictEqual(after.badDayMinutesLeft, 0, 'must drop to 0 immediately on expiry');
});

// ── Source scan — RageContext minute-ticker ───────────────────────────────────

test('RageContext has a setInterval that fires every 60 000 ms while Bad Day mode is active', () => {
  // [^;]* matches the full callback even when it contains nested parens (e.g. `() => fn((t) => t + 1)`).
  assert.ok(
    /setInterval\s*\([^;]*60[_]?000/.test(ctxSrc),
    'RageContext must call setInterval(..., 60_000) to force a re-render each minute',
  );
});

test('RageContext clears the minute-ticker interval on cleanup (clearInterval)', () => {
  assert.ok(
    /clearInterval\s*\(\s*id\s*\)/.test(ctxSrc),
    'RageContext must call clearInterval(id) in the useEffect cleanup so the ticker stops when Bad Day mode ends or the component unmounts',
  );
});

test('RageContext minute-ticker useEffect depends on badDayUntil so it re-runs when mode changes', () => {
  assert.ok(
    /\[\s*badDayUntil\s*\]/.test(ctxSrc),
    'The minute-ticker useEffect must list [badDayUntil] as its dependency array so it starts/stops correctly',
  );
});

test('RageContext minute-ticker returns early when badDayUntil is null (no leak when inactive)', () => {
  assert.ok(
    /if\s*\(\s*badDayUntil\s*===\s*null\s*\)\s*return/.test(ctxSrc),
    'The minute-ticker useEffect must guard with `if (badDayUntil === null) return` to avoid an interval running while mode is inactive',
  );
});

// ── Source scan — RageContext formula ─────────────────────────────────────────

test('RageContext uses Math.ceil for badDayMinutesLeft (not floor or round)', () => {
  assert.ok(
    /Math\.ceil\s*\(\s*\(badDayUntil/.test(ctxSrc),
    'badDayMinutesLeft must use Math.ceil((badDayUntil - ...) / 60_000)',
  );
});

test('RageContext badDayMinutesLeft falls back to 0 when mode is inactive', () => {
  assert.ok(
    /badDayMinutesLeft\s*=\s*badDayMode\s*\?/.test(ctxSrc),
    'badDayMinutesLeft must be derived from the badDayMode ternary',
  );
});

test('RageContext derives badDayMode from badDayUntil !== null && badDayUntil > Date.now()', () => {
  assert.ok(
    /badDayMode\s*=\s*badDayUntil\s*!==\s*null\s*&&\s*badDayUntil\s*>\s*Date\.now\(\)/.test(ctxSrc),
    'badDayMode condition must be: badDayUntil !== null && badDayUntil > Date.now()',
  );
});

// =============================================================================
// PART B — countdown strip (countdownColor / stripWidthFraction)
// =============================================================================

// ── countdownColor — teal tier (> 15 min) ────────────────────────────────────
// When minutesLeft > 15, countdownColor returns COLOR_FULL directly (hex string).

describe('countdownColor — teal tier (> 15 min)', () => {
  test('returns exact teal at 60 minutes (full timer)', () => {
    assert.strictEqual(countdownColor(60), COLOR_FULL,
      'countdownColor(60) must return COLOR_FULL');
  });

  test('returns teal at 30 minutes', () => {
    assert.strictEqual(countdownColor(30), COLOR_FULL,
      'countdownColor(30) must return COLOR_FULL');
  });

  test('returns teal at exactly 16 minutes (one above threshold)', () => {
    assert.strictEqual(countdownColor(16), COLOR_FULL,
      'countdownColor(16) must return COLOR_FULL');
  });
});

// ── countdownColor — amber tier (5 < min ≤ 15) ───────────────────────────────

describe('countdownColor — amber/warning tier (5 < minutesLeft ≤ 15)', () => {
  test('transitions into amber zone at 15 minutes (boundary)', () => {
    const color = countdownColor(15);
    // lerpHex(FULL, WARN, 1 - (15-5)/10) = lerpHex(FULL, WARN, 0) → COLOR_FULL as rgb
    const [er, eg, eb] = parseHex(COLOR_FULL);
    const [ar, ag, ab] = parseRgb(color);
    assert.strictEqual(ar, er, 'red at 15 min boundary');
    assert.strictEqual(ag, eg, 'green at 15 min boundary');
    assert.strictEqual(ab, eb, 'blue at 15 min boundary');
  });

  test('is a mix of teal and amber at 10 minutes (midpoint)', () => {
    const color = countdownColor(10);
    // lerpHex(FULL, WARN, 0.5)
    const [fr, fg, fb] = parseHex(COLOR_FULL);
    const [wr, wg, wb] = parseHex(COLOR_WARN);
    const [ar, ag, ab] = parseRgb(color);
    assert.strictEqual(ar, Math.round(fr + (wr - fr) * 0.5), 'red channel at 10 min');
    assert.strictEqual(ag, Math.round(fg + (wg - fg) * 0.5), 'green channel at 10 min');
    assert.strictEqual(ab, Math.round(fb + (wb - fb) * 0.5), 'blue channel at 10 min');
  });

  test('is mostly amber at 6 minutes (lerpHex(FULL, WARN, 0.9))', () => {
    const color = countdownColor(6);
    const [fr, fg, fb] = parseHex(COLOR_FULL);
    const [wr, wg, wb] = parseHex(COLOR_WARN);
    const t = 0.9;
    const [ar, ag, ab] = parseRgb(color);
    assert.strictEqual(ar, Math.round(fr + (wr - fr) * t), 'red channel at 6 min');
    assert.strictEqual(ag, Math.round(fg + (wg - fg) * t), 'green channel at 6 min');
    assert.strictEqual(ab, Math.round(fb + (wb - fb) * t), 'blue channel at 6 min');
  });

  test('colour is NOT teal anywhere in the 5–15 min range (excluding 15 boundary)', () => {
    const [tealR] = parseHex(COLOR_FULL);
    for (const min of [14, 12, 10, 8, 7, 6]) {
      const [r] = parseRgb(countdownColor(min));
      assert.ok(r > tealR,
        `red channel at ${min} min should exceed teal's red (${tealR}), got ${r}`);
    }
  });
});

// ── countdownColor — red/urgent tier (≤ 5 min) ───────────────────────────────

describe('countdownColor — red/urgent tier (minutesLeft ≤ 5)', () => {
  test('is fully red at 0 minutes', () => {
    const color = countdownColor(0);
    // lerpHex(WARN, URGENT, 1) → URGENT
    const [er, eg, eb] = parseHex(COLOR_URGENT);
    const [ar, ag, ab] = parseRgb(color);
    assert.strictEqual(ar, er, 'red channel at 0 min');
    assert.strictEqual(ag, eg, 'green channel at 0 min');
    assert.strictEqual(ab, eb, 'blue channel at 0 min');
  });

  test('is a mix of amber and red at 2.5 minutes (midpoint)', () => {
    const color = countdownColor(2.5);
    const [wr, wg, wb] = parseHex(COLOR_WARN);
    const [ur, ug, ub] = parseHex(COLOR_URGENT);
    const [ar, ag, ab] = parseRgb(color);
    assert.strictEqual(ar, Math.round(wr + (ur - wr) * 0.5), 'red channel at 2.5 min');
    assert.strictEqual(ag, Math.round(wg + (ug - wg) * 0.5), 'green channel at 2.5 min');
    assert.strictEqual(ab, Math.round(wb + (ub - wb) * 0.5), 'blue channel at 2.5 min');
  });

  test('transitions into red zone at exactly 5 minutes (boundary equals amber)', () => {
    // lerpHex(WARN, URGENT, 0) → COLOR_WARN as rgb
    const color = countdownColor(5);
    const [er, eg, eb] = parseHex(COLOR_WARN);
    const [ar, ag, ab] = parseRgb(color);
    assert.strictEqual(ar, er, 'red channel at 5 min boundary');
    assert.strictEqual(ag, eg, 'green channel at 5 min boundary');
    assert.strictEqual(ab, eb, 'blue channel at 5 min boundary');
  });

  test('colour is close to urgent red at 1 minute', () => {
    const [ur] = parseHex(COLOR_URGENT);
    const [ar] = parseRgb(countdownColor(1));
    assert.ok(ar >= 230,
      `red channel at 1 min should be close to urgent red (${ur}), got ${ar}`);
  });
});

// ── Threshold ordering ────────────────────────────────────────────────────────

describe('countdownColor — colour ordering across thresholds', () => {
  test('colour at 20 min === colour at 60 min (both teal)', () => {
    assert.strictEqual(countdownColor(20), countdownColor(60));
  });

  test('colour changes when crossing the 15-min threshold', () => {
    assert.notStrictEqual(countdownColor(16), countdownColor(14));
  });

  test('colour changes when crossing the 5-min threshold', () => {
    assert.notStrictEqual(countdownColor(6), countdownColor(4));
  });
});

// ── stripWidthFraction — proportional to minutesLeft / TOTAL_MINUTES ─────────

describe('stripWidthFraction — proportional width target', () => {
  test('returns 1 at TOTAL_MINUTES (full width)', () => {
    assert.strictEqual(stripWidthFraction(TOTAL_MINUTES), 1);
  });

  test('returns 0 at 0 minutes (empty strip)', () => {
    assert.strictEqual(stripWidthFraction(0), 0);
  });

  test('returns exactly minutesLeft / TOTAL_MINUTES at 30 min', () => {
    assert.strictEqual(stripWidthFraction(30), 30 / TOTAL_MINUTES);
  });

  test('returns exactly minutesLeft / TOTAL_MINUTES at 15 min', () => {
    assert.strictEqual(stripWidthFraction(15), 15 / TOTAL_MINUTES);
  });

  test('returns exactly minutesLeft / TOTAL_MINUTES at 5 min', () => {
    assert.strictEqual(stripWidthFraction(5), 5 / TOTAL_MINUTES);
  });

  test('clamps to 0 for negative minutesLeft', () => {
    assert.strictEqual(stripWidthFraction(-10), 0);
  });

  test('clamps to 1 for minutesLeft > TOTAL_MINUTES', () => {
    assert.strictEqual(stripWidthFraction(TOTAL_MINUTES + 5), 1);
  });

  test('is strictly decreasing as minutesLeft decreases', () => {
    const samples = [60, 45, 30, 20, 15, 10, 5, 1, 0];
    for (let i = 0; i < samples.length - 1; i++) {
      const a = stripWidthFraction(samples[i]);
      const b = stripWidthFraction(samples[i + 1]);
      assert.ok(a >= b,
        `fraction at ${samples[i]} min (${a}) should be ≥ fraction at ${samples[i + 1]} min (${b})`);
    }
  });

  test('fraction is proportional — halving minutesLeft halves the fraction', () => {
    assert.strictEqual(stripWidthFraction(TOTAL_MINUTES / 2), 0.5);
  });
});

// ── Source wiring: BadDayButton imports from badDayCountdown ──────────────────

describe('BadDayButton source wiring', () => {
  test('imports countdownColor from @/lib/badDayCountdown', () => {
    assert.ok(
      /import\s*\{[^}]*countdownColor[^}]*\}\s*from\s*['"]@\/lib\/badDayCountdown['"]/.test(btnSrc),
      'BadDayButton must import countdownColor from @/lib/badDayCountdown',
    );
  });

  test('imports stripWidthFraction from @/lib/badDayCountdown', () => {
    assert.ok(
      /import\s*\{[^}]*stripWidthFraction[^}]*\}\s*from\s*['"]@\/lib\/badDayCountdown['"]/.test(btnSrc),
      'BadDayButton must import stripWidthFraction from @/lib/badDayCountdown',
    );
  });

  test('uses stripWidthFraction() to compute the animation target', () => {
    assert.ok(
      btnSrc.includes('stripWidthFraction('),
      'BadDayButton must call stripWidthFraction() for the animated strip width target',
    );
  });

  test('does NOT hard-code minutesLeft / TOTAL_MINUTES inline', () => {
    assert.ok(
      !btnSrc.includes('minutesLeft / TOTAL_MINUTES'),
      'The inline division minutesLeft / TOTAL_MINUTES should be replaced by stripWidthFraction()',
    );
  });

  test('uses countdownColor() to compute accentColor', () => {
    assert.ok(
      btnSrc.includes('countdownColor(minutesLeft)'),
      'BadDayButton must call countdownColor(minutesLeft) for the dynamic accent colour',
    );
  });
});

// =============================================================================
// PART C — manual deactivation / no-local-state guarantee
// =============================================================================

// ── Deactivation: badDayUntil → null means minutesLeft drops to 0 immediately ─

test('manual deactivation: setting badDayUntil to null immediately yields minutesLeft = 0', () => {
  // Simulate an active session: 30 minutes remaining.
  const now = 1_000_000;
  const until = now + 30 * 60_000;

  const active = deriveCountdown(until, now);
  assert.strictEqual(active.badDayMode, true, 'must be active before deactivation');
  assert.ok(active.badDayMinutesLeft > 0, 'must have minutes left while active');

  // deactivateBadDayMode calls setBadDayUntil(null) — simulate that state change.
  const deactivated = deriveCountdown(null, now);
  assert.strictEqual(deactivated.badDayMode, false, 'badDayMode must be false after deactivation');
  assert.strictEqual(deactivated.badDayMinutesLeft, 0,
    'badDayMinutesLeft must be 0 immediately after deactivateBadDayMode sets badDayUntil to null');
});

test('manual deactivation with 59 min remaining: minutesLeft drops to 0', () => {
  const now = 1_000_000;
  const until = now + 59 * 60_000;

  const active = deriveCountdown(until, now);
  assert.strictEqual(active.badDayMinutesLeft, 59);

  const deactivated = deriveCountdown(null, now);
  assert.strictEqual(deactivated.badDayMinutesLeft, 0,
    'no stale minutes shown after manual deactivation regardless of how much time was left');
});

// ── Source scan: badDayMinutesLeft must not be stored in component-local state ─

describe('source scan — badDayMinutesLeft never in useState', () => {
  /**
   * The pattern that would indicate badDayMinutesLeft (or minutesLeft) is
   * cached in component-local state instead of being derived from context.
   * We look for useState<number> or useState(N) immediately followed by a
   * destructure that names *minutesLeft.
   */
  const localStatePattern = /useState[^;]*minutesLeft|minutesLeft[^=\n]*useState/;

  test('RageContext does not store badDayMinutesLeft in useState', () => {
    assert.ok(
      !localStatePattern.test(ctxSrc),
      'RageContext must not cache badDayMinutesLeft in useState — derive it from badDayUntil',
    );
  });

  test('BadDayButton does not store minutesLeft in useState', () => {
    assert.ok(
      !localStatePattern.test(btnSrc),
      'BadDayButton receives minutesLeft as a prop — must not cache it in local state',
    );
  });

  test('map.tsx does not store badDayMinutesLeft in useState', () => {
    assert.ok(
      !localStatePattern.test(mapSrc),
      'map.tsx must not store badDayMinutesLeft in useState — only destructure it from useRage()',
    );
  });

  test('RageContext badDayMinutesLeft is a plain const derived from badDayUntil, not useState', () => {
    // The derivation must be a plain `const` assignment, not wrapped in useState.
    assert.ok(
      /const\s+badDayMinutesLeft\s*=/.test(ctxSrc),
      'badDayMinutesLeft must be declared as a const derived from context state, not via useState',
    );
    assert.ok(
      !/useState[^;]*badDayMinutesLeft/.test(ctxSrc),
      'badDayMinutesLeft must NOT appear inside a useState call in RageContext',
    );
  });
});

// =============================================================================
// PART D — strip visibility: inactive-state render contract
// =============================================================================

/**
 * Verifies that the countdown strip (stripTrack / stripFill) is only rendered
 * when `active` is true. A regression here would cause a visual sliver to
 * appear inside the idle pill on every fresh-trip start — before Bad Day mode
 * has ever been activated.
 *
 * We do this with source-level scans of BadDayButton.tsx because the component
 * uses React Native primitives that require a native environment to mount.
 * Source scans are fast, deterministic, and catch the structural contract
 * directly.
 */
describe('BadDayButton strip visibility — inactive-state render contract', () => {
  test('strip block is guarded by {active && ...}', () => {
    // The JSX must contain `{active && (` (with any surrounding whitespace)
    // before the stripTrack View. This is the structural guard that prevents
    // the strip from appearing when the button is in its idle/inactive state.
    assert.ok(
      /\{\s*active\s*&&\s*\(/.test(btnSrc),
      'BadDayButton must use {active && ( ... )} to conditionally render the strip block',
    );
  });

  test('stripTrack style appears inside the active && block, not at the top level', () => {
    // Locate the position of the conditional guard and the stripTrack reference.
    // The guard must come BEFORE stripTrack in the source.
    const guardIndex   = btnSrc.search(/\{\s*active\s*&&\s*\(/);
    const trackIndex   = btnSrc.indexOf('stripTrack');
    assert.ok(guardIndex !== -1, 'active && guard must exist in BadDayButton source');
    assert.ok(trackIndex !== -1,  'stripTrack must be referenced in BadDayButton source');
    assert.ok(
      guardIndex < trackIndex,
      `The {active && ...} guard (pos ${guardIndex}) must appear before stripTrack (pos ${trackIndex}) in the JSX`,
    );
  });

  test('stripFill style appears inside the active && block, not at the top level', () => {
    const guardIndex  = btnSrc.search(/\{\s*active\s*&&\s*\(/);
    const fillIndex   = btnSrc.indexOf('stripFill');
    assert.ok(guardIndex !== -1, 'active && guard must exist in BadDayButton source');
    assert.ok(fillIndex  !== -1, 'stripFill must be referenced in BadDayButton source');
    assert.ok(
      guardIndex < fillIndex,
      `The {active && ...} guard (pos ${guardIndex}) must appear before stripFill (pos ${fillIndex}) in the JSX`,
    );
  });

  test('stripTrack is not referenced unconditionally outside the active && guard', () => {
    const guardIndex = btnSrc.search(/\{\s*active\s*&&\s*\(/);
    const preGuard   = btnSrc.slice(0, guardIndex);
    const preGuardOccurrences = (preGuard.match(/stripTrack/g) ?? []).length;
    assert.strictEqual(
      preGuardOccurrences, 0,
      `stripTrack must not appear before the {active && ...} guard — found ${preGuardOccurrences} occurrence(s) before position ${guardIndex}`,
    );
  });

  test('stripFill is not referenced unconditionally outside the active && guard', () => {
    const guardIndex = btnSrc.search(/\{\s*active\s*&&\s*\(/);
    const preGuard   = btnSrc.slice(0, guardIndex);
    const preGuardOccurrences = (preGuard.match(/stripFill/g) ?? []).length;
    assert.strictEqual(
      preGuardOccurrences, 0,
      `stripFill must not appear before the {active && ...} guard — found ${preGuardOccurrences} occurrence(s) before position ${guardIndex}`,
    );
  });

  test('inactive pill props: active=false still renders the outer Pressable (no early return)', () => {
    assert.ok(
      !/if\s*\(\s*(!active|active\s*===\s*false)\s*\)\s*return/.test(btnSrc),
      'BadDayButton must not early-return based on `active` — it must always render the pill',
    );
  });
});

// =============================================================================
// PART E — TOTAL_MINUTES / BAD_DAY_DURATION_MS sync guard
// =============================================================================

test('TOTAL_MINUTES * 60_000 === BAD_DAY_DURATION_MS — strip fraction stays honest when timer duration changes', () => {
  assert.strictEqual(
    TOTAL_MINUTES * 60_000,
    BAD_DAY_DURATION_MS,
    `badDayCountdown.ts TOTAL_MINUTES (${TOTAL_MINUTES} min) does not match ` +
    `RageContext.tsx BAD_DAY_DURATION_MS (${BAD_DAY_DURATION_MS} ms = ${BAD_DAY_DURATION_MS / 60_000} min). ` +
    'Update TOTAL_MINUTES to match BAD_DAY_DURATION_MS / 60_000.',
  );
});
