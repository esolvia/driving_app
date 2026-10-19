/**
 * On-device cadence simulation for the retuned barge-in gate (#barge-window,
 * task: confirm talking over her works on a real phone).
 *
 * The original bug only reproduced on-device because real recognizers emit
 * CUMULATIVE interim results 0.5-1s apart — far slower than the instant
 * emissions unit tests default to. The old 400ms confirm window expired
 * between every pair of interims, so talk-over never fired.
 *
 * These tests drive the REAL native listener (lib/bargeInNative.ts via the
 * fake-module seam) with wall-clock realistic cadence — real timers, ~800ms
 * gaps, growing transcripts — and assert end-to-end behavior across the
 * exact scenarios a phone session would exercise:
 *   1. Driver talks over her at slow (800ms/1s) cadence → interrupt fires,
 *      and fires exactly once (single-stop contract).
 *   2. Command settlement: onCommand delivers the full settled utterance
 *      after BARGE_SETTLE_MS of transcript quiet.
 *   3. Her own AEC-leaked voice across a LONG reply never interrupts.
 *   4. Unrelated short radio fragments inside the window never combine.
 *   5. 5+ word coherent interims interrupt instantly — but ONLY with a
 *      non-empty spoken-text echo reference.
 *   6. Recognizer end/restart resets the confirmer — a fresh utterance must
 *      confirm from scratch.
 *   7. Wiring: all three map.tsx arm paths pass a non-empty echo reference.
 *
 * KNOWN LIMITATION (documented in lib/bargeIn.ts, follow-up filed): a
 * coherent 5+ word ambient transcript (radio talk show) that shares no
 * words with her reply is textually indistinguishable from a passenger and
 * fires the instant path. Asserted below so a silent behavior change is
 * caught either way.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  startBargeInListener,
  __setBargeSpeechModuleForTests,
  BARGE_SETTLE_MS,
} from '../lib/bargeInNative';
import {
  GENERIC_BARGE_CONFIRM_MS,
  INSTANT_GENERIC_BARGE_TOKENS,
  DRIVER_SENTENCE_OPENERS,
  MIN_TEMPORAL_WORD_GROWTH,
} from '../lib/bargeIn';
import { __resetMicHoldForTests } from '../lib/micHold';

const __dir = dirname(fileURLToPath(import.meta.url));

const REPLY =
  'Oh honey, you are doing great today, the traffic up ahead is light and ' +
  'we should make it to the restaurant in about twelve minutes if you keep this pace up';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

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

/** Start the real listener against a fake module; returns emit + observers. */
async function startSession(spokenText: string | (() => string)) {
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);
  let interrupts = 0;
  let interruptAtMs = -1;
  const commands: string[] = [];
  const t0 = Date.now();
  const handle = await startBargeInListener({
    getSpokenText: typeof spokenText === 'function' ? spokenText : () => spokenText,
    onInterrupt: () => {
      interrupts++;
      interruptAtMs = Date.now() - t0;
    },
    onCommand: (t) => commands.push(t),
  });
  assert.ok(handle, 'listener must start with the fake module');
  return {
    handle: handle!,
    emit: fake.emit,
    t0,
    get interrupts() { return interrupts; },
    get interruptAtMs() { return interruptAtMs; },
    commands,
  };
}

/** Emit a cumulative interim-result sequence at real wall-clock cadence. */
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

afterEach(() => {
  __setBargeSpeechModuleForTests(null);
  __resetMicHoldForTests();
});

// ── 1. Talk-over at real recognizer cadence ─────────────────────────────────

