/**
 * Build-29 barge-in regression tests (#barge-in, task-1227):
 * the quiet-slow-speaker fix (task-1196) shipped in 1.0.50 (build 29).
 *
 * On-device report: talk-over did not work when the driver spoke quietly or
 * one word at a time.  Two root causes were fixed in build 29:
 *
 *   1. effectiveGrowth=1 for 3-word first-arm candidates: a driver who says
 *      three words, then adds one more, now barges in — the old gate required
 *      ≥2 new words and silently re-armed instead of firing.
 *
 *   2. GENERIC_BARGE_CONFIRM_MS widened from 400 ms to 2 000 ms: real iOS
 *      recognizers deliver interims 0.5-1 s apart; the 400 ms window expired
 *      between EVERY pair of interims, so talk-over was effectively impossible
 *      regardless of volume.
 *
 * These tests pin the two specific scenarios the on-device re-test exercises:
 *
 *   A. Normal-volume interrupt mid-sentence: driver speaks naturally (3+
 *      words, growing transcript at real cadence) → companion STOPS and
 *      the driver's utterance is delivered via onCommand (new turn taken).
 *
 *   B. Quiet-volume interrupt: driver adds one word per ~1 s interim →
 *      companion STOPS on the first confirming step and the new turn is taken.
 *
 * Each scenario also asserts the full "takes the new turn" contract:
 *   - onInterrupt fires exactly once (single-stop)
 *   - onCommand fires once with the settled utterance text
 *   - micHold is released after the command fires
 *
 * Voice-log guard: the source-level "barge-in listening (talk-over armed)"
 * log entry is verified to exist so that a shared voice log from a failing
 * device session will either show the line (recognizer started) or prove its
 * absence (recognizer never started, a different layer failed).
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
  MIN_TEMPORAL_WORD_GROWTH,
  INSTANT_GENERIC_BARGE_TOKENS,
} from '../lib/bargeIn';
import { micHeld, __resetMicHoldForTests } from '../lib/micHold';
import {
  getVoiceDebugEvents,
  _resetVoiceDebugForTest,
} from '../lib/voiceDebug';

const __dir = dirname(fileURLToPath(import.meta.url));

// ─── helpers ─────────────────────────────────────────────────────────────────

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

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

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

/** Companion reply used throughout — realistic length so the echo filter has
 *  something to work with, but lexically distinct from the driver sentences. */
const REPLY =
  'Listen, the traffic up ahead clears after the next two lights — ' +
  'you are going to be fine, just stay in this lane and keep your speed steady';

afterEach(() => {
  __setBargeSpeechModuleForTests(null);
  __resetMicHoldForTests();
  _resetVoiceDebugForTest();
});

// ─── Gate constants: build-29 values must hold ───────────────────────────────

test('build-29 regression: GENERIC_BARGE_CONFIRM_MS is ≥1500 (widened from 400ms)', () => {
  // The original 400ms window expired between every real-phone interim pair
  // (0.5-1s apart), making talk-over effectively impossible on-device.
  assert.ok(
    GENERIC_BARGE_CONFIRM_MS >= 1500,
    `confirm window must be ≥1500ms to cover real interim cadence; got ${GENERIC_BARGE_CONFIRM_MS}ms`,
  );
});

test('build-29 regression: MIN_TEMPORAL_WORD_GROWTH is 2 (radio-blocking gate preserved)', () => {
  // Kept at 2 for first-arm candidates ≥ 4 words so broadcast radio growing
  // 1 word per tick cannot confirm; lowered to 1 only for 3-word first arms.
  assert.ok(
    MIN_TEMPORAL_WORD_GROWTH >= 2,
    `large-candidate growth gate must be ≥2; got ${MIN_TEMPORAL_WORD_GROWTH}`,
  );
});

test('build-29 regression: INSTANT_GENERIC_BARGE_TOKENS is ≤5 (opener shortcut reachable)', () => {
  // Drivers opening with "I" or "hey" must be able to hit the instant-accept
  // path within the first handful of words — not 10.
  assert.ok(
    INSTANT_GENERIC_BARGE_TOKENS <= 5,
    `instant-accept token count must be ≤5; got ${INSTANT_GENERIC_BARGE_TOKENS}`,
  );
});

