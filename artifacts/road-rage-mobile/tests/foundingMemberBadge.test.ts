/**
 * Founding Member badge regression coverage.
 *
 * The mobile tests run in plain Node, where rendering the full map screen
 * would require native map, location, and audio modules. Verify the settings
 * JSX directly instead: the account section must conditionally render the
 * named badge only when the hydrated auth user is a founding member.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSource = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const authSource = readFileSync(join(__dir, '../context/AuthContext.tsx'), 'utf8');

function settingsAccountSection(isFoundingMember: boolean): string {
  const accountStart = mapSource.indexOf('<Text style={styles.settingsLabel}>ACCOUNT</Text>');
  const instructionsStart = mapSource.indexOf('{/* ── Instructions row', accountStart);
  assert.notEqual(accountStart, -1, 'Settings must include an ACCOUNT section');
  assert.notEqual(instructionsStart, -1, 'Settings ACCOUNT section must include the Instructions row');

  const accountSection = mapSource.slice(accountStart, instructionsStart);
  const badgeCondition = '{user?.isFoundingMember && (';
  const badgeStart = accountSection.indexOf(badgeCondition);
  assert.notEqual(badgeStart, -1, 'Founding Member badge must be gated by user?.isFoundingMember');

  const badgeEnd = accountSection.indexOf(')}', badgeStart);
  assert.notEqual(badgeEnd, -1, 'Founding Member badge conditional must close before other account rows');

  const beforeBadge = accountSection.slice(0, badgeStart);
  const badgeBody = accountSection.slice(badgeStart + badgeCondition.length, badgeEnd);
  const afterBadge = accountSection.slice(badgeEnd + 2);
  return beforeBadge + (isFoundingMember ? badgeBody : '') + afterBadge;
}

test('settings renders the Founding Member badge for a founding user', () => {
  const renderedAccount = settingsAccountSection(true);

  assert.match(renderedAccount, /testID="founding-member-badge"/);
  assert.match(renderedAccount, /Founding Member/);
  assert.match(renderedAccount, /Lifetime premium/);
});

test('settings hides the Founding Member badge for a regular user', () => {
  const renderedAccount = settingsAccountSection(false);

  assert.doesNotMatch(renderedAccount, /Founding Member/);
  assert.doesNotMatch(renderedAccount, /founding-member-badge/);
});

test('auth user type and online hydration preserve the founding-member flag used by settings', () => {
  assert.match(
    authSource,
    /interface RRUser\s*\{[\s\S]*?isFoundingMember:\s*boolean;[\s\S]*?\}/,
    'RRUser must expose isFoundingMember so settings cannot silently lose the typed flag',
  );
  assert.match(
    authSource,
    /isFoundingMember:\s*data\.is_founding_member\s*\?\?\s*false/,
    'online user hydration must map the API founding-member flag into RRUser',
  );
});