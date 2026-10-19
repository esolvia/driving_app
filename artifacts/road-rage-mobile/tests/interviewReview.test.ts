/**
 * interviewReview.test.ts — review-and-edit interview answers logic.
 *
 * Covers:
 *  - buildCorrectionTurns: edit produces an assistant+user pair referencing old + new value
 *  - buildCorrectionTurns: clear produces a removal instruction
 *  - buildCorrectionTurns: no-op when new value equals old value
 *  - buildCorrectionTurns: no-op when old answer is blank (nothing to correct)
 *  - buildCorrectionTurns: clear with a blank answer is a no-op (nothing stored)
 *  - StoredInterviewAnswer type has expected shape (compile-time)
 *  - Preference propagation: frequency + reply_length are separate preference fields
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCorrectionTurns,
  getInterviewQuestions,
  type StoredInterviewAnswer,
  type InterviewTurn,
} from '../lib/interviewContent';

// ─── buildCorrectionTurns ─────────────────────────────────────────────────────

test('edit: produces 2 turns referencing old and new answer', () => {
  const old: StoredInterviewAnswer = {
    questionId: 'name',
    questionText: 'What should I call you?',
    answer: 'Sam',
  };
  const turns = buildCorrectionTurns(old, 'Alex');
  assert.equal(turns.length, 2, 'must produce exactly 2 turns');
  assert.equal(turns[0]!.role, 'assistant');
  assert.equal(turns[0]!.content, 'What should I call you?');
  assert.equal(turns[1]!.role, 'user');
  assert.match(turns[1]!.content, /Sam/, 'must reference the old answer');
  assert.match(turns[1]!.content, /Alex/, 'must include the new answer');
});

test('clear: produces 2 turns with removal instruction', () => {
  const old: StoredInterviewAnswer = {
    questionId: 'spouse',
    questionText: "Is there a special someone?",
    answer: 'Maria',
  };
  const turns = buildCorrectionTurns(old, null);
  assert.equal(turns.length, 2);
  assert.equal(turns[0]!.role, 'assistant');
  assert.equal(turns[1]!.role, 'user');
  assert.match(turns[1]!.content, /remove|clear/i, 'user turn must instruct removal');
  assert.match(turns[1]!.content, /Maria/, 'removal turn must reference the old value');
});

test('no-op when new value equals trimmed old value', () => {
  const old: StoredInterviewAnswer = {
    questionId: 'occupation',
    questionText: 'What do you do for work?',
    answer: '  Nurse  ',
  };
  const turns = buildCorrectionTurns(old, 'Nurse');
  assert.equal(turns.length, 0, 'identical values after trim produce no correction turns');
});

test('no-op when old answer is blank (nothing was stored)', () => {
  const old: StoredInterviewAnswer = {
    questionId: 'commute',
    questionText: 'How long is your commute?',
    answer: '   ',
  };
  const turns = buildCorrectionTurns(old, '45 minutes');
  assert.equal(turns.length, 0, 'blank old answer means nothing to correct — initial seed handles it');
});

test('clear on a blank old answer is also a no-op', () => {
  const old: StoredInterviewAnswer = {
    questionId: 'favorites',
    questionText: 'What do you enjoy?',
    answer: '',
  };
  const turns = buildCorrectionTurns(old, null);
  assert.equal(turns.length, 0);
});

test('edit with blank new answer (empty string) is treated as clear', () => {
  const old: StoredInterviewAnswer = {
    questionId: 'family',
    questionText: 'Who\'s in your family?',
    answer: 'Wife and two kids',
  };
  // Empty string newAnswer → no correction (buildCorrectionTurns returns [] for empty new)
  const turns = buildCorrectionTurns(old, '');
  assert.equal(turns.length, 0, 'blank new answer produces no turns (caller should use null for explicit clear)');
});

// ─── Correction turn shape ─────────────────────────────────────────────────────

test('correction turns have role + content string fields', () => {
  const old: StoredInterviewAnswer = {
    questionId: 'age_birthday',
    questionText: "When's your birthday?",
    answer: 'March 12',
  };
  const turns = buildCorrectionTurns(old, 'March 13 — I was born just after midnight');
  for (const t of turns) {
    assert.ok('role' in t, 'turn must have role');
    assert.ok('content' in t, 'turn must have content');
    assert.ok(t.role === 'user' || t.role === 'assistant', `unexpected role: ${t.role}`);
    assert.equal(typeof t.content, 'string');
    assert.ok(t.content.length > 0, 'content must not be empty');
  }
});

test('multiple corrections accumulate independently', () => {
  const oldName: StoredInterviewAnswer = { questionId: 'name', questionText: 'Q1', answer: 'Sam' };
  const oldOcc: StoredInterviewAnswer = { questionId: 'occupation', questionText: 'Q2', answer: 'Nurse' };

  const t1 = buildCorrectionTurns(oldName, 'Alex');
  const t2 = buildCorrectionTurns(oldOcc, null);
  const combined: InterviewTurn[] = [...t1, ...t2];

  assert.equal(combined.length, 4);
  // Each correction is a standalone assistant+user pair
  assert.equal(combined[0]!.role, 'assistant');
  assert.equal(combined[1]!.role, 'user');
  assert.equal(combined[2]!.role, 'assistant');
  assert.equal(combined[3]!.role, 'user');
});

// ─── Preference fields ─────────────────────────────────────────────────────────

test('proactive_frequency and reply_length are separate preference questions', () => {
  const qs = getInterviewQuestions(false);
  const freq = qs.find((q) => q.id === 'proactive_frequency');
  const reply = qs.find((q) => q.id === 'reply_length');

  assert.ok(freq, 'proactive_frequency question must exist');
  assert.equal(freq!.pref, 'frequency');
  assert.equal(freq!.kind, 'choice');

  assert.ok(reply, 'reply_length question must exist');
  assert.equal(reply!.pref, 'replyLength');
  assert.equal(reply!.kind, 'choice');

  // They are not fact questions — should be excluded from correction flow
  assert.ok(freq!.pref, 'frequency question must have a pref marker');
  assert.ok(reply!.pref, 'reply question must have a pref marker');
});

test('frequency dial choices include the four documented values', () => {
  const qs = getInterviewQuestions(false);
  const freq = qs.find((q) => q.id === 'proactive_frequency')!;
  const dials = (freq.choices ?? []).map((c) => c.frequencyDial);
  assert.ok(dials.includes(90));
  assert.ok(dials.includes(50));
  assert.ok(dials.includes(20));
  assert.ok(dials.includes(0), 'must include never (0)');
});

test('reply_length choices cover all three lengths', () => {
  const qs = getInterviewQuestions(false);
  const reply = qs.find((q) => q.id === 'reply_length')!;
  const values = (reply.choices ?? []).map((c) => c.replyLength);
  assert.ok(values.includes('short'));
  assert.ok(values.includes('medium'));
  assert.ok(values.includes('long'));
});

// ─── StoredInterviewAnswer shape (compile-time checked, runtime exercised) ───

test('StoredInterviewAnswer has questionId, questionText, answer', () => {
  const a: StoredInterviewAnswer = {
    questionId: 'name',
    questionText: 'What should I call you?',
    answer: 'Jordan',
  };
  assert.equal(a.questionId, 'name');
  assert.equal(typeof a.questionText, 'string');
  assert.equal(typeof a.answer, 'string');
});

// ─── Adding a previously skipped answer propagates to memory ─────────────────

test('adding a skipped answer: buildInterviewTurns produces seeding turns for the new value', () => {
  // When the driver adds an answer for a question they originally skipped,
  // the review screen calls buildInterviewTurns to create memory-seeding turns
  // that get included in the corrections payload — ensuring the companion learns
  // the new fact immediately.
  const { buildInterviewTurns } = require('../lib/interviewContent');
  const turns = buildInterviewTurns([
    { questionText: 'What do you do for work?', answer: 'Firefighter' },
  ]);
  assert.equal(turns.length, 2, 'must produce one assistant+user pair for the new answer');
  assert.equal(turns[0]!.role, 'assistant');
  assert.equal(turns[0]!.content, 'What do you do for work?');
  assert.equal(turns[1]!.role, 'user');
  assert.equal(turns[1]!.content, 'Firefighter');
});

test('adding a skipped answer: blank draft produces no memory turns (guard against empty seeding)', () => {
  const { buildInterviewTurns } = require('../lib/interviewContent');
  const turns = buildInterviewTurns([
    { questionText: 'What do you do for work?', answer: '   ' },
  ]);
  assert.equal(turns.length, 0, 'blank answer must not produce any memory turns');
});

test('addition turns and correction turns can be combined in one payload without interference', () => {
  // Simulates the real scenario: driver edits one answer (correction) and
  // adds a previously skipped answer (addition) in the same review session.
  const { buildInterviewTurns } = require('../lib/interviewContent');

  const old: StoredInterviewAnswer = { questionId: 'name', questionText: 'Q-name', answer: 'Sam' };
  const correctionTurns = buildCorrectionTurns(old, 'Alex');   // 2 turns
  const additionTurns   = buildInterviewTurns([{ questionText: 'Q-occ', answer: 'Nurse' }]); // 2 turns
  const combined: InterviewTurn[] = [...correctionTurns, ...additionTurns];

  assert.equal(combined.length, 4);
  // First pair: correction
  assert.equal(combined[0]!.role, 'assistant');
  assert.match(combined[1]!.content, /Sam.*Alex|Alex.*Sam|correct/i);
  // Second pair: addition
  assert.equal(combined[2]!.role, 'assistant');
  assert.equal(combined[2]!.content, 'Q-occ');
  assert.equal(combined[3]!.content, 'Nurse');
});

// ─── Kid-safe subset excludes adult-only questions ────────────────────────────

test('kid-safe interview excludes adult-only questions from the fact set', () => {
  const qs = getInterviewQuestions(true);
  const factIds = qs.filter((q) => !q.pref).map((q) => q.id);
  assert.ok(!factIds.includes('spouse'), 'spouse must be excluded for kid-safe');
  assert.ok(!factIds.includes('driver_sex'), 'driver_sex must be excluded for kid-safe');
  assert.ok(!factIds.includes('children'), 'children must be excluded for kid-safe');
});