// ─── Scenario A: normal-volume interrupt, new turn taken ─────────────────────

test('build-29 / normal volume: driver interrupts mid-sentence and companion stops (onInterrupt fires)', async () => {
  const s = await startSession(REPLY);
  // Natural driver cadence: short first fragment → growing follow-up.
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'actually hang on' },              // 3 w → arms
    { gapMs: 800,  transcript: 'actually hang on a second' },    // +2 w → FIRES
  ]);
  assert.equal(s.interrupts, 1, 'companion must stop on the first confirming interim');
  s.handle.stop();
});

test('build-29 / normal volume: new turn is taken — onCommand fires with the driver utterance', async () => {
  const s = await startSession(REPLY);
  // 3-word first arm (effectiveGrowth=1) → +2 words on the confirming result
  // → fires; then settle window delivers the full utterance via onCommand.
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'take me somewhere' },
    { gapMs: 800,  transcript: 'take me somewhere else tonight' },
  ]);
  assert.equal(s.interrupts, 1, 'interrupt accepted');
  // onCommand fires after the settle window with the driver's full utterance.
  await sleep(BARGE_SETTLE_MS + 300);
  assert.equal(s.commands.length, 1, 'new turn must be taken (onCommand must fire)');
  assert.equal(
    s.commands[0],
    'take me somewhere else tonight',
    'onCommand must carry the settled driver utterance',
  );
});

test('build-29 / normal volume: single-stop contract — onInterrupt fires exactly once even as transcript grows', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'no wait stop' },             // command → instant
    { gapMs: 300,  transcript: 'no wait stop that thought' },// still growing
    { gapMs: 300,  transcript: 'no wait stop that thought actually' },
  ]);
  assert.equal(s.interrupts, 1, 'onInterrupt must fire exactly once despite continued growth');
  s.handle.stop();
});

test('build-29 / normal volume: mic hold is released after the new turn is delivered', async () => {
  const s = await startSession(REPLY);
  // 3-word first arm → effectiveGrowth=1 → +2 words on confirming result fires.
  await emitCadence(s, [
    { gapMs: 0,   transcript: 'rethink this route' },
    { gapMs: 700, transcript: 'rethink this route completely now' },
  ]);
  assert.equal(s.interrupts, 1);
  await sleep(BARGE_SETTLE_MS + 300);
  assert.equal(s.commands.length, 1, 'new turn must have fired');
  assert.equal(micHeld(), false, 'mic hold must be released after the new turn is delivered');
});

test('build-29 / normal volume: driver using "i" opener fires instantly — no second interim needed', async () => {
  const s = await startSession(REPLY);
  // 5+ words starting with "i" → instant-accept path (no confirm wait).
  await emitCadence(s, [
    { gapMs: 0, transcript: 'i want to go home instead' },
  ]);
  assert.equal(s.interrupts, 1, '"i" opener at 5+ words must fire instantly');
  s.handle.stop();
});

test('build-29 / normal volume: "stop" command fires even mid-sentence in her reply', async () => {
  // STRONG_INTERRUPT_WORD "stop" bypasses the echo filter — must always work.
  const s = await startSession(REPLY + ' stop this and start that');
  await emitCadence(s, [{ gapMs: 600, transcript: 'stop' }]);
  assert.equal(s.interrupts, 1, '"stop" must interrupt even when it appears in her reply');
  s.handle.stop();
});

// ─── Scenario B: quiet-volume interrupt (1 word per ~1s), new turn taken ─────

test('build-29 / quiet volume: 1-word-per-step driver barges on the first confirming interim (effectiveGrowth=1)', async () => {
  // Root-cause scenario: "turn" → "turn left" → "turn left here" (arms, firstArm=3)
  // → "turn left here please" (+1 word → effectiveGrowth=1 satisfied → FIRES).
  // The OLD gate needed +2 new words and silently re-armed on every +1 step.
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'turn' },               // 1 w → rejected
    { gapMs: 1000, transcript: 'turn left' },           // 2 w → rejected
    { gapMs: 1000, transcript: 'turn left here' },      // 3 w → arms (firstArm=3 → effectiveGrowth=1)
    { gapMs: 1000, transcript: 'turn left here please'},// +1 w → FIRES
  ]);
  assert.equal(s.interrupts, 1,
    'quiet driver (1 word per step) must barge in on the first confirming interim after a 3-word arm');
});

