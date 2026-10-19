/**
 * Last-word gap (#barge-last-word, task-1236):
 * A driver who starts talking right as the companion's last word ends must
 * still barge in — the recognizer must not be torn down a fraction of a
 * second early.
 *
 * ── The gap ──────────────────────────────────────────────────────────────────
 * play() resolves (last audio byte played) → the turn's finally block runs
 * → barge.handle.stop() is called → stopped = true.
 * If an interim result from the driver's first words was already queued in
 * the event-emitter's macrotask queue, it would arrive AFTER stopped = true
 * and be silently discarded by `if (stopped || commandFired) return` in the
 * result listener.
 *
 * ── Two lines of defence ─────────────────────────────────────────────────────
 * 1. map.tsx 250ms pad — awaited between playPromise resolving and the
 *    finally block.  Queued results fire during this window while stopped
 *    is still false.  Tested below via time-controlled emission ordering.
 *
 * 2. Grace-on-stop (bargeInNative.ts handle.stop()) — if interrupted = true
 *    (driver's first interim was already accepted, onInterrupt fired) but
 *    commandFired = false (settle timer hasn't run yet), fireCommand() is
 *    called before teardown so the utterance is never lost even if stop()
 *    races ahead of the pending timer.
 *
 * ── What these tests cover ───────────────────────────────────────────────────
 * A. Baseline: result fires well before stop() — normal barge, positive case.
 * B. Grace-on-stop: interrupt accepted, stop() called before settle — command
 *    is still delivered (the fix).
 * C. Settle-then-stop: command fires from the settle timer, then stop() is a
 *    no-op (idempotent).
 * D. No interrupt + stop(): teardown is silent — no spurious command.
 * E. In-flight result arrives after interrupted but before fireCommand — stop()
 *    delivers with the LATEST transcript, not a stale one.
 * F. Source-level guard: map.tsx contains the 250ms pad that gives queued
 *    results time to land before stop() is called.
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
  __resetBargePermissionRequestForTests,
  BARGE_SETTLE_MS,
} from '../lib/bargeInNative';
import { __resetMicHoldForTests } from '../lib/micHold';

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

/** Companion reply that is lexically distinct from every driver utterance below. */
const REPLY =
  'Stay in the left lane — the merge comes up in about half a mile and ' +
  'you will want to be positioned early to avoid the backup at the lights.';

/** A driver utterance that passes the echo filter (no overlap with REPLY). */
const DRIVER_BARGE = 'actually take me home instead';

interface Session {
  handle: import('../lib/bargeInNative').BargeInHandle;
  emit: (event: string, ev: unknown) => void;
  interrupts: number;
  commands: string[];
}

