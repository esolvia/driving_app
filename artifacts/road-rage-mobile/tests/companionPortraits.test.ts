import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getCompanionPortraitKey } from '../lib/companionPortraitKey';

test('variant portraits use character, sex, and ethnicity', () => {
  assert.equal(
    getCompanionPortraitKey('best_friend', 'male', 'east_asian'),
    'best_friend_male_east_asian',
  );
});

test('female and nonbinary companions use the female portrait set', () => {
  assert.equal(
    getCompanionPortraitKey('coach', 'female', 'latino'),
    'coach_female_latino',
  );
  assert.equal(
    getCompanionPortraitKey('coach', 'nonbinary', 'latino'),
    'coach_female_latino',
  );
});

test('fixed fantasy and duo companions ignore sex and ethnicity', () => {
  assert.equal(getCompanionPortraitKey('dragon', 'male', 'white'), 'dragon');
  assert.equal(
    getCompanionPortraitKey('catladies', 'female', 'black'),
    'catladies',
  );
});