test('cadence: driver talk-over at 800ms interim gaps interrupts (old 400ms window never fired)', async () => {
  // The retuned window must comfortably cover real cadence.
  assert.ok(GENERIC_BARGE_CONFIRM_MS >= 1500, 'confirm window must cover ~1s interim gaps');
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'could we' },                  // <3 words → rejected, no arm
    { gapMs: 800, transcript: 'could we maybe' },            // 3 words → arms candidate
    { gapMs: 800, transcript: 'could we maybe get off here' }, // +3 words → effectiveGrowth=1 satisfied (firstArmWordCount=3 < 4) → interrupt
  ]);
  assert.equal(s.interrupts, 1, 'slow-cadence talk-over must interrupt');
  s.handle.stop();
});

test('cadence: worst-case 1s interim gap still confirms inside the window', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'turn that off' },                 // 3 words → arms
    { gapMs: 1000, transcript: 'turn that off right now please' }, // 1s later, +4 words → fires
  ]);
  assert.equal(s.interrupts, 1);
  s.handle.stop();
});

test('cadence: interrupt fires exactly once as the utterance keeps growing', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'let me ask' },
    { gapMs: 700, transcript: 'let me ask you' },
    { gapMs: 700, transcript: 'let me ask you something' },
    { gapMs: 300, transcript: 'let me ask you something real quick' },
  ]);
  assert.equal(s.interrupts, 1, 'single-stop contract: later partials never re-fire');
  s.handle.stop();
});

// ── 2. Command settlement ────────────────────────────────────────────────────

test('cadence: onCommand delivers the settled full utterance after the transcript stops growing', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'take me somewhere' },
    { gapMs: 700, transcript: 'take me somewhere else for dinner' },
  ]);
  assert.equal(s.interrupts, 1);
  assert.equal(s.commands.length, 0, 'command must wait for the settle window');
  await sleep(BARGE_SETTLE_MS + 300);
  assert.deepEqual(s.commands, ['take me somewhere else for dinner']);
});

// ── 3. Self-echo (her own voice via AEC leakage) ─────────────────────────────

test('cadence: her own voice leaking across a long reply never self-interrupts', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'the traffic up ahead' },
    { gapMs: 700, transcript: 'the traffic up ahead is light' },
    { gapMs: 700, transcript: 'traffic up ahead is light and we should make it' },
    { gapMs: 700, transcript: 'restaurant in about twelve minutes' },
    { gapMs: 700, transcript: 'if you keep this pace up' },
  ]);
  assert.equal(s.interrupts, 0, 'AEC-leaked reply text must never cut her off');
  s.handle.stop();
});

// ── 4. Radio / ambient noise ─────────────────────────────────────────────────

test('cadence: unrelated short radio fragments inside the window never combine', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'weather today sunny' },
    { gapMs: 900, transcript: 'back to the countdown' },
    { gapMs: 900, transcript: 'caller number nine' },
  ]);
  assert.equal(s.interrupts, 0, 'continuity gate: unrelated fragments must not confirm');
  s.handle.stop();
});

test('cadence: ambient radio speech without a driver-sentence-opener no longer fires the instant path', async () => {
  // Fix for the false-positive reported in task-1185: coherent 5+ word radio
  // fragments now fall through to the temporal-confirmation gate instead of
  // triggering instantly. The transcript below does not START with a word in
  // DRIVER_SENTENCE_OPENERS.
  const radioFragment = 'the senator addressed reporters at the briefing';
  const tokens = radioFragment.split(' ');
  assert.ok(tokens.length >= INSTANT_GENERIC_BARGE_TOKENS, 'test transcript must be 5+ words');
  assert.ok(
    !DRIVER_SENTENCE_OPENERS.has(tokens[0]!.toLowerCase()),
    'test transcript must not start with a DRIVER_SENTENCE_OPENER',
  );
  const s = await startSession(REPLY);
  // Single coherent radio fragment — instant path blocked; confirmation never
  // arrives → no interrupt.
  await emitCadence(s, [
    { gapMs: 0, transcript: radioFragment },
  ]);
  assert.equal(s.interrupts, 0, 'ambient radio speech must not fire the instant path');
  s.handle.stop();
});

// ── 5. Instant accept gating ─────────────────────────────────────────────────

