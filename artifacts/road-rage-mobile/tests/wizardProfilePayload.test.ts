import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { WizardSettings } from '../contexts/WizardContext';
import { buildWizardSavePayload } from '../lib/wizardProfilePayload';

const settings: WizardSettings = {
  characterType: 'karen',
  culturalVoice: 'british',
  sex: 'nonbinary',
  ethnicity: 'east_asian',
  ageBracket: 'senior',
  personalityDial: 0,
  toneDial: 100,
  profanityLevel: 'medium',
  sexualContentLevel: 'explicit',
  frequencyDial: 0,
  companionName: 'Morgan',
  speakLanguage: 'fr',
};

test('Step 7 maps every wizard-selected setting into the saved profile payload', () => {
  assert.deepEqual(
    buildWizardSavePayload(settings, settings.companionName),
    {
      character_type: 'karen',
      cultural_voice: 'british',
      sex: 'nonbinary',
      ethnicity: 'east_asian',
      age_bracket: 'senior',
      personality_dial: 0,
      tone_dial: 100,
      profanity_level: 'medium',
      sexual_content_level: 'explicit',
      frequency_dial: 0,
      companion_name: 'Morgan',
      speak_language: 'fr',
      portrait_url: null,
      wizard_completed: true,
    },
  );
});

test('Step 7 sends the tested payload builder result to saveCompanionProfile', () => {
  const step7 = readFileSync(
    join(__dirname, '..', 'app', '(wizard)', 'step7.tsx'),
    'utf8',
  );
  assert.match(
    step7,
    /saveCompanionProfile\(\s*buildWizardSavePayload\(\s*settings,\s*companionName,\s*[\s\S]*?\)\s*,?\s*\)/,
  );
});

test('Step 7 can attach a permanent portrait without dropping wizard settings', () => {
  const path = '/api/storage/objects/companion-portraits/42/generated.png';
  assert.deepEqual(
    buildWizardSavePayload(settings, settings.companionName, {
      portraitUrl: path,
    }),
    {
      ...buildWizardSavePayload(settings, settings.companionName),
      portrait_url: path,
    },
  );
});

test('Step 7 can preserve the saved portrait when a new preview fails', () => {
  const payload = buildWizardSavePayload(settings, settings.companionName, {
    preserveExistingPortrait: true,
  });
  assert.equal('portrait_url' in payload, false);
});