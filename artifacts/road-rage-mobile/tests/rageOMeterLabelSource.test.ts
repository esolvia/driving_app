/**
 * Static-analysis guard: confirms RageOMeter.tsx delegates its score-label
 * tiering to rageOMeterLabel.ts rather than copying labels or thresholds into
 * the component.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const COMPONENT_PATH = join(__dirname, '..', 'components', 'RageOMeter.tsx');
const LIB_PATH = join(__dirname, '..', 'lib', 'rageOMeterLabel.ts');

const componentSrc = readFileSync(COMPONENT_PATH, 'utf8');
const libSrc = readFileSync(LIB_PATH, 'utf8');

test('rageOMeterLabel.ts exports the rageLabel helper', () => {
  assert.match(libSrc, /export function rageLabel\b/);
});

test('RageOMeter.tsx imports rageLabel from rageOMeterLabel', () => {
  assert.match(
    componentSrc,
    /import\s*\{[^}]*\brageLabel\b[^}]*\}\s*from\s*['"]@\/lib\/rageOMeterLabel['"]/,
  );
});

test('RageOMeter.tsx derives its displayed label with rageLabel(score)', () => {
  assert.match(
    componentSrc,
    /const\s+label\s*=\s*rageLabel\(\s*score\s*\)/,
    'Expected the score label to be derived by `rageLabel(score)`',
  );
  assert.match(
    componentSrc,
    /<Text\s+style=\{styles\.scoreLabel\}>\{label\}<\/Text>/,
    'Expected the score-label element to render the helper result',
  );
});

const TIER_LABELS = ['chill', 'annoyed', 'furious', 'unhinged'];

for (const label of TIER_LABELS) {
  test(`RageOMeter.tsx does not hardcode the ${label} label`, () => {
    assert.doesNotMatch(
      componentSrc,
      new RegExp(`['"]${label}['"]`, 'i'),
      `Found hardcoded label ${label} in RageOMeter.tsx — use rageLabel() instead`,
    );
  });
}

const TIER_THRESHOLDS = [25, 50, 75];

for (const threshold of TIER_THRESHOLDS) {
  test(`RageOMeter.tsx does not hardcode tier threshold ${threshold}`, () => {
    assert.doesNotMatch(
      componentSrc,
      new RegExp(`(?<![\\w.])${threshold}(?![\\d])`),
      `Found hardcoded tier threshold ${threshold} in RageOMeter.tsx — thresholds belong in rageOMeterLabel.ts`,
    );
  });
}

test('rageOMeterLabel.ts owns all label tier thresholds', () => {
  assert.match(libSrc, /score\s*<\s*25/);
  assert.match(libSrc, /score\s*<\s*50/);
  assert.match(libSrc, /score\s*<\s*75/);
});