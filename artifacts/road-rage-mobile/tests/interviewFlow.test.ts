/**
 * interviewFlow.test.ts — "get to know you" interview content & flow logic.
 *
 * Covers:
 *  - kid-safe question set excludes adult-only items (spouse, driver sex, children)
 *  - persona-voiced wording: each character gets its own phrasing, unknown → neutral
 *  - proactive-frequency choices map onto the frequency dial incl. a true 0/never
 *  - reply-length choices cover short/medium/long
 *  - buildInterviewTurns request shape: assistant question + user answer pairs,
 *    skipped/blank answers omitted entirely
 *  - privacy copy makes only operationally-true claims
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInterviewTurns,
  getInterviewQuestions,
  INTERVIEW_REASSURANCE,
  KIDS_PRIVACY_NOTE,
  PERSONA_QUESTIONS,
} from '../lib/interviewContent';

test('kid-safe set excludes adult-only questions', () => {
  const ids = getInterviewQuestions(true).map((q) => q.id);
  assert.ok(!ids.includes('spouse'), 'spouse question must not appear for kid-safe companions');
  assert.ok(!ids.includes('driver_sex'), 'driver-sex question must not appear for kid-safe companions');
  assert.ok(!ids.includes('children'), 'children question must not appear for kid-safe companions');
  assert.ok(ids.includes('name'));
  assert.ok(ids.includes('favorites'));
  assert.ok(ids.includes('proactive_frequency'));
});

test('full set includes all question areas and both preference questions', () => {
  const ids = getInterviewQuestions(false).map((q) => q.id);
  for (const expected of [
    'age_birthday', 'spouse', 'children', 'occupation', 'commute',
    'favorites', 'anything_else', 'proactive_frequency', 'reply_length',
  ] as const) {
    assert.ok(ids.includes(expected), `missing question: ${expected}`);
  }
});

test('questions are persona-voiced per character', () => {
  const neutral = getInterviewQuestions(false, null);
  const karen = getInterviewQuestions(false, 'karen');
  const reverend = getInterviewQuestions(false, 'reverend');
  const nq = (qs: typeof neutral, id: string) => qs.find((q) => q.id === id)!.question('Buddy');
  // Same companion name, different persona → different wording
  assert.notEqual(nq(karen, 'name'), nq(neutral, 'name'));
  assert.notEqual(nq(reverend, 'name'), nq(neutral, 'name'));
  assert.notEqual(nq(karen, 'occupation'), nq(reverend, 'occupation'));
  // Duo character keeps its two-speaker tag format (see memory: catladies-duo)
  const catladies = getInterviewQuestions(false, 'catladies');
  assert.match(nq(catladies, 'name'), /JAE:/);
  assert.match(nq(catladies, 'name'), /ADRIENNE:/);
});

test('every character with overrides only overrides real question ids', () => {
  const validIds = new Set(getInterviewQuestions(false).map((q) => q.id));
  for (const [character, overrides] of Object.entries(PERSONA_QUESTIONS)) {
    for (const id of Object.keys(overrides)) {
      assert.ok(validIds.has(id as any), `${character} overrides unknown question id ${id}`);
    }
  }
});

test('unknown character type falls back to neutral phrasing (never Karen)', () => {
  const unknown = getInterviewQuestions(false, 'some_future_character');
  const neutral = getInterviewQuestions(false, null);
  const karen = getInterviewQuestions(false, 'karen');
  const name = (qs: typeof unknown) => qs.find((q) => q.id === 'name')!.question('Buddy');
  assert.equal(name(unknown), name(neutral));
  assert.notEqual(name(unknown), name(karen));
});

test('kid-safe characters have playful voiced questions for the kid-safe subset', () => {
  for (const ct of ['kid', 'dragon', 'bad_kid']) {
    const qs = getInterviewQuestions(true, ct);
    const neutral = getInterviewQuestions(true, null);
    const fav = qs.find((q) => q.id === 'favorites')!.question('Buddy');
    assert.notEqual(fav, neutral.find((q) => q.id === 'favorites')!.question('Buddy'), `${ct} favorites not voiced`);
  }
});

test('children question carries the explicit skip-your-kids privacy note', () => {
  const children = getInterviewQuestions(false).find((q) => q.id === 'children');
  assert.equal(children?.note, KIDS_PRIVACY_NOTE);
  assert.match(KIDS_PRIVACY_NOTE, /fine to skip/i);
});

test('reassurance copy makes only operationally-true privacy claims', () => {
  assert.match(INTERVIEW_REASSURANCE, /optional/i);
  assert.match(INTERVIEW_REASSURANCE, /skip anything/i);
  // Storage claim: only the companion's memory on the user's account
  assert.match(INTERVIEW_REASSURANCE, /companion's private memory/i);
  // Training claim scoped to what we control
  assert.match(INTERVIEW_REASSURANCE, /never used to train/i);
  // User can erase — matches the existing clear-memory flow
  assert.match(INTERVIEW_REASSURANCE, /erase|clear/i);
  // Must NOT make the unverifiable blanket claim about the company
  assert.ok(!/not used by the company/i.test(INTERVIEW_REASSURANCE));
});

test('frequency choices map to the dial and include a true never (0)', () => {
  const freq = getInterviewQuestions(false).find((q) => q.id === 'proactive_frequency');
  assert.equal(freq?.kind, 'choice');
  const dials = (freq?.choices ?? []).map((c) => c.frequencyDial);
  assert.ok(dials.every((d) => typeof d === 'number' && d >= 0 && d <= 100));
  assert.ok(dials.includes(0), 'must include a real "never" position (dial 0)');
  assert.ok(dials.includes(90) && dials.includes(50) && dials.includes(20));
});

test('reply-length choices cover short / medium / long', () => {
  const rl = getInterviewQuestions(false).find((q) => q.id === 'reply_length');
  const values = (rl?.choices ?? []).map((c) => c.replyLength);
  assert.deepEqual([...values].sort(), ['long', 'medium', 'short']);
});

test('buildInterviewTurns produces assistant/user pairs and omits blanks', () => {
  const turns = buildInterviewTurns([
    { questionText: 'What should I call you?', answer: 'Sam' },
    { questionText: 'Any kids?', answer: '   ' }, // skipped/blank → omitted
    { questionText: 'What do you do for work?', answer: 'Nurse — night shifts' },
  ]);
  assert.equal(turns.length, 4);
  assert.deepEqual(turns[0], { role: 'assistant', content: 'What should I call you?' });
  assert.deepEqual(turns[1], { role: 'user', content: 'Sam' });
  assert.deepEqual(turns[2], { role: 'assistant', content: 'What do you do for work?' });
  assert.deepEqual(turns[3], { role: 'user', content: 'Nurse — night shifts' });
  // No trace of the skipped question anywhere
  assert.ok(!JSON.stringify(turns).includes('kids'));
});

test('buildInterviewTurns with nothing answered returns an empty array', () => {
  assert.deepEqual(buildInterviewTurns([]), []);
});
