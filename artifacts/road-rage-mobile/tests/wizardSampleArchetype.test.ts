/**
 * Confirms the companion wizard preview sends the SELECTED archetype to the
 * sample-quote endpoint — not a stale default.
 *
 * Source-pattern test: step7 builds the preview payload through the shared
 * payload builder, then passes it to getCompanionSampleQuote(). If the
 * `character_type` field were hardcoded (e.g. 'karen') or dropped, every
 * archetype would silently preview as Karen. These checks pin the wiring:
 *
 *  - the shared builder includes `character_type: settings.characterType`
 *  - neither the builder nor Step 7 hardcodes character_type to a literal
 *  - the payload is what's actually passed to getCompanionSampleQuote
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const wizardDir = join(__dirname, '..', 'app', '(wizard)');
const step7 = readFileSync(join(wizardDir, 'step7.tsx'), 'utf8');
const payloadBuilder = readFileSync(
  join(__dirname, '..', 'lib', 'wizardProfilePayload.ts'),
  'utf8',
);

test('preview payload wires character_type from picker state', () => {
  assert.match(
    payloadBuilder,
    /character_type:\s*settings\.characterType/,
    'the payload builder must send settings.characterType as character_type',
  );
  assert.match(
    step7,
    /buildWizardProfilePayload\(\s*settings,\s*companionName\s*\)/,
    'Step 7 must build its preview payload from the current wizard settings',
  );
});

test('character_type is never hardcoded to a literal', () => {
  assert.doesNotMatch(
    payloadBuilder,
    /character_type:\s*['"]/,
    'the payload builder hardcodes character_type to a string literal',
  );
  assert.doesNotMatch(
    step7,
    /character_type:\s*['"]/,
    'Step 7 hardcodes character_type to a string literal',
  );
});

test('Step 7 sample quote call receives the profile payload', () => {
  assert.match(
    step7,
    /getCompanionSampleQuote\(\s*profilePayload/,
    'Step 7 must pass profilePayload to getCompanionSampleQuote',
  );
});