test('build-29 / quiet volume: new turn is taken after quiet-driver barge', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'exit here' },          // 2 w → rejected
    { gapMs: 1000, transcript: 'exit here now' },      // 3 w → arms
    { gapMs: 1000, transcript: 'exit here now please'},// +1 w → fires
  ]);
  assert.equal(s.interrupts, 1);
  await sleep(BARGE_SETTLE_MS + 300);
  assert.equal(s.commands.length, 1, 'new turn must be taken after a quiet-driver interrupt');
  assert.ok(
    s.commands[0]!.includes('exit here now'),
    'onCommand must carry the driver utterance',
  );
});

test('build-29 / quiet volume: mic hold is released after quiet-driver new turn', async () => {
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'wait a second' },
    { gapMs: 1000, transcript: 'wait a second please'},
  ]);
  assert.equal(s.interrupts, 1);
  await sleep(BARGE_SETTLE_MS + 300);
  assert.equal(micHeld(), false, 'mic hold must be released after quiet-driver new turn delivery');
});

test('build-29 / quiet volume: "stop" bypasses the growth gate — fires instantly for quiet drivers', async () => {
  // A quiet driver who can't get two words out at once can always say "stop".
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'turn' },
    { gapMs: 1000, transcript: 'turn left' },
    { gapMs: 1000, transcript: 'turn left here' }, // would arm but not fire yet
    { gapMs: 1000, transcript: 'stop' },            // command path — bypasses growth gate
  ]);
  assert.equal(s.interrupts, 1, '"stop" must interrupt immediately via command path for quiet drivers');
  s.handle.stop();
});

test('build-29 / quiet volume: worst-case 1s interim gap still barges inside the widened confirm window', async () => {
  // 1-second gap between the arm and the confirming interim — the OLD 400ms
  // window would expire here; the 2000ms window introduced in build 29 covers it.
  assert.ok(1000 < GENERIC_BARGE_CONFIRM_MS,
    'a 1s interim gap must fit inside the confirm window');
  const s = await startSession(REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'go another route' },          // 3 w → arms
    { gapMs: 1000, transcript: 'go another route instead' }, // +1 w → effectiveGrowth=1 → FIRES
  ]);
  assert.equal(s.interrupts, 1,
    'worst-case 1s inter-interim gap must still confirm inside the widened window');
  s.handle.stop();
});

test('build-29 / quiet volume: echo-guarded self-sound never cuts off even at quiet-driver cadence', async () => {
  // Quiet recognizers also transcribe the companion's own voice — that path
  // must still be rejected regardless of cadence.
  const LOUD_REPLY = 'the traffic clears after the next two lights stay steady';
  const s = await startSession(LOUD_REPLY);
  await emitCadence(s, [
    { gapMs: 0,    transcript: 'the traffic' },
    { gapMs: 1000, transcript: 'the traffic clears' },
    { gapMs: 1000, transcript: 'the traffic clears after' },   // all echo of LOUD_REPLY
    { gapMs: 1000, transcript: 'the traffic clears after the next two lights' },
  ]);
  assert.equal(s.interrupts, 0, 'echo of her own reply must never cut her off at any cadence');
  s.handle.stop();
});

// ─── Voice-log guard: on-device diagnostics ──────────────────────────────────

test('voice log: "barge-in listening (talk-over armed)" line exists in bargeInNative.ts', () => {
  // On a failing device the SHARE VOICE LOG button reveals whether this line
  // appears.  Its ABSENCE proves the recognizer never started — a different
  // layer (permissions, audio session, module load) failed before barge-in.
  // Its PRESENCE narrows the bug to the decision logic or the player stop.
  const src = readFileSync(join(__dir, '../lib/bargeInNative.ts'), 'utf8');
  assert.ok(
    src.includes('barge-in listening (talk-over armed)'),
    'bargeInNative.ts must log "barge-in listening (talk-over armed)" on successful start ' +
    '— absence in a shared voice log means the recognizer never started on-device',
  );
});

