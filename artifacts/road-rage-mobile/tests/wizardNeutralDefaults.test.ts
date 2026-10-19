/**
 * Guard: the companion wizard must never preselect or fall back to Karen.
 * A new user (no profile) starts with NO companion selected; a profile whose
 * character/name fields are missing hydrates to null/'' — never Karen.
 *
 * Source-pattern tests (the wizard files import react-native, so they cannot
 * be imported directly under node:test).
 * Run from the package: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '..');
const wizardContext = readFileSync(join(ROOT, 'contexts/WizardContext.tsx'), 'utf8');
const wizardLayout = readFileSync(join(ROOT, 'app/(wizard)/_layout.tsx'), 'utf8');
const indexScreen = readFileSync(join(ROOT, 'app/index.tsx'), 'utf8');

test('DEFAULT_SETTINGS does not preselect Karen (characterType starts null)', () => {
  const m = wizardContext.match(/DEFAULT_SETTINGS: WizardSettings = \{[\s\S]*?\};/);
  assert.ok(m, 'DEFAULT_SETTINGS block not found');
  const block = m![0];
  assert.ok(/characterType: null,/.test(block), 'characterType must default to null');
  assert.ok(!/karen/i.test(block), `DEFAULT_SETTINGS must not mention Karen:\n${block}`);
});

test('wizard hydration never falls back to Karen for missing fields', () => {
  assert.ok(!/\?\?\s*['"]karen['"]/i.test(wizardLayout), "no `?? 'karen'` fallback in wizard layout");
  assert.ok(!/\?\?\s*['"]Karen['"]/.test(wizardLayout), "no `?? 'Karen'` name fallback in wizard layout");
});

test('startup screen shows no Karen branding or copy before a profile resolves', () => {
  // Strip comments — only executable code / rendered strings matter.
  const code = indexScreen
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
  assert.ok(!/karen/i.test(code), 'app/index.tsx must not render or reference Karen');
});

test('default wake pattern is neutral (built with no names)', () => {
  const wakeWord = readFileSync(join(ROOT, 'lib/wakeWord.ts'), 'utf8');
  assert.ok(
    /export const WAKE_PATTERN = buildWakePattern\(\[\]\);/.test(wakeWord),
    'WAKE_PATTERN must be built with an empty name list',
  );
});
