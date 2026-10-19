/**
 * Barge-in ambient speech tests (#barge-in, task-1185): verify that long,
 * clear radio / podcast transcripts do NOT cut the companion off mid-sentence,
 * while genuine driver talk-over still works at real recognizer cadence.
 *
 * Root cause: the instant-accept path (INSTANT_GENERIC_BARGE_TOKENS) accepted
 * any 5+ word transcript that passed the echo filter, including coherent radio
 * fragments that share no words with the companion's reply. The fix guards the
 * instant path with a first-token check: DRIVER_SENTENCE_OPENERS. Only
 * transcripts whose FIRST word is in that set ('i', 'hey', 'navigate',
 * 'reroute', 'cancel') fire instantly — broadcast radio virtually never opens
 * a sentence fragment with these words. Words like "we", "can", "go", "back",
 * "home", "would" that appear freely in radio speech do NOT qualify, so
 * "the reporter said we can expect rain" is blocked even though it contains
 * "we" and "can" mid-sentence.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeTokens,
  classifyBarge,
  createGenericBargeConfirmer,
  DRIVER_SENTENCE_OPENERS,
  hasDriverSentenceOpener,
  INSTANT_GENERIC_BARGE_TOKENS,
  GENERIC_BARGE_CONFIRM_MS,
  MIN_TEMPORAL_WORD_GROWTH,
  continuesUtterance,
  MIN_GENERIC_BARGE_TOKENS,
} from '../lib/bargeIn';
import {
  startBargeInListener,
  __setBargeSpeechModuleForTests,
  BARGE_SETTLE_MS,
} from '../lib/bargeInNative';
import { __resetMicHoldForTests } from '../lib/micHold';

// ─── helper: fake speech module ──────────────────────────────────────────────

type Listener = (ev: unknown) => void;

function makeFakeModule() {
  const listeners = new Map<string, Set<Listener>>();
  const emit = (event: string, ev: unknown) => {
    for (const fn of listeners.get(event) ?? []) fn(ev);
  };
  const rec = {
    start(_o: Record<string, unknown>) {},
    stop() {},
    abort() {},
    isRecognitionAvailable: () => true,
    getPermissionsAsync: async () => ({ granted: true }),
    requestPermissionsAsync: async () => ({ granted: true }),
    addListener(event: string, fn: Listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
      return { remove: () => listeners.get(event)!.delete(fn) };
    },
  };
  return { module: { ExpoSpeechRecognitionModule: rec }, emit };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function startSession(spokenText: string) {
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);
  let interrupts = 0;
  const commands: string[] = [];
  const handle = await startBargeInListener({
    getSpokenText: () => spokenText,
    onInterrupt: () => { interrupts++; },
    onCommand: (t) => commands.push(t),
  });
  assert.ok(handle, 'listener must start with the fake module');
  return {
    handle: handle!,
    emit: fake.emit,
    get interrupts() { return interrupts; },
    commands,
  };
}

async function emitCadence(
  s: { emit: (e: string, ev: unknown) => void },
  steps: { gapMs: number; transcript: string; isFinal?: boolean }[],
) {
  for (const step of steps) {
    if (step.gapMs > 0) await sleep(step.gapMs);
    s.emit('result', {
      isFinal: step.isFinal ?? false,
      results: [{ transcript: step.transcript }],
    });
  }
}

const REPLY =
  'Oh honey, you are doing great today, the traffic up ahead is light and ' +
  'we should make it to the restaurant in about twelve minutes if you keep this pace up';

afterEach(() => {
  __setBargeSpeechModuleForTests(null);
  __resetMicHoldForTests();
});

// ─── Unit-level: hasDriverSentenceOpener (first-token check) ─────────────────

test('hasDriverSentenceOpener: "i" as first token is an opener', () => {
  assert.equal(hasDriverSentenceOpener(normalizeTokens('i want to go home')), true);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('i think this is wrong')), true);
});

test('hasDriverSentenceOpener: "hey" as first token is an opener', () => {
  assert.equal(hasDriverSentenceOpener(normalizeTokens('hey what about the highway')), true);
});

test('hasDriverSentenceOpener: nav-app verbs as first token are openers', () => {
  assert.equal(hasDriverSentenceOpener(normalizeTokens('navigate to the airport please')), true);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('reroute around the traffic')), true);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('cancel the navigation now')), true);
});

test('hasDriverSentenceOpener: words appearing MID-SENTENCE in radio do NOT qualify when at position 0 in radio speech', () => {
  // Radio openers that contain driver-like words somewhere inside
  // but NOT at position 0.
  assert.equal(hasDriverSentenceOpener(normalizeTokens('the reporter said we can expect rain')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('we can expect rain tomorrow')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('go to commercial after the break')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('can you believe the score tonight')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('back to your regular programming now')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('would you look at that score')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('our reporters are standing by')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('take a look at this next story')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('find out what happened next')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('home team scored three goals')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('turn it up for the crowd')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('need to talk about this')), false);
});

test('hasDriverSentenceOpener: purely third-person radio openers return false', () => {
  assert.equal(hasDriverSentenceOpener(normalizeTokens('the senator addressed reporters at the briefing')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('and that concludes tonight broadcast')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('new developments in the market today')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('traffic conditions are normal on all routes')), false);
  assert.equal(hasDriverSentenceOpener(normalizeTokens('the storm system moves eastward overnight')), false);
});

test('hasDriverSentenceOpener: empty token list returns false', () => {
  assert.equal(hasDriverSentenceOpener([]), false);
});

// ─── Unit-level: confirmer instant-accept gate ────────────────────────────────

test('ambient: 5+ word radio fragment does not instant-accept (non-opener first token)', () => {
  // "the senator addressed reporters at the briefing" — 7 words, opens with "the".
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(
    c.offer('the senator addressed reporters at the briefing', REPLY), false,
    'radio opening with "the" must not fire the instant path',
  );
});

test('ambient: radio fragment opening with "we" does not instant-accept', () => {
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(
    c.offer('we can expect rain throughout the evening', REPLY), false,
    '"we" is not a DRIVER_SENTENCE_OPENER',
  );
});

test('ambient: radio fragment opening with "go" does not instant-accept', () => {
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(
    c.offer('go to commercial after this next segment', REPLY), false,
    '"go" is not a DRIVER_SENTENCE_OPENER',
  );
});

test('ambient: radio fragment opening with "can" does not instant-accept', () => {
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(
    c.offer('can you believe what happened at the game', REPLY), false,
    '"can" is not a DRIVER_SENTENCE_OPENER',
  );
});

test('ambient: radio fragment opening with "back" does not instant-accept', () => {
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(
    c.offer('back to the headlines for thursday evening', REPLY), false,
    '"back" is not a DRIVER_SENTENCE_OPENER',
  );
});

test('ambient: radio fragment opening with "take" does not instant-accept', () => {
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(
    c.offer('take a look at the overnight forecast now', REPLY), false,
    '"take" is not a DRIVER_SENTENCE_OPENER',
  );
});

test('ambient: confirmer DOES instant-accept a driver transcript opening with "i"', () => {
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(
    c.offer('i want to take a different route', REPLY), true,
    '"i" opener must still fire instantly',
  );
});

test('ambient: confirmer DOES instant-accept a driver transcript opening with "hey"', () => {
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(
    c.offer('hey what about the other highway instead', REPLY), true,
    '"hey" opener must still fire instantly',
  );
});

test('ambient: confirmer DOES instant-accept a driver transcript opening with "navigate"', () => {
  const c = createGenericBargeConfirmer(() => 1000);
  assert.equal(
    c.offer('navigate to the nearest coffee shop please', REPLY), true,
    '"navigate" opener must still fire instantly',
  );
});

test('ambient: radio without opener falls through to temporal confirmation (not instant)', () => {
  // First fragment: arms candidate but no instant-accept.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('the senator addressed reporters at', REPLY), false);
  t += 300;
  // Unrelated second fragment — zero shared words → fails continuity.
  assert.equal(c.offer('stocks fell sharply on tuesday afternoon', REPLY), false);
});

// ─── Radio monologue: single-word growth is now blocked ──────────────────────

test('ambient: radio monologue growing by exactly 1 word per tick does NOT confirm (MIN_TEMPORAL_WORD_GROWTH guard)', () => {
  // Common recognizer behaviour: each tick appends exactly one word to the
  // same running sentence. Requiring ≥ MIN_TEMPORAL_WORD_GROWTH new words
  // means +1 growth re-arms the candidate without confirming — the radio
  // stream can never satisfy the gate one word at a time.
  assert.ok(MIN_TEMPORAL_WORD_GROWTH >= 2, 'guard must require at least 2 new words');
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  // Step 1: arms the candidate (5 words, no driver opener → temporal path)
  assert.equal(c.offer('the senator addressed reporters at', REPLY), false);
  t += 800; // realistic 800 ms interim cadence
  // Step 2: grows by exactly 1 word — must NOT confirm
  assert.equal(
    c.offer('the senator addressed reporters at the', REPLY), false,
    '+1 word growth must not satisfy MIN_TEMPORAL_WORD_GROWTH',
  );
  t += 800;
  // Step 3: another +1 word tick — still must not confirm (re-arms again)
  assert.equal(
    c.offer('the senator addressed reporters at the briefing', REPLY), false,
    'second +1 word tick also must not confirm',
  );
});

test('ambient: radio monologue growing by exactly 1 word at 700ms cadence does NOT confirm', () => {
  // Validate across the typical 700-900 ms interim cadence range.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('and now back to our coverage of', REPLY), false);
  t += 700;
  assert.equal(c.offer('and now back to our coverage of the', REPLY), false, '+1 at 700ms must not confirm');
  t += 900;
  assert.equal(c.offer('and now back to our coverage of the trial', REPLY), false, '+1 at 900ms must not confirm');
});

test('ambient: growing radio monologue with ≥2-word jump is the residual — still confirms via temporal gate', () => {
  // MIN_TEMPORAL_WORD_GROWTH blocks the single-word-growth stream. A stream
  // that appends ≥2 words per tick (e.g. recognizer groups two words at once)
  // still confirms — this is the documented residual risk at lower probability.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('the senator addressed reporters at', REPLY), false);
  t += 700;
  // +2 words in one tick: satisfies MIN_TEMPORAL_WORD_GROWTH (residual path)
  assert.equal(
    c.offer('the senator addressed reporters at the briefing', REPLY), true,
    'documented residual: +2 word jump still confirms via temporal gate',
  );
});

// ─── task-1193: ≥2-word-per-tick radio residual — mitigation investigation ───
//
// Two candidate mitigations were evaluated and REJECTED (see the
// MIN_TEMPORAL_WORD_GROWTH doc block in lib/bargeIn.ts):
//  1. Relative-growth cap (≥33% new words vs. pending): the radio residual is
//     pending=5 +2 = 40%, which PASSES a 33% cap, while genuine driver
//     confirmations arrive with pending=5-7 +2 (≤33%) — any cap steep enough
//     to block the radio case also blocks those drivers.
//  2. Tightening CONFIRM_CONTINUITY_THRESHOLD: a cumulative radio stream keeps
//     100% of pending words (continuity = 1.0); no threshold can block it.
// The tests below lock the residual behavior across the 700-900ms cadence
// range AND pin the driver cases that make a relative-growth cap unsafe.

test('residual: ≥2-word-per-tick radio monologue at 700ms cadence still confirms (documented residual)', () => {
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('and now back to our coverage', REPLY), false); // arms (6 w)
  t += 700;
  assert.equal(
    c.offer('and now back to our coverage of the trial', REPLY), true,
    '+3 word jump at 700ms is the documented residual — still confirms',
  );
});

test('residual: ≥2-word-per-tick radio monologue at 900ms cadence still confirms (documented residual)', () => {
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('the storm system moves eastward', REPLY), false); // arms (5 w)
  t += 900;
  assert.equal(
    c.offer('the storm system moves eastward overnight tonight', REPLY), true,
    '+2 word jump at 900ms is the documented residual — still confirms',
  );
});

test('residual: radio continuity is 1.0 — no CONFIRM_CONTINUITY_THRESHOLD value can block a cumulative stream', () => {
  // A cumulative radio transcript keeps every pending word, so continuity is
  // exactly 1.0. Tightening the threshold (even to 1.0) cannot block it —
  // this is why continuity tightening was rejected as a mitigation.
  const pending = normalizeTokens('the senator addressed reporters at');
  const next = normalizeTokens('the senator addressed reporters at the briefing');
  const nextSet = new Set(next);
  const kept = pending.filter((w) => nextSet.has(w)).length;
  assert.equal(kept / pending.length, 1, 'cumulative stream keeps 100% of pending words');
  assert.ok(continuesUtterance(pending, next), 'continuity gate passes at any threshold ≤ 1.0');
});

test('residual: driver with pending=5 and +2 growth must still confirm — pins why a 33% relative cap is unsafe', () => {
  // "let me ask you something" (5 w) → "…something real quick" (+2, 40%).
  // This is the SAME growth profile as the pending=5 +2 radio residual: any
  // relative cap that blocks that radio case blocks this driver too.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('let me ask you something', REPLY), false);
  t += 800;
  assert.equal(
    c.offer('let me ask you something real quick', REPLY), true,
    'driver pending=5 +2 must confirm — textually identical to the radio residual',
  );
});

test('residual: driver with pending=6 and +2 growth (33%) must still confirm — a ≥33% cap would block them', () => {
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('take me somewhere else for dinner', REPLY), false); // 6 w
  t += 900;
  assert.equal(
    c.offer('take me somewhere else for dinner tonight please', REPLY), true,
    'driver pending=6 +2 (33%) must confirm — a strict >33% cap regresses this',
  );
});

test('residual: driver with pending=7 and +2 growth (29%) must still confirm — any ≥33% cap regresses them', () => {
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('could we maybe go a different way', REPLY), false); // 7 w
  t += 700;
  assert.equal(
    c.offer('could we maybe go a different way please okay', REPLY), true,
    'driver pending=7 +2 (29%) must confirm — a 33% relative cap silences them',
  );
});

// End-to-end: residual radio stream at real cadence against the real listener.

test('cadence: ≥2-word-per-tick radio monologue at 800ms gaps confirms — documented residual, single fire', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'the president addressed the nation' },                     // 5 w → arms
    { gapMs: 800, transcript: 'the president addressed the nation on thursday' },         // +2 → residual confirm
    { gapMs: 800, transcript: 'the president addressed the nation on thursday evening live' }, // after fire
  ]);
  assert.equal(s.interrupts, 1, 'documented residual: ≥2-word-per-tick radio confirms exactly once');
  s.handle.stop();
});

test('cadence: ≥2-word-per-tick radio at mixed 700/900ms cadence confirms — documented residual', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'new developments in the market' },              // 5 w → arms
    { gapMs: 700, transcript: 'new developments in the market today after trading' }, // +3 → residual confirm
  ]);
  assert.equal(s.interrupts, 1, 'documented residual holds across the 700-900ms cadence range');
  s.handle.stop();
});

test('ambient: driver without sentence opener confirms via temporal gate within 2s', () => {
  // "take me" pattern — "take" is not a DRIVER_SENTENCE_OPENER. Falls through
  // to temporal confirmation and still fires well within the 2 s budget.
  // Confirming result must add ≥ MIN_TEMPORAL_WORD_GROWTH words (≥2).
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('take me somewhere else for dinner', REPLY), false);
  t += 800; // real interim cadence
  assert.ok(800 <= GENERIC_BARGE_CONFIRM_MS, 'cadence gap must fit the confirm window');
  assert.equal(
    c.offer('take me somewhere else for dinner tonight please', REPLY), true,
    'driver without opener still barges via temporal confirmation (+2 words)',
  );
});

test('ambient: driver without sentence opener — "could we" pattern — still barges temporally', () => {
  // Confirming result adds ≥2 new words (MIN_TEMPORAL_WORD_GROWTH).
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('could we maybe go a different way', REPLY), false);
  t += 700;
  assert.equal(c.offer('could we maybe go a different way please okay', REPLY), true);
});

// ─── task-1196: 3-word firstArm residual — accepted trade-off ────────────────
//
// When effectiveGrowth=1 applies (firstArmWordCount < INSTANT_GENERIC_BARGE_TOKENS-1 = 4),
// a radio or ambient fragment that first appears at exactly 3 words and grows
// coherently by +1 word also satisfies the gate. Text-only signals cannot close
// this without a non-text source (e.g. VAD energy, speaker direction). The
// residual is accepted and pinned here so a silent behavior change is caught.

test('residual (3-word firstArm): ambient fragment armed at 3 words and growing +1 coherently DOES confirm — documented residual (task-1196)', () => {
  // "the president addressed" (3w) → firstArm=3 → effectiveGrowth=1.
  // "+reporters" (4w, +1, continuity passes) → fires. This is textually
  // indistinguishable from a quiet driver at this size.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('the president addressed', REPLY), false, '3w arms; effectiveGrowth=1 residual path');
  t += 800;
  assert.equal(
    c.offer('the president addressed reporters', REPLY), true,
    'documented residual: 3-word-armed ambient +1 word still confirms via effectiveGrowth=1',
  );
});

test('residual (3-word firstArm): +1 word growth at 700ms cadence also confirms — residual holds across cadence range', () => {
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('and now back', REPLY), false, '3w arms');
  t += 700;
  assert.equal(
    c.offer('and now back to', REPLY), true,
    'documented residual: 700ms cadence, effectiveGrowth=1 for firstArm=3',
  );
});

test('regression (task-1196): 3-word arm expires → large candidate re-arms → +1 growth does NOT confirm (effectiveGrowth must reset)', () => {
  // Ensure firstArmWordCount resets when the window expires. If it were not
  // reset, a 5-word large candidate re-armed after the 3-word arm expiry would
  // inherit effectiveGrowth=1 from the old arm and fire on the next +1 word.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  // Step 1: 3-word arm (effectiveGrowth=1 while this candidate lives)
  assert.equal(c.offer('weather today sunny', REPLY), false, '3w arm; effectiveGrowth=1 for this candidate');
  // Step 2: window expires (well past GENERIC_BARGE_CONFIRM_MS)
  t += GENERIC_BARGE_CONFIRM_MS + 500; // expired
  // Step 3: large new candidate — firstArmWordCount must reset to 5 (≥4 → effectiveGrowth=2)
  assert.equal(c.offer('the president addressed the nation', REPLY), false,
    'large candidate re-arms after expiry; firstArmWordCount must be reset to 5');
  t += 800;
  // Step 4: +1 word — with correct reset effectiveGrowth=2 → does NOT confirm
  assert.equal(
    c.offer('the president addressed the nation on', REPLY), false,
    'effectiveGrowth must be 2 for the new 5-word arm, not inherited 1 from the expired 3-word arm',
  );
});

test('regression (task-1196): 3-word arm → unrelated 5+ word fragment within window → +1 growth does NOT confirm', () => {
  // Ensure firstArmWordCount resets when the utterance is non-continuing (unrelated
  // fragment), even if the new fragment arrives within the confirmation window.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('weather today sunny', REPLY), false, '3w arm');
  t += 800; // within window
  // Unrelated fragment — continuity fails → firstArmWordCount must reset to 5
  assert.equal(c.offer('the president addressed the nation', REPLY), false,
    'non-continuing fragment re-arms; firstArmWordCount reset to 5');
  t += 800;
  // +1 word on the new candidate — effectiveGrowth=2 → does NOT confirm
  assert.equal(
    c.offer('the president addressed the nation on', REPLY), false,
    'effectiveGrowth=2 for the new 5-word arm (inherited effectiveGrowth=1 would be wrong)',
  );
});

test('residual (3-word firstArm): radio growing 1 word per tick at 800ms — effectiveGrowth=1 means it DOES confirm (unlike the 5-word firstArm case)', () => {
  // Contrast with the 5-word-armed radio tests (which do NOT confirm at +1/tick):
  // at firstArm=3 the effectiveGrowth is 1, so the first confirming tick fires.
  // This is the known accepted trade-off for the quiet-driver fix.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  // First arm at 3 words — below INSTANT_GENERIC_BARGE_TOKENS-1 threshold.
  assert.equal(c.offer('turn up the', REPLY), false, '3-word arm; effectiveGrowth set to 1');
  t += 800;
  assert.equal(
    c.offer('turn up the volume', REPLY), true,
    'residual: +1 word confirms because firstArm=3 < 4; radio at 3-word arm is not blocked',
  );
});

// ─── DRIVER_SENTENCE_OPENERS coverage ────────────────────────────────────────

test('ambient: every word in DRIVER_SENTENCE_OPENERS is recognized as a first-token opener', () => {
  for (const word of DRIVER_SENTENCE_OPENERS) {
    const tokens = [word, 'alpha', 'beta', 'gamma', 'delta'];
    assert.ok(
      hasDriverSentenceOpener(tokens),
      `DRIVER_SENTENCE_OPENERS member "${word}" must be recognized by hasDriverSentenceOpener when at position 0`,
    );
  }
});

test('ambient: DRIVER_SENTENCE_OPENERS contains the required minimal set', () => {
  assert.ok(DRIVER_SENTENCE_OPENERS.has('i'), 'must include "i"');
  assert.ok(DRIVER_SENTENCE_OPENERS.has('hey'), 'must include "hey"');
  assert.ok(DRIVER_SENTENCE_OPENERS.has('navigate'), 'must include "navigate"');
  assert.ok(DRIVER_SENTENCE_OPENERS.has('reroute'), 'must include "reroute"');
  assert.ok(DRIVER_SENTENCE_OPENERS.has('cancel'), 'must include "cancel"');
});

test('ambient: DRIVER_SENTENCE_OPENERS does NOT include common radio-opener words', () => {
  // These words appear at the start of radio sentences; their absence is the
  // point of the guard.
  for (const word of ['we', 'can', 'go', 'take', 'back', 'home', 'would',
                       'the', 'a', 'and', 'our', 'need', 'want', 'find', 'turn']) {
    assert.ok(
      !DRIVER_SENTENCE_OPENERS.has(word),
      `"${word}" must NOT be in DRIVER_SENTENCE_OPENERS — it opens radio sentences too`,
    );
  }
});

// ─── End-to-end cadence: ambient scenarios against real listener ───────────────

test('cadence: single coherent radio fragment (no opener) does not interrupt', async () => {
  const s = await startSession(REPLY);
  // 7 words, opens with "the" — not a DRIVER_SENTENCE_OPENER.
  await emitCadence(s, [
    { gapMs: 0, transcript: 'the senator addressed reporters at the briefing' },
  ]);
  assert.equal(s.interrupts, 0, 'radio without opener must not fire the instant path');
  s.handle.stop();
});

test('cadence: radio opening with "we" does not interrupt instantly', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0, transcript: 'we can expect rain throughout the evening' },
  ]);
  assert.equal(s.interrupts, 0, '"we" is not a DRIVER_SENTENCE_OPENER');
  s.handle.stop();
});

test('cadence: radio opening with "go" does not interrupt instantly', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0, transcript: 'go to commercial after this next segment' },
  ]);
  assert.equal(s.interrupts, 0, '"go" is not a DRIVER_SENTENCE_OPENER');
  s.handle.stop();
});

test('cadence: radio opening with "can" does not interrupt instantly', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0, transcript: 'can you believe what happened at the game' },
  ]);
  assert.equal(s.interrupts, 0, '"can" is not a DRIVER_SENTENCE_OPENER');
  s.handle.stop();
});

test('cadence: multiple unrelated radio fragments without shared utterance do not confirm', async () => {
  const frag1 = 'the senator addressed reporters';
  const frag2 = 'stocks fell sharply on tuesday afternoon';
  // Neither fragment has a DRIVER_SENTENCE_OPENER as its first token.
  assert.ok(!DRIVER_SENTENCE_OPENERS.has(frag1.split(' ')[0]!));
  assert.ok(!DRIVER_SENTENCE_OPENERS.has(frag2.split(' ')[0]!));
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: frag1 },
    { gapMs: 600, transcript: frag2 },
  ]);
  assert.equal(s.interrupts, 0, 'unrelated radio fragments must not combine into a confirmation');
  s.handle.stop();
});

test('cadence: driver talk-over opening with "hey" still fires instantly', async () => {
  const s = await startSession(REPLY);
  const heard = 'hey can we take a different route';
  assert.ok(heard.split(' ').length >= INSTANT_GENERIC_BARGE_TOKENS);
  assert.ok(DRIVER_SENTENCE_OPENERS.has('hey'));
  await emitCadence(s, [{ gapMs: 0, transcript: heard }]);
  assert.equal(s.interrupts, 1, '"hey" opener must still instant-accept');
  s.handle.stop();
});

test('cadence: driver talk-over opening with "i" still fires instantly', async () => {
  const s = await startSession(REPLY);
  const heard = 'i think this route is wrong actually';
  assert.ok(heard.split(' ').length >= INSTANT_GENERIC_BARGE_TOKENS);
  assert.ok(DRIVER_SENTENCE_OPENERS.has('i'));
  await emitCadence(s, [{ gapMs: 0, transcript: heard }]);
  assert.equal(s.interrupts, 1, '"i" opener must still instant-accept');
  s.handle.stop();
});

test('cadence: driver opening with "navigate" fires instantly', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0, transcript: 'navigate to the nearest coffee shop' },
  ]);
  assert.equal(s.interrupts, 1, '"navigate" opener must instant-accept');
  s.handle.stop();
});

test('cadence: driver without opener ("take me") confirms within 2s via temporal gate', async () => {
  // Confirming result grows by ≥ MIN_TEMPORAL_WORD_GROWTH words.
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'take me somewhere else for dinner' },
    { gapMs: 800, transcript: 'take me somewhere else for dinner tonight please' }, // +2 words
  ]);
  assert.equal(s.interrupts, 1, '"take me" without opener still barges via temporal gate');
  s.handle.stop();
});

test('cadence: radio monologue growing 1 word per tick at 800ms gaps does NOT interrupt', async () => {
  // The single-word-growth stream is the common radio case. MIN_TEMPORAL_WORD_GROWTH
  // now blocks it — the candidate re-arms each tick but never satisfies the gate.
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'the president addressed the nation' },      // 5 w → arms
    { gapMs: 800, transcript: 'the president addressed the nation on' },   // +1 → re-arms
    { gapMs: 800, transcript: 'the president addressed the nation on thursday' }, // +1 → re-arms
    { gapMs: 800, transcript: 'the president addressed the nation on thursday evening' }, // +1 → re-arms
  ]);
  assert.equal(s.interrupts, 0, 'radio +1-word-per-tick must never confirm');
  s.handle.stop();
});

test('cadence: radio monologue 1-word growth at 700ms cadence does NOT interrupt', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'and now back to our coverage of' },    // arms
    { gapMs: 700, transcript: 'and now back to our coverage of the' }, // +1 → re-arms
    { gapMs: 900, transcript: 'and now back to our coverage of the trial' }, // +1 → re-arms
  ]);
  assert.equal(s.interrupts, 0, '+1-word radio growth at 700-900ms must not confirm');
  s.handle.stop();
});

test('cadence: settle + command fires after temporal-gate confirmation', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'that exit looks wrong' },
    { gapMs: 700, transcript: 'that exit looks wrong to me' },
  ]);
  assert.equal(s.interrupts, 1);
  await sleep(BARGE_SETTLE_MS + 300);
  assert.equal(s.commands.length, 1);
  s.handle.stop();
});

// ─── Quiet / slow driver: one word per interim — MIN_TEMPORAL_WORD_GROWTH trade-off ──

test('ambient (unit): quiet driver one-word-per-step now barges — firstArm=3 lowers effectiveGrowth to 1 (task-1196)', () => {
  // A slow speaker who emits "turn… left… here… please…" at 1-word-per-interim
  // cadence now fires on the FIRST confirming step.
  //
  // Fix (task-1196): when the candidate first armed at MIN_GENERIC_BARGE_TOKENS
  // (3 words), the effective growth threshold is 1, not MIN_TEMPORAL_WORD_GROWTH.
  // One new word is enough to confirm genuine speech at that size. Radio streams
  // arm at 5+ words (≥ INSTANT_GENERIC_BARGE_TOKENS - 1 = 4) and keep the
  // full ≥2-word gate, preserving single-word-growth radio blocking.
  //
  // After the barge fires and the confirmer clears, the next interim ("please
  // now") arms a fresh candidate at 5 words (firstArm=5 ≥ 4 → effectiveGrowth
  // returns to 2), so subsequent +1 steps no longer trigger.
  assert.ok(MIN_TEMPORAL_WORD_GROWTH >= 2, 'guard still requires ≥2 for large first-arm candidates');
  assert.ok(MIN_GENERIC_BARGE_TOKENS === 3, 'words 1–2 are rejected before the arm step');

  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);

  // Step 1: "turn" — 1 word, below MIN_GENERIC_BARGE_TOKENS → rejected, no arm
  assert.equal(c.offer('turn', REPLY), false, 'single word rejected before arm');
  // Step 2: "turn left" — 2 words → still rejected
  assert.equal(c.offer('turn left', REPLY), false, 'two words rejected before arm');
  t += 1000;
  // Step 3: "turn left here" — 3 words → ARMED; firstArmWordCount=3 → effectiveGrowth=1
  assert.equal(c.offer('turn left here', REPLY), false, 'first generic candidate arms (firstArmWordCount=3)');
  t += 1000;
  // Step 4: "turn left here please" — 4 words: +1 ≥ effectiveGrowth(1) → FIRES
  assert.equal(
    c.offer('turn left here please', REPLY), true,
    '+1 word satisfies effectiveGrowth=1 for firstArm=3 candidate — barge fires',
  );
  t += 1000;
  // Step 5: confirmer cleared after fire; "turn left here please now" (5w) → new arm,
  // firstArmWordCount=5 ≥ 4 → effectiveGrowth returns to MIN_TEMPORAL_WORD_GROWTH=2
  assert.equal(
    c.offer('turn left here please now', REPLY), false,
    'after fire+clear, new candidate arms at 5 words (effectiveGrowth=2)',
  );
  t += 1000;
  // Step 6: +1 word vs new pending(5) — effectiveGrowth=2 → 6 < 5+2 → re-arms, no fire
  assert.equal(
    c.offer('turn left here please now okay', REPLY), false,
    'subsequent +1 tick vs large first-arm still requires ≥2 new words',
  );
});

test('ambient (unit): quiet driver using "stop" command still barges instantly — command path bypasses growth gate', () => {
  // STRONG_INTERRUPT_WORDS ("stop", "quiet", …) take the command path, which
  // has no word-count or temporal requirement. A quiet driver who says a
  // silencing word always gets through even if their earlier words were
  // swallowed by the growth gate.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('turn', REPLY), false);
  assert.equal(c.offer('turn left', REPLY), false);
  t += 1000;
  assert.equal(c.offer('turn left here', REPLY), false); // arms
  t += 1000;
  // One-word command: bypasses the growth gate entirely.
  assert.equal(c.offer('stop', REPLY), true, '"stop" command fires instantly regardless of growth gate');
});

test('ambient (unit): quiet driver starting with "i" now fires at 4 words — effectiveGrowth=1 beats instant-accept (task-1196)', () => {
  // With the task-1196 fix a driver who arms at 3 words (firstArmWordCount=3 <
  // INSTANT_GENERIC_BARGE_TOKENS-1=4) gets effectiveGrowth=1.  The very next
  // +1 interim therefore fires via the temporal gate before the transcript ever
  // reaches the 5-word instant-accept threshold.
  //
  // Sequence: "i"(1)→ "i want"(2)→ "i want to"(3, arms, firstArm=3)
  // → "i want to go"(4, +1 ≥ effectiveGrowth=1 → FIRES).
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('i', REPLY), false, '1 word — rejected before arm');
  assert.equal(c.offer('i want', REPLY), false, '2 words — rejected');
  t += 1000;
  assert.equal(c.offer('i want to', REPLY), false, '3 words — arms; firstArmWordCount=3 → effectiveGrowth=1');
  t += 1000;
  assert.equal(
    c.offer('i want to go', REPLY), true,
    '4 words — +1 ≥ effectiveGrowth=1 → temporal gate fires before instant-accept threshold',
  );
});

test('ambient (unit): quiet driver without opener now barges on first +1 confirming step — firstArm=3 lowers threshold (task-1196)', () => {
  // "take me" opener — "take" is not in DRIVER_SENTENCE_OPENERS, so this
  // driver uses the temporal gate. With firstArm=3 (< INSTANT_GENERIC_BARGE_TOKENS-1=4)
  // the effective growth threshold is 1, so the very first confirming interim fires.
  let t = 1000;
  const c = createGenericBargeConfirmer(() => t);
  assert.equal(c.offer('take me somewhere', REPLY), false, '3 words → arms; firstArmWordCount=3 → effectiveGrowth=1');
  t += 1000;
  // +1 word: effectiveGrowth=1 satisfied → barge fires immediately.
  assert.equal(c.offer('take me somewhere else', REPLY), true, '+1 word satisfies effectiveGrowth=1 → fires');
  t += 1000;
  // Confirmer cleared after fire; new arm at 5 words → effectiveGrowth returns to 2.
  assert.equal(
    c.offer('take me somewhere else right now', REPLY), false,
    'after fire+clear, new arm at 5 words (effectiveGrowth=2) — only arms, does not confirm',
  );
});