test('voice log: "barge-in accepted" line exists for interrupt confirmation', () => {
  // A shared log showing "barge-in accepted" proves the decision logic fired
  // but the stop side-effect failed.  Absence after "listening" means the
  // transcript never passed the echo filter or growth gate.
  const src = readFileSync(join(__dir, '../lib/bargeInNative.ts'), 'utf8');
  assert.ok(
    src.includes('barge-in accepted'),
    'bargeInNative.ts must log "barge-in accepted" when an interrupt is confirmed',
  );
});

test('voice log: "barge-in command" line exists for new-turn handoff', () => {
  // A log showing "barge-in command" proves onCommand was delivered.
  const src = readFileSync(join(__dir, '../lib/bargeInNative.ts'), 'utf8');
  assert.ok(
    src.includes('barge-in command'),
    'bargeInNative.ts must log "barge-in command" when the new turn is handed off via onCommand',
  );
});

test('voice log: all three barge-in diagnostic lines are present (start → accepted → command)', () => {
  // Belt-and-suspenders: all three together form the expected on-device log
  // trace for a successful barge-in.  Any gap narrows the failure point.
  const src = readFileSync(join(__dir, '../lib/bargeInNative.ts'), 'utf8');
  const lines = [
    'barge-in listening (talk-over armed)',
    'barge-in accepted',
    'barge-in command',
  ] as const;
  for (const line of lines) {
    assert.ok(src.includes(line), `voice log must contain: "${line}"`);
  }
});

// ─── Scenario C: Android final-result-only devices (task-1234) ───────────────
//
// Some Android devices (older hardware, aggressive battery management) deliver
// results ONLY as isFinal:true — no interim results are ever emitted.
// The temporal confirmer arms on the first generic result but waits for a
// second growing result to fire; on final-only devices that second result
// never arrives, so the confirmer silently swallows the interruption.
//
// Fix: when isFinal:true and the confirmer returned false, re-classify the
// transcript and accept any 'generic' or 'command' result (i.e. anything that
// passes classifyBarge, not 'reject').

test('android final-only: single isFinal generic result (5+ words) fires onInterrupt', async () => {
  // Root-cause scenario: device emits one result with isFinal:true; the
  // temporal confirmer arms but can never confirm — the old code silently
  // dropped this interrupt.
  const s = await startSession(REPLY);
  s.emit('result', {
    isFinal: true,
    results: [{ transcript: 'take me home a different way' }], // 6 words, not echo
  });
  assert.equal(
    s.interrupts,
    1,
    'a single isFinal generic result must interrupt on final-result-only Android devices',
  );
  s.handle.stop();
});

test('android final-only: single isFinal generic result fires onCommand after settle', async () => {
  const s = await startSession(REPLY);
  s.emit('result', {
    isFinal: true,
    results: [{ transcript: 'take me home a different way' }],
  });
  assert.equal(s.interrupts, 1, 'interrupt accepted');
  // isFinal skips the settle timer — fireCommand() is called directly.
  await sleep(50);
  assert.equal(s.commands.length, 1, 'onCommand must fire for a final-only result');
  assert.equal(
    s.commands[0],
    'take me home a different way',
    'onCommand must carry the driver utterance from the final result',
  );
});

test('android final-only: single isFinal "stop" command fires after the grace window', async () => {
  // Commands must still work on final-only devices — just not within BARGE_GRACE_MS.
  // Wait 600ms (> 500ms grace) so the grace gate has expired, then emit isFinal stop.
  const s = await startSession(REPLY);
  await sleep(600); // past BARGE_GRACE_MS (500ms)
  s.emit('result', {
    isFinal: true,
    results: [{ transcript: 'stop' }],
  });
  assert.equal(s.interrupts, 1, '"stop" command must fire as isFinal after the grace window expires');
  s.handle.stop();
});