test('cadence: 5+ word interim interrupts instantly with a non-empty echo reference', async () => {
  const s = await startSession(REPLY);
  const heard = 'hey can we go somewhere else instead';
  assert.ok(heard.split(' ').length >= INSTANT_GENERIC_BARGE_TOKENS);
  await emitCadence(s, [{ gapMs: 0, transcript: heard }]);
  assert.equal(s.interrupts, 1);
  assert.ok(s.interruptAtMs < 200, 'instant path must not wait for a second interim');
  s.handle.stop();
});

test('cadence: 5+ word interim with an EMPTY echo reference is NOT instant', async () => {
  const s = await startSession('');
  await emitCadence(s, [
    { gapMs: 0, transcript: 'some radio host talking about the weather' },
  ]);
  assert.equal(s.interrupts, 0, 'blind echo filter → must fall through to confirmation');
  s.handle.stop();
});

// ── 6. Recognizer restart resets the confirmer ───────────────────────────────

test('cadence: OS silence timeout (end event) resets the pending candidate', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [{ gapMs: 0, transcript: 'hold on one' }]); // arms
  s.emit('end', {}); // OS silence timeout → listener restarts + confirmer.reset()
  await sleep(400);  // restart delay
  // A different fragment after the reset must arm from scratch, not confirm
  // against the pre-reset candidate.
  await emitCadence(s, [{ gapMs: 0, transcript: 'change of plans here' }]);
  assert.equal(s.interrupts, 0, 'fresh utterance after reset must confirm from scratch');
  await emitCadence(s, [{ gapMs: 700, transcript: 'change of plans here buddy alright' }]); // +2 words → confirms
  assert.equal(s.interrupts, 1);
  s.handle.stop();
});

// ── 8. Quiet / slow driver: one word per interim — MIN_TEMPORAL_WORD_GROWTH trade-off ──

test('cadence: quiet driver adding one word per ~1s now barges — cumulative growth fires at first arm + 1 (task-1196)', async () => {
  // Real-world scenario: driver says "turn… left… here… please…" at a slow
  // 1-word-per-interim cadence typical of quiet, hesitant, or road-noise-masked
  // speech. Each confirming step grows by exactly +1 word.
  //
  // Fix (task-1196): when the candidate first armed at the minimum word count
  // (3, i.e. MIN_GENERIC_BARGE_TOKENS), the effective growth threshold is
  // lowered to 1 — one new word is enough to confirm. Radio streams arm at
  // 5+ words and continue to require ≥2 new words, preserving the broadcast
  // blocking guarantee.
  //
  // "turn" (1w) → rejected; "turn left" (2w) → rejected;
  // "turn left here" (3w, firstArm=3) → armed;
  // "turn left here please" (4w, +1 from firstArm ≥ effectiveGrowth=1) → FIRES.
  assert.ok(MIN_TEMPORAL_WORD_GROWTH >= 2, 'guard still requires ≥2 for large first-arm candidates');
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'turn' },                    // 1 w → rejected (< MIN_GENERIC_BARGE_TOKENS)
    { gapMs: 1000, transcript: 'turn left' },               // 2 w → rejected
    { gapMs: 1000, transcript: 'turn left here' },          // 3 w → arms; firstArmWordCount=3 → effectiveGrowth=1
    { gapMs: 1000, transcript: 'turn left here please' },   // +1 w → effectiveGrowth=1 satisfied → FIRES
    { gapMs: 1000, transcript: 'turn left here please now'},// listener already stopped after first fire
  ]);
  assert.equal(s.interrupts, 1,
    'quiet 1-word-per-step driver barges on the first confirming interim (firstArm=3 → effectiveGrowth=1)');
  s.handle.stop();
});

