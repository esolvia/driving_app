/**
 * Confirms that interview.tsx correctly pre-selects the driver's existing
 * frequency_dial and reply_length settings when they revisit the interview.
 *
 * These tests replaced a set of gap-documenting tests that asserted the
 * pre-selection was MISSING. Now that the fix is in place:
 *   - The loading useEffect reads frequency_dial and reply_length from the profile.
 *   - initialFrequencyDial / initialReplyLength are stored in component state.
 *   - prefsRef is pre-seeded so skipping the question preserves the current value.
 *   - The matching choice button receives choiceBtnSelected styling.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const interviewSrc = readFileSync(join(__dir, '../app/interview.tsx'), 'utf8');

// ── helper: locate the profile-load useEffect ─────────────────────────────────

/**
 * Returns the substring of interview.tsx between the getCompanionProfile() call
 * in the loading useEffect and the end of that effect's .then() block.
 * Throws if the expected anchors are missing.
 */
function profileLoadBlock(): string {
  const startMarker = 'getCompanionProfile()';
  const endMarker = '.catch(() => {';
  const start = interviewSrc.indexOf(startMarker);
  assert.ok(start !== -1, 'getCompanionProfile() call must exist in interview.tsx');
  const end = interviewSrc.indexOf(endMarker, start);
  assert.ok(end !== -1, '.catch block must follow the .then() in the loading useEffect');
  return interviewSrc.slice(start, end);
}

// ── positive: frequency_dial is read from the profile ─────────────────────────

test('the profile-load useEffect reads frequency_dial for pre-selection', () => {
  const block = profileLoadBlock();
  assert.ok(
    block.includes('frequency_dial'),
    'The loading useEffect must read frequency_dial from the fetched profile so the current setting can be pre-selected.',
  );
});

test('the profile-load useEffect reads reply_length for pre-selection', () => {
  const block = profileLoadBlock();
  assert.ok(
    block.includes('reply_length'),
    'The loading useEffect must read reply_length from the fetched profile so the current setting can be pre-selected.',
  );
});

// ── positive: pre-selection state variables exist ─────────────────────────────

test('initialFrequencyDial state variable exists in interview.tsx', () => {
  assert.ok(
    interviewSrc.includes('initialFrequencyDial'),
    'interview.tsx must declare an initialFrequencyDial state variable to hold the pre-fetched frequency setting.',
  );
});

test('initialReplyLength state variable exists in interview.tsx', () => {
  assert.ok(
    interviewSrc.includes('initialReplyLength'),
    'interview.tsx must declare an initialReplyLength state variable to hold the pre-fetched reply-length setting.',
  );
});

// ── positive: prefsRef is pre-seeded from the profile ─────────────────────────

test('the profile-load useEffect pre-seeds prefsRef.current.frequencyDial', () => {
  const block = profileLoadBlock();
  assert.ok(
    block.includes('prefsRef.current.frequencyDial'),
    'The loading useEffect must write frequency_dial into prefsRef.current so skipping the question preserves the existing value.',
  );
});

test('the profile-load useEffect pre-seeds prefsRef.current.replyLength', () => {
  const block = profileLoadBlock();
  assert.ok(
    block.includes('prefsRef.current.replyLength'),
    'The loading useEffect must write reply_length into prefsRef.current so skipping the question preserves the existing value.',
  );
});

// ── positive: choice buttons apply a selected-state style ─────────────────────

test('the choice renderer applies choiceBtnSelected to the matching choice', () => {
  const choiceBlockStart = interviewSrc.indexOf("q.choices?.map((choice) =>");
  assert.ok(choiceBlockStart !== -1, 'choice map block must be present in interview.tsx');

  const choiceBlockEnd = interviewSrc.indexOf('</View>', choiceBlockStart);
  assert.ok(choiceBlockEnd !== -1, 'choice map block must be followed by a closing </View>');

  const choiceBlock = interviewSrc.slice(choiceBlockStart, choiceBlockEnd);

  assert.ok(
    choiceBlock.includes('choiceBtnSelected'),
    'The choice renderer must apply a choiceBtnSelected style to the matching (pre-selected) choice button.',
  );
});

test('choiceBtnSelected is defined in the StyleSheet', () => {
  assert.ok(
    interviewSrc.includes('choiceBtnSelected:'),
    'StyleSheet.create must include a choiceBtnSelected entry for the highlighted choice.',
  );
});

// ── positive baseline: the profile IS fetched (network path exists) ───────────

test('the loading useEffect calls getCompanionProfile — profile data is available to read', () => {
  assert.ok(
    interviewSrc.includes('getCompanionProfile()'),
    'getCompanionProfile() must be called in the loading useEffect so frequency_dial can be read',
  );
});

test('the frequency_dial field is present in the CompanionProfile type (the data exists on the wire)', () => {
  const companionApiSrc = readFileSync(join(__dir, '../lib/companionApi.ts'), 'utf8');
  assert.ok(
    companionApiSrc.includes('frequency_dial: number'),
    'CompanionProfile must declare frequency_dial: number — the server sends it',
  );
});

test('the proactive_frequency question exposes frequencyDial on each choice (wire values are present)', () => {
  const contentSrc = readFileSync(join(__dir, '../lib/interviewContent.ts'), 'utf8');

  // All four frequency choices must carry a numeric frequencyDial value
  const dials = [90, 50, 20, 0];
  for (const dial of dials) {
    assert.ok(
      contentSrc.includes(`frequencyDial: ${dial}`),
      `frequencyDial: ${dial} must be present in QUESTION_ORDER for proactive_frequency`,
    );
  }
});