test('android final-only: isFinal strong command inside grace window is NOT accepted (grace preserved)', async () => {
  // The 500ms grace window blocks strong commands (stop, quiet, pause…) right
  // after playback starts to prevent notification chimes from cutting off speech.
  // The final-only rescue path must NOT override this — it only rescues 'generic'
  // results. Emitting isFinal "stop" immediately (within grace) must be rejected.
  const s = await startSession(REPLY);
  // No sleep — emit immediately, well within BARGE_GRACE_MS (500ms).
  s.emit('result', {
    isFinal: true,
    results: [{ transcript: 'stop' }],
  });
  assert.equal(
    s.interrupts,
    0,
    'isFinal strong command inside BARGE_GRACE_MS must not interrupt — grace window must be preserved',
  );
  s.handle.stop();
});

test('android final-only: single isFinal echo result is still rejected', async () => {
  // The echo filter must still run even on final-only results — the device's
  // AEC may leak the companion's own voice as the sole recognition output.
  const LOUD_REPLY = 'the traffic clears after the next two lights stay steady';
  const s = await startSession(LOUD_REPLY);
  s.emit('result', {
    isFinal: true,
    results: [{ transcript: 'the traffic clears after the next two lights' }],
  });
  assert.equal(
    s.interrupts,
    0,
    'echo of companion speech must be rejected even on final-only isFinal results',
  );
  s.handle.stop();
});

test('android final-only: single isFinal weak result (1 non-command word) is rejected', async () => {
  // Road noise / stray syllables that produce a single non-command word must
  // never interrupt even when delivered as isFinal.
  const s = await startSession(REPLY);
  s.emit('result', {
    isFinal: true,
    results: [{ transcript: 'yeah' }],
  });
  assert.equal(
    s.interrupts,
    0,
    'a single non-command word must not interrupt even as a final-only result',
  );
  s.handle.stop();
});

test('android final-only: mic hold is released after final-only barge delivers the command', async () => {
  const s = await startSession(REPLY);
  s.emit('result', {
    isFinal: true,
    results: [{ transcript: 'could you reroute me around the highway' }],
  });
  assert.equal(s.interrupts, 1);
  await sleep(50);
  assert.equal(s.commands.length, 1, 'onCommand must have fired');
  assert.equal(micHeld(), false, 'mic hold must be released after final-only command delivery');
});

test('android final-only: single isFinal result with 3-word generic speech fires (past noise floor)', async () => {
  // 3 words is the MIN_GENERIC_BARGE_TOKENS floor — genuine driver short
  // utterances like "exit here now" must work even on final-only devices.
  const s = await startSession(REPLY);
  s.emit('result', {
    isFinal: true,
    results: [{ transcript: 'exit here now' }],
  });
  assert.equal(
    s.interrupts,
    1,
    'a 3-word isFinal generic result must interrupt on final-result-only devices',
  );
  s.handle.stop();
});

// ─── Voice-log guard: final-only path diagnostic ─────────────────────────────

test('voice log: "barge-in final-only accept" line exists in bargeInNative.ts', () => {
  // On a final-result-only Android device this log entry proves the rescue
  // path fired.  Its absence in a shared log (combined with "barge-in listening")
  // means the result was classified as 'reject' — echo filter or token count.
  const src = readFileSync(join(__dir, '../lib/bargeInNative.ts'), 'utf8');
  assert.ok(
    src.includes('barge-in final-only accept'),
    'bargeInNative.ts must log "barge-in final-only accept" when the final-only rescue path fires ' +
    '— absence in a shared voice log from a final-result-only Android device narrows the failure point',
  );
});

test('android final-only: single generic result emits the rescue diagnostic log', async () => {
  // Source presence alone cannot prove the rescue branch is reachable. This
  // exercises the exact final-only path with one result, then checks the
  // voice-log buffer that the app shares for on-device diagnosis.
  const s = await startSession(REPLY);
  s.emit('result', {
    isFinal: true,
    results: [{ transcript: 'take me home a different way' }],
  });

  const lines = getVoiceDebugEvents().map((event) => event.line);
  assert.ok(
    lines.some((line) => line.includes('barge-in final-only accept')),
    'a single final-only generic result must emit the rescue diagnostic log',
  );
});