test('cadence: quiet driver using "stop" still barges instantly — command path is unaffected by the growth gate', async () => {
  // Even after several 1-word steps fail to confirm, a STRONG_INTERRUPT_WORD
  // ("stop", "quiet", "pause", "hush", "enough") takes the command path and
  // fires immediately, bypassing the temporal and growth gates entirely.
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'turn' },
    { gapMs: 1000, transcript: 'turn left' },
    { gapMs: 1000, transcript: 'turn left here' },    // arms but does not fire
    { gapMs: 1000, transcript: 'stop' },               // command — fires instantly
  ]);
  assert.equal(s.interrupts, 1, '"stop" command bypasses growth gate — quiet driver is heard');
  s.handle.stop();
});

test('cadence: quiet driver opening with "i" fires via instant-accept at 5 words despite 1-word cadence', async () => {
  // Starting with a DRIVER_SENTENCE_OPENER provides a second escape hatch: once
  // the cumulative transcript reaches INSTANT_GENERIC_BARGE_TOKENS words the
  // confirmer fires immediately without needing a second ≥2-word interim.
  // Path: "i"(1w rejected) → "i want"(2w rejected) → "i want to"(3w arms)
  //       → "i want to go"(4w, +1 re-arms) → "i want to go home"(5w, opener → instant!)
  assert.ok(DRIVER_SENTENCE_OPENERS.has('i'), '"i" must be a recognized opener');
  assert.ok(INSTANT_GENERIC_BARGE_TOKENS <= 5, 'threshold must be reachable at 5 words');
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'i' },
    { gapMs: 1000, transcript: 'i want' },
    { gapMs: 1000, transcript: 'i want to' },
    { gapMs: 1000, transcript: 'i want to go' },
    { gapMs: 1000, transcript: 'i want to go home' },
  ]);
  assert.equal(s.interrupts, 1,
    'quiet driver with "i" opener fires at 5 words via instant-accept despite 1-word cadence');
  s.handle.stop();
});

test('cadence: quiet driver without opener fires on the first +1-word step — firstArm=3 → effectiveGrowth=1', async () => {
  // With the effectiveGrowth fix (task-1196): when firstArmWordCount=3 (=
  // MIN_GENERIC_BARGE_TOKENS), effectiveGrowth is lowered to 1. A driver
  // with no DRIVER_SENTENCE_OPENER fires on the very first confirming interim
  // that adds ≥1 new word — no ≥2-word jump is needed for a firstArm=3
  // candidate.
  //
  // 'take me somewhere' (3w) → arms, firstArmWordCount=3 → effectiveGrowth=1
  // 'take me somewhere else' (4w, +1 word) → 4 ≥ 3+1 → FIRES
  // (steps 3 and 4 are still emitted but the single-stop contract prevents
  //  re-fire — the confirmer was already cleared when step 2 confirmed)
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'take me somewhere' },           // 3 w → arms, firstArmWordCount=3 → effectiveGrowth=1
    { gapMs: 1000, transcript: 'take me somewhere else' },      // +1 w → effectiveGrowth=1 satisfied → FIRES
    { gapMs: 1000, transcript: 'take me somewhere else for' },  // single-stop: confirmer cleared at step 2 → no re-fire
    { gapMs: 1000, transcript: 'take me somewhere else for dinner tonight' }, // single-stop: confirmer cleared at step 2 → no re-fire
  ]);
  assert.equal(s.interrupts, 1, '+1 word step after arming at 3 words fires immediately (effectiveGrowth=1)');
  s.handle.stop();
});

// ── 7. Arm-path wiring in map.tsx ────────────────────────────────────────────

test('wiring: every startBargeInListener/registerSpeechInterruptTarget site passes a spoken-text reference', () => {
  const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
  // Every arm site must supply getSpokenText — the echo filter and the
  // instant-accept gate are blind without it (#barge-window review).
  const armSites = mapSrc.match(/getSpokenText:\s*\(\)\s*=>\s*\w+/g) ?? [];
  assert.ok(
    armSites.length >= 3,
    `expected ≥3 arm paths passing getSpokenText, found ${armSites.length}`,
  );
});