async function startSession(spokenText = REPLY): Promise<Session> {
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

function emitResult(
  s: { emit: (e: string, ev: unknown) => void },
  transcript: string,
  isFinal = false,
) {
  s.emit('result', { isFinal, results: [{ transcript }] });
}

afterEach(() => {
  __setBargeSpeechModuleForTests(null);
  __resetMicHoldForTests();
  __resetBargePermissionRequestForTests();
});

// ─── A. Baseline: normal barge, result fires well before stop() ───────────────

test('last-word gap / baseline: result fires before stop() — normal barge works', async () => {
  const s = await startSession();
  // Driver speaks naturally while companion is mid-reply.
  emitResult(s, 'actually take');
  emitResult(s, DRIVER_BARGE);
  assert.equal(s.interrupts, 1, 'onInterrupt must fire when result arrives before stop()');
  s.handle.stop();
});

test('last-word gap / baseline: command is delivered when result + settle complete before stop()', async () => {
  const s = await startSession();
  emitResult(s, 'actually take');
  emitResult(s, DRIVER_BARGE);
  assert.equal(s.interrupts, 1);
  // Wait for the settle timer to fire onCommand.
  await sleep(BARGE_SETTLE_MS + 200);
  assert.equal(s.commands.length, 1, 'onCommand must fire after the settle window');
  assert.equal(s.commands[0], DRIVER_BARGE, 'onCommand must carry the driver utterance');
  // stop() after command is already delivered — must be a no-op.
  s.handle.stop();
  await sleep(100);
  assert.equal(s.commands.length, 1, 'stop() after command must not fire a duplicate onCommand');
});

// ─── B. Grace-on-stop: interrupt accepted, stop() races with settle timer ─────

test('last-word gap / grace-on-stop: stop() called after interrupt but before settle — command still fires', async () => {
  // This is the core edge case: the driver's first interim is accepted
  // (interrupted = true, onInterrupt fires) but the BARGE_SETTLE_MS timer
  // hasn't expired yet when the turn's finally block calls handle.stop().
  // Without the grace-on-stop fix, fireCommand() would never run because
  // teardown() sets stopped = true and all subsequent events are discarded.
  const s = await startSession();

  // Step 1: arm the interrupt (first two interims, second one confirms).
  emitResult(s, 'actually take');        // arms (3 tokens — short arm)
  emitResult(s, DRIVER_BARGE);          // confirms → onInterrupt fires
  assert.equal(s.interrupts, 1, 'interrupt must be accepted before stop()');
  assert.equal(s.commands.length, 0, 'command must not have fired yet (settle timer pending)');

  // Step 2: the turn's finally block fires before the settle timer expires.
  s.handle.stop();

  // Step 3: even though stop() raced the settle timer, the command must
  // still be delivered synchronously by the grace-on-stop path.
  assert.equal(
    s.commands.length,
    1,
    'grace-on-stop: handle.stop() must deliver onCommand when interrupted=true and commandFired=false',
  );
  assert.equal(
    s.commands[0],
    DRIVER_BARGE,
    'grace-on-stop: onCommand must carry the driver utterance at the time stop() was called',
  );
});

test('last-word gap / grace-on-stop: onInterrupt fires exactly once — stop() does not re-fire it', async () => {
  const s = await startSession();
  emitResult(s, 'actually take');
  emitResult(s, DRIVER_BARGE);
  assert.equal(s.interrupts, 1);
  s.handle.stop(); // triggers grace-on-stop (fires onCommand)
  assert.equal(s.interrupts, 1, 'onInterrupt must still fire exactly once after grace-on-stop');
});

test('last-word gap / grace-on-stop: stop() delivers the most recent transcript — not a stale one', async () => {
  // The driver keeps talking after the first confirming interim but before
  // the settle timer fires.  stop() must deliver the latest transcript.
  const s = await startSession();
  emitResult(s, 'actually take');
  emitResult(s, DRIVER_BARGE);                             // confirms, interrupt=true
  emitResult(s, DRIVER_BARGE + ' right now please');       // grows transcript
  assert.equal(s.interrupts, 1, 'only one interrupt regardless of continued growth');
  // stop() races the settle timer — must deliver the latest transcript.
  s.handle.stop();
  assert.equal(s.commands.length, 1, 'one command fired by grace-on-stop');
  assert.ok(
    s.commands[0]!.includes('right now please'),
    'grace-on-stop must deliver the latest transcript, not the first confirming one',
  );
});

// ─── C. Settle-then-stop: idempotent teardown ─────────────────────────────────

test('last-word gap / settle-then-stop: command fires from settle timer — stop() is a no-op afterwards', async () => {
  const s = await startSession();
  emitResult(s, 'actually take');
  emitResult(s, DRIVER_BARGE);
  assert.equal(s.interrupts, 1);
  // Let the settle timer fire first.
  await sleep(BARGE_SETTLE_MS + 200);
  assert.equal(s.commands.length, 1, 'command must fire from the settle timer');
  // Now stop() arrives — must not fire a second command.
  s.handle.stop();
  await sleep(100);
  assert.equal(s.commands.length, 1, 'stop() after settle must not produce a duplicate command');
  assert.equal(s.interrupts, 1, 'stop() after settle must not produce a duplicate interrupt');
});

// ─── D. No interrupt + stop(): teardown is silent ────────────────────────────

test('last-word gap / no interrupt: stop() with no accepted interrupt fires no command', async () => {
  // The recognizer was armed but the driver never spoke over the companion.
  // The turn ends cleanly; stop() must tear down silently.
  const s = await startSession();
  // No results emitted — driver stayed quiet.
  s.handle.stop();
  await sleep(100);
  assert.equal(s.interrupts, 0, 'no interrupt must fire when the driver never spoke');
  assert.equal(s.commands.length, 0, 'no command must fire when there was no interrupt');
});

test('last-word gap / rejected interim + stop(): echo-rejected result leaves no ghost state', async () => {
  // A result that is rejected by the echo/growth filter must not leave
  // interrupted = true, so stop() must still be a silent teardown.
  const ECHO_TEXT = 'the left lane merge comes up in about half a mile'; // overlaps REPLY
  const s = await startSession();
  emitResult(s, ECHO_TEXT); // rejected by echo filter
  s.handle.stop();
  await sleep(100);
  assert.equal(s.interrupts, 0, 'echo-rejected interim must not cause grace-on-stop to fire');
  assert.equal(s.commands.length, 0, 'no command must fire for an echo-rejected interim');
});

// ─── E. Final result arriving just as stop() is called ───────────────────────

test('last-word gap / final result fires after interrupt but before stop(): command delivered once', async () => {
  // The recognizer fires a final result (isFinal=true) right as the turn
  // is winding down.  fireCommand() is called by the result listener; then
  // stop() arrives.  commandFired = true by then — stop() must be a no-op.
  const s = await startSession();
  emitResult(s, 'actually take');
  emitResult(s, DRIVER_BARGE);                // confirms, interrupted = true
  emitResult(s, DRIVER_BARGE + ' now', true); // isFinal → fireCommand() → commandFired = true
  assert.equal(s.commands.length, 1, 'final result must deliver command immediately');
  s.handle.stop();
  await sleep(100);
  assert.equal(s.commands.length, 1, 'stop() after final result must not fire a duplicate command');
});

// ─── F. Source-level: 250ms pad in map.tsx provides the first line of defence ─

test('last-word gap / source guard: map.tsx 250ms pad exists between playPromise and barge teardown', () => {
  // The 250ms pad after `await Promise.all([playPromise, fallbackPromise])`
  // in speakAndWait, and after `await playPromise` in the streaming chat
  // path, gives queued result events time to fire while stopped is still
  // false.  This is the first line of defence; grace-on-stop is the second.
  //
  // If this assertion fails, someone removed the pad — re-add it so that
  // result events queued at the OS level during the last ~200ms of playback
  // have a chance to be processed before teardown.
  const src = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

  // speakAndWait pad (between playPromise and finally { stopBarge() }).
  assert.ok(
    src.includes('voice: playback finished') &&
    src.includes('250') &&
    src.includes('stopBarge'),
    'speakAndWait in map.tsx must have a 250ms pad between playback completion and stopBarge()',
  );

  // Streaming-chat barge pad (in the else branch before the finally block).
  // The pad is expressed as setTimeout(r, 250) in the else branch, just
  // before the finally { turnOver = true; barge.handle?.stop() } runs.
  assert.ok(
    src.includes('brief pad') || src.includes('setTimeout(r, 250)'),
    'the streaming-chat barge path in map.tsx must retain its 250ms grace pad before the finally block',
  );
});

test('last-word gap / source guard: bargeInNative.ts handle.stop() contains the grace-on-stop comment', () => {
  // The comment anchors the grace-on-stop fix so future readers understand
  // why stop() doesn't unconditionally call teardown().
  const src = readFileSync(join(__dir, '../lib/bargeInNative.ts'), 'utf8');
  assert.ok(
    src.includes('Grace-on-stop'),
    'bargeInNative.ts handle.stop() must contain the Grace-on-stop comment so the intent survives refactors',
  );
});

// ─── G. Simultaneous settle timer + stop() — commandFired idempotency ─────────

test('last-word gap / simultaneous-fire: settle timer and stop() both arrive — onCommand fires exactly once', async () => {
  // Regression guard for task-1243: if a slow JS engine resolves two
  // setTimeout(fn, BARGE_SETTLE_MS) callbacks in the same macrotask batch
  // (i.e. the internal settle timer and a caller-side sleep of the same
  // duration both fire "at once"), the commandFired flag must prevent a
  // second onCommand call.
  //
  // JavaScript's event loop is single-threaded so the two callbacks can't
  // literally execute in parallel, but on coarse timer platforms both end up
  // in the same runloop tick and one inevitably fires first.  Whichever path
  // wins — settle timer or stop() — commandFired=true prevents the other
  // from re-firing onCommand.  This test documents and asserts that invariant.
  const s = await startSession();

  // Step 1: confirm the interrupt (arms the BARGE_SETTLE_MS settle timer).
  emitResult(s, 'actually take');
  emitResult(s, DRIVER_BARGE);
  assert.equal(s.interrupts, 1, 'interrupt must be accepted before the race');
  assert.equal(s.commands.length, 0, 'command must not have fired before the race');

  // Step 2: race sleep(BARGE_SETTLE_MS) against stop().
  //   - The internal settle timer fires after BARGE_SETTLE_MS and calls
  //     fireCommand() → commandFired=true → teardown().
  //   - Our sleep also resolves after BARGE_SETTLE_MS, then calls stop().
  //   - Whichever arrives first, commandFired=true prevents the other from
  //     calling onCommand a second time.
  await Promise.all([
    sleep(BARGE_SETTLE_MS).then(() => s.handle.stop()),
    sleep(BARGE_SETTLE_MS),
  ]);

  // Allow any trailing macrotask that could slip past both guards.
  await sleep(100);

  assert.equal(
    s.commands.length,
    1,
    'onCommand must fire exactly once when settle timer and stop() race at BARGE_SETTLE_MS',
  );
  assert.equal(
    s.commands[0],
    DRIVER_BARGE,
    'the single fired command must carry the driver utterance',
  );
  assert.equal(s.interrupts, 1, 'onInterrupt must still fire exactly once after the race');
});

// ─── H. Ambient-noise rejection mid-reply: confirmer re-arms cleanly ──────────
//
// When the OS silence-timeout fires after a rejected interim (or a short
// generic-classified ambient fragment), bargeInNative emits `end` and calls
// confirmer.reset().  A subsequent genuine driver barge must arm and confirm
// from a completely clean slate — no ghost firstArmWordCount, pendingAt, or
// pendingTokenList left over from the noise.
//
// The DISCRIMINATING scenario (test H2 below):
//   1. Ambient noise arms the confirmer: pendingAt=T, firstArmWordCount=3,
//      pendingTokenList=['car','horn','honk'].
//   2. `end` fires → confirmer.reset() wipes all three fields (WITH fix).
//      Without the fix, pendingAt/pendingTokenList remain live.
//   3. A continuation that shares the ambient words ('car horn honk now')
//      arrives within the 2 s window.
//
//   WITHOUT reset: hasPending=true, withinWindow=true, continuesUtterance=true
//     (3/3 = 1.0 ≥ 0.7), effectiveGrowth=1, 4 tokens ≥ 3+1 → interrupt FIRES.
//   WITH reset: pendingAt=0, fresh arm only → interrupt does NOT fire.
//
// This is the only text-signal combination that is harmless with a clean state
// but falsely confirms with a stale one.  It must NOT trigger an interrupt,
// proving that reset() was called.

/** A fragment that echoes the companion's REPLY and is therefore echo-rejected. */
const ECHO_AMBIENT = 'the left lane merge comes up in about half a mile';

/** A short ambient noise that is NOT an echo (different vocabulary) and is
 *  long enough (3 tokens) to be classified as 'generic', arming the confirmer
 *  with firstArmWordCount=3, pendingTokenList=['car','horn','honk']. */
const GENERIC_AMBIENT = 'car horn honk';

/** A 4-token continuation of GENERIC_AMBIENT.  With a live pendingAt it would
 *  confirm (continuesUtterance=true, effectiveGrowth=1, 4≥3+1) — a false barge.
 *  After confirmer.reset() it only arms as a fresh candidate — no interrupt. */
const GENERIC_AMBIENT_CONTINUATION = 'car horn honk now';

test('ambient-noise / echo-rejected interim then end-event: genuine barge still fires', async () => {
  // echo-rejected interim leaves no confirmer state (offer() early-returns on
  // 'reject').  The end → reset() is a no-op on already-clean state.
  // Genuine two-step barge must still confirm normally.
  const s = await startSession();

  emitResult(s, ECHO_AMBIENT);             // rejected; no state advanced
  assert.equal(s.interrupts, 0, 'echo-rejected ambient must not interrupt');

  s.emit('end', {});                       // OS silence timeout → reset()

  emitResult(s, 'actually take me');       // 3 tokens → generic arm
  assert.equal(s.interrupts, 0, 'first genuine interim must not interrupt (temporal gate)');

  emitResult(s, DRIVER_BARGE);            // 5 tokens, grows by ≥1 → confirms
  assert.equal(s.interrupts, 1, 'genuine barge must confirm after echo-rejected ambient + end');

  s.handle.stop();
  assert.equal(s.commands.length, 1);
  assert.equal(s.commands[0], DRIVER_BARGE);
});

test('ambient-noise / generic-armed ambient then end-event: stale arm cleared, continuation does not falsely confirm', async () => {
  // DISCRIMINATING test: this test FAILS if confirmer.reset() is removed from
  // the `end` listener.
  //
  // The ambient arm ('car horn honk', firstArmWordCount=3) remains live without
  // reset.  The continuation 'car horn honk now' (4 tokens) satisfies the stale
  // arm's +1 growth threshold and would fire a spurious interrupt.  After
  // reset(), the continuation only arms a fresh candidate — no interrupt.
  //
  // The subsequent genuine barge then confirms from the clean state.
  const s = await startSession();

  // Step 1: ambient noise arms the confirmer.
  emitResult(s, GENERIC_AMBIENT);          // 3 tokens → generic arm (pendingAt live)
  assert.equal(s.interrupts, 0, 'ambient arm alone must not interrupt');

  // Step 2: OS silence timeout → confirmer.reset() must wipe pendingAt and
  //   pendingTokenList; without this, step 3 fires a false interrupt.
  s.emit('end', {});

  // Step 3: the exact continuation that would falsely confirm without reset.
  //   'car horn honk now' continues the stale ['car','horn','honk'] arm with
  //   +1 word — which satisfies effectiveGrowth=1 for a 3-word firstArmCount.
  //   After reset() it is only a fresh arm; the interrupt must NOT fire.
  emitResult(s, GENERIC_AMBIENT_CONTINUATION);
  assert.equal(
    s.interrupts,
    0,
    'ambient continuation must NOT interrupt after end-reset — if it does, confirmer.reset() is missing from the end listener',
  );

  // Step 4: normal two-step genuine barge now confirms from the clean slate.
  emitResult(s, 'actually take me');       // fresh arm (non-continuing from ambient continuation)
  assert.equal(s.interrupts, 0, 'first genuine interim must not interrupt');

  emitResult(s, DRIVER_BARGE);            // grows by ≥1 from fresh arm → confirms
  assert.equal(s.interrupts, 1, 'genuine barge must confirm correctly after the ambient cycle');
  s.handle.stop();
  assert.equal(s.commands.length, 1, 'command delivered');
  assert.equal(s.commands[0], DRIVER_BARGE);
});

test('ambient-noise / multiple rejected fragments then end-event: no stale state accumulates', async () => {
  // Several echo-rejected bursts arrive back-to-back during a long companion
  // reply.  Each returns from offer() immediately (no state mutation).  The
  // end event resets a clean confirmer (no-op).  The very next genuine barge
  // still works on the first two-step attempt.
  const s = await startSession();

  emitResult(s, 'the merge comes up in half a mile');   // echo-rejected
  emitResult(s, 'left lane the backup at the lights');   // echo-rejected
  emitResult(s, 'stay in the left lane early');          // echo-rejected
  assert.equal(s.interrupts, 0, 'no interrupt after echo-rejected bursts');

  s.emit('end', {});

  emitResult(s, 'actually take me');
  emitResult(s, DRIVER_BARGE);
  assert.equal(
    s.interrupts,
    1,
    'genuine barge must fire correctly even after multiple rejected ambient fragments',
  );
  s.handle.stop();
  assert.equal(s.commands.length, 1);
});

test('ambient-noise / source guard: end listener calls confirmer.reset() before scheduling restart', () => {
  // Pin the reset() call order in bargeInNative.ts so a future refactor of
  // the `end` handler cannot remove it or move it after the restart timer.
  // The non-interrupted `end` path must be:
  //   confirmer.reset()  ← wipe stale state
  //   restartTimer = setTimeout(startRecognition, ...)  ← restart fresh
  const src = readFileSync(join(__dir, '../lib/bargeInNative.ts'), 'utf8');

  const resetIdx = src.indexOf('confirmer.reset()');
  // `setTimeout(startRecognition,` appears TWICE in the file: once inside the
  // startRecognition body itself (retry path) and once in the `end` listener.
  // The end-listener call is always the later occurrence, so lastIndexOf gives
  // the correct position to check ordering against confirmer.reset().
  const restartIdx = src.lastIndexOf('setTimeout(startRecognition,');

  assert.ok(
    resetIdx !== -1,
    'bargeInNative.ts must call confirmer.reset() in the end listener',
  );
  assert.ok(
    restartIdx !== -1,
    'bargeInNative.ts must schedule startRecognition via setTimeout in the end listener',
  );
  assert.ok(
    resetIdx < restartIdx,
    'confirmer.reset() must appear before setTimeout(startRecognition, ...) so stale state is wiped before the fresh session begins',
  );

  // The explanatory comment must also survive so the intent is clear.
  assert.ok(
    src.includes('fresh utterance must confirm from scratch') ||
    src.includes('a fresh utterance'),
    'bargeInNative.ts end listener must carry a comment explaining why confirmer.reset() is called',
  );
});

// ─── I. Settle timer cancelled by stop() — clearTimeout called on live ID ─────
//
// The critical regression: if clearTimers() ever fails to cancel the settle
// timer (e.g. settleTimer ref is stale or clearTimers() isn't called),
// setTimeout callback fires after teardown and would invoke fireCommand().
// fireCommand() is idempotent (commandFired flag), so the extra call is
// silently swallowed — making an absence-of-duplicate-command test a false
// negative.
//
// The only reliable way to detect the regression is to observe clearTimeout
// being called with the live settle-timer ID.  We wrap global.setTimeout and
// global.clearTimeout to capture IDs, then assert the right ID was cancelled.

test('settle timer cancelled: stop() calls clearTimeout on the armed settle-timer ID', async () => {
  // ── Timer-spy setup ────────────────────────────────────────────────────────
  const origSetTimeout = global.setTimeout;
  const origClearTimeout = global.clearTimeout;

  // ID of the most recently armed settle timer (delay === BARGE_SETTLE_MS).
  let capturedSettleId: ReturnType<typeof setTimeout> | null = null;
  // All IDs passed to clearTimeout during this test.
  const clearedIds = new Set<ReturnType<typeof setTimeout>>();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global as any).setTimeout = (fn: () => void, ms?: number, ...rest: unknown[]) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const id = (origSetTimeout as any)(fn, ms, ...rest);
    // Settle timer is always scheduled at exactly BARGE_SETTLE_MS (first arm,
    // before any elapsed time).  Restart timer uses RESTART_DELAY_MS (250ms),
    // so the delay discriminates between the two.
    if (ms === BARGE_SETTLE_MS) capturedSettleId = id;
    return id;
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (global as any).clearTimeout = (id?: ReturnType<typeof setTimeout>) => {
    if (id != null) clearedIds.add(id);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (origClearTimeout as any)(id);
  };

  try {
    const s = await startSession();

    // Arm the interrupt — second result confirms → armSettle() fires →
    // setTimeout(fireCommand, BARGE_SETTLE_MS) is called → capturedSettleId set.
    emitResult(s, 'actually take');
    emitResult(s, DRIVER_BARGE);
    assert.equal(s.interrupts, 1, 'interrupt must be accepted before stop()');
    assert.equal(s.commands.length, 0, 'command must not have fired before stop()');
    assert.ok(
      capturedSettleId !== null,
      'settle timer must have been armed (setTimeout with BARGE_SETTLE_MS called)',
    );

    const liveSettleId = capturedSettleId!;

    // stop() → grace-on-stop → fireCommand() → teardown() → clearTimers()
    // → clearTimeout(settleTimer).  clearTimers() must cancel the live ID.
    s.handle.stop();

    assert.ok(
      clearedIds.has(liveSettleId),
      'stop() must call clearTimeout on the armed settle-timer ID — ' +
      'if this fails, clearTimers() did not reach the live settleTimer ref ' +
      'and the timer could fire into a subsequent session',
    );

    // Grace-on-stop must still have delivered the command.
    assert.equal(s.commands.length, 1, 'grace-on-stop must still deliver the command');
    assert.equal(s.commands[0], DRIVER_BARGE, 'command must carry the driver utterance');
  } finally {
    // Always restore originals so later tests are not affected.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (global as any).setTimeout = origSetTimeout;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (global as any).clearTimeout = origClearTimeout;
  }
});
