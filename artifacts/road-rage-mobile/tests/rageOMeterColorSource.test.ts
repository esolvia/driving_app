/**
 * Static-analysis guard: confirms RageOMeter.tsx delegates bar-colour logic to
 * rageOMeterColor.ts rather than hardcoding hex values or threshold numbers.
 *
 * Why: the component uses `useAnimatedStyle` which runs as a worklet.  Anyone
 * editing the colour logic might copy thresholds inline instead of calling the
 * lib, causing the bar colour to silently diverge from the tested lib while
 * unit tests of rageOMeterColor.ts continue to pass.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const COMPONENT_PATH = join(__dirname, '..', 'components', 'RageOMeter.tsx');
const LIB_PATH       = join(__dirname, '..', 'lib', 'rageOMeterColor.ts');

const componentSrc = readFileSync(COMPONENT_PATH, 'utf8');
const libSrc       = readFileSync(LIB_PATH, 'utf8');

// ── lib exports the expected symbols ─────────────────────────────────────────

test('lib exports rageColor function', () => {
  assert.match(libSrc, /export function rageColor\b/);
});

test('lib exports rageColorForScore function', () => {
  assert.match(libSrc, /export function rageColorForScore\b/);
});

test('lib exports TIER_GREEN constant', () => {
  assert.match(libSrc, /export const TIER_GREEN\b/);
});

test('lib exports TIER_AMBER constant', () => {
  assert.match(libSrc, /export const TIER_AMBER\b/);
});

test('lib exports TIER_ORANGE constant', () => {
  assert.match(libSrc, /export const TIER_ORANGE\b/);
});

test('lib exports TIER_RED constant', () => {
  assert.match(libSrc, /export const TIER_RED\b/);
});

// ── component imports from the lib ───────────────────────────────────────────

test('RageOMeter.tsx imports rageColor from rageOMeterColor', () => {
  // Matches:  import { rageColor } from '@/lib/rageOMeterColor'
  //       or: import { rageColor, ... } from '@/lib/rageOMeterColor'
  assert.match(
    componentSrc,
    /import\s*\{[^}]*\brageColor\b[^}]*\}\s*from\s*['"]@\/lib\/rageOMeterColor['"]/,
  );
});

// ── bar style's backgroundColor is explicitly wired to rageColor(fill.value) ──
//
// The central regression risk: someone edits barStyle's backgroundColor to use
// inline hex/conditional logic instead of delegating to the lib.  We scope the
// assertion to the const barStyle = useAnimatedStyle(...) block so that an
// identical expression elsewhere in the file cannot mask a regression.

test('barStyle useAnimatedStyle block exists in the component source', () => {
  assert.match(
    componentSrc,
    /const\s+barStyle\s*=\s*useAnimatedStyle/,
    'Expected `const barStyle = useAnimatedStyle(` declaration in RageOMeter.tsx',
  );
});

test('barStyle backgroundColor is assigned from rageColor(fill.value) — scoped to the barStyle block', () => {
  // Locate the barStyle block: from `const barStyle = useAnimatedStyle` to the
  // first `));` that closes the useAnimatedStyle call.
  const blockStart = componentSrc.indexOf('const barStyle = useAnimatedStyle');
  assert.notEqual(
    blockStart,
    -1,
    'Could not find `const barStyle = useAnimatedStyle` — has the variable been renamed?',
  );

  // Find the closing `));` that ends the useAnimatedStyle(() => ({ ... })) call.
  const blockEnd = componentSrc.indexOf('));', blockStart);
  assert.notEqual(
    blockEnd,
    -1,
    'Could not find closing `));` after barStyle declaration',
  );

  const barStyleBlock = componentSrc.slice(blockStart, blockEnd + 2);

  // Within that block, backgroundColor must be rageColor(fill.value).
  assert.match(
    barStyleBlock,
    /backgroundColor\s*:\s*rageColor\(\s*fill\.value\s*\)/,
    'barStyle.backgroundColor must be `rageColor(fill.value)` — do not inline colour logic inside useAnimatedStyle',
  );
});

test('overlay scoreColor is assigned from rageColor(score / 100)', () => {
  assert.match(
    componentSrc,
    /const\s+scoreColor\s*=\s*rageColor\(\s*score\s*\/\s*100\s*\)/,
    'scoreColor must be `rageColor(score / 100)` so the overlay uses the HUD tier helper',
  );
});

// ── component does NOT hardcode tier hex values inline ───────────────────────

const TIER_HEXES = ['#22c55e', '#f59e0b', '#f97316', '#ef4444'];

for (const hex of TIER_HEXES) {
  test(`RageOMeter.tsx does not hardcode tier colour ${hex} inline`, () => {
    assert.doesNotMatch(
      componentSrc,
      new RegExp(hex.replace('#', '#'), 'i'),
      `Found hardcoded tier colour ${hex} in RageOMeter.tsx — use rageColor() instead`,
    );
  });
}

// ── component does NOT hardcode tier fraction thresholds ─────────────────────

// The thresholds 0.25 / 0.5 / 0.75 belong only in rageOMeterColor.ts.
// A raw occurrence of these literals in the component would mean the
// colour-tier logic has been duplicated outside the lib.
const TIER_FRACTIONS = ['0.25', '0.5', '0.75'];

for (const frac of TIER_FRACTIONS) {
  test(`RageOMeter.tsx does not hardcode tier fraction threshold ${frac}`, () => {
    assert.doesNotMatch(
      componentSrc,
      new RegExp(`(?<![\\w.])${frac.replace('.', '\\.')}(?![\\d])`),
      `Found hardcoded tier fraction ${frac} in RageOMeter.tsx — thresholds belong in rageOMeterColor.ts`,
    );
  });
}

// ── lib is the single source of threshold values ─────────────────────────────

test('lib defines all four tier thresholds internally (0.25, 0.5, 0.75)', () => {
  assert.match(libSrc, /0\.25/);
  assert.match(libSrc, /0\.5\b/);
  assert.match(libSrc, /0\.75/);
});
