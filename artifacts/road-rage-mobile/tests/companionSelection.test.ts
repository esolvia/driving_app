import assert from 'node:assert/strict';
import test from 'node:test';
import {
  needsCompanionSelection,
  resolveWizardCharacterType,
} from '../lib/companionSelection';

test('an unfinished authenticated profile must choose a companion', () => {
  assert.equal(needsCompanionSelection({ wizard_completed: false }), true);
  assert.equal(needsCompanionSelection({ wizard_completed: true }), false);
  assert.equal(needsCompanionSelection(null), false);
});

test('neutral Buddy opens the wizard without a preselected character', () => {
  assert.equal(resolveWizardCharacterType('buddy'), null);
  assert.equal(resolveWizardCharacterType(undefined), null);
  assert.equal(resolveWizardCharacterType('karen'), 'karen');
  assert.equal(resolveWizardCharacterType('zen'), 'zen');
});