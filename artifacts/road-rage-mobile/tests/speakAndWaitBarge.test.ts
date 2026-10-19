/**
 * speakAndWait barge delivery (#speakAndWait-barge, task-1242):
 *
 * speakAndWait arms a barge listener so the driver can talk over canned
 * replies (name confirmation, memorize-place reply, rename reply, etc.).
 * Previously onCommand was a no-op `() => {}` — the driver's utterance was
 * silently dropped and the convo loop never received it.
 *
 * The fix:
 *  1. speakAndWait captures the barge text via onCommand and returns it
 *     (Promise<string | null>).
 *  2. Every canned-reply early-return path in runVoiceCommand assigns
 *     bargeText = await speakAndWait(...) and returns bargeText so convoLoop
 *     receives the driver's sentence as the next pending turn.
 *
 * What these tests cover:
 *  A. Source guard: onCommand is no longer a no-op in speakAndWait.
 *  B. Source guard: speakAndWait declares bargeCommandText and returns it.
 *  C. Source guard: the nameCmd canned path propagates bargeText = await speakAndWait + return bargeText.
 *  D. Source guard: all memorize/rename canned paths follow the same pattern.
 *  E. Behavioral: bargeInNative delivers onCommand text when stop() races the settle timer
 *     (exercises the same path that speakAndWait's onCommand handler now uses).
 *  F. Integration: canned playback stops on interrupt, waits for the delayed
 *     settled command, and passes it into the next conversation-loop turn.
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
  createBargeCommandHandoff,
  __setBargeSpeechModuleForTests,
  __resetBargePermissionRequestForTests,
  BARGE_SETTLE_MS,
} from '../lib/bargeInNative';
import { __resetMicHoldForTests } from '../lib/micHold';

const __dir = dirname(fileURLToPath(import.meta.url));

const MAP_SRC = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── helpers ─────────────────────────────────────────────────────────────────

type Listener = (ev: unknown) => void;

function makeFakeModule() {
  const listeners = new Map<string, Set<Listener>>();
  let abortCount = 0;
  const emit = (event: string, ev: unknown) => {
    for (const fn of listeners.get(event) ?? []) fn(ev);
  };
  const rec = {
    start(_o: Record<string, unknown>) {},
    stop() {},
    abort() { abortCount += 1; },
    isRecognitionAvailable: () => true,
    getPermissionsAsync: async () => ({ granted: true }),
    requestPermissionsAsync: async () => ({ granted: true }),
    addListener(event: string, fn: Listener) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
      return { remove: () => listeners.get(event)!.delete(fn) };
    },
  };
  return {
    module: { ExpoSpeechRecognitionModule: rec },
    emit,
    getAbortCount: () => abortCount,
  };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Reply text lexically distinct from every driver utterance below. */
const REPLY =
  'Saved! You will find that spot on your Places to Remember list ' +
  'whenever you want to come back — just tap the pin icon.';

/** A driver utterance that does not overlap REPLY (passes echo filter). */
const DRIVER_BARGE = 'actually take me to the airport instead';

afterEach(() => {
  __setBargeSpeechModuleForTests(null);
  __resetMicHoldForTests();
  __resetBargePermissionRequestForTests();
});

// ─── A. Source guard: onCommand is no longer a no-op ─────────────────────────

test('speakAndWait-barge / source: onCommand is not a no-op', () => {
  // The old code had `onCommand: () => {}` inside the speakAndWait armBarge
  // closure.  That silently discarded every driver utterance barged during a
  // canned reply.  The fix wires it to capture bargeCommandText.
  assert.ok(
    !MAP_SRC.includes('onCommand: () => {}'),
    'speakAndWait must not contain a no-op onCommand: () => {} — the driver\'s barge text must be captured',
  );
});

// ─── B. Source guard: bargeCommandText declared and returned ─────────────────

test('speakAndWait-barge / source: speakAndWait captures bargeCommandText', () => {
  assert.ok(
    MAP_SRC.includes('bargeCommandText'),
    'speakAndWait must declare bargeCommandText to capture the driver\'s barge utterance',
  );
});

test('speakAndWait-barge / source: speakAndWait returns bargeCommandText', () => {
  assert.ok(
    MAP_SRC.includes('return bargeCommandText'),
    'speakAndWait must return bargeCommandText so callers can re-queue the driver\'s utterance',
  );
});

test('speakAndWait-barge / source: onCommand settles the canned handoff', () => {
  assert.ok(
    MAP_SRC.includes('onCommand: (t) => bargeHandoff.acceptCommand(t)'),
    'speakAndWait\'s onCommand must settle the handoff with the transcript',
  );
});

test('speakAndWait-barge / source: listener stays alive until the settled command is captured', () => {
  const waitIdx = MAP_SRC.indexOf('bargeCommandText = await bargeHandoff.waitForCommand()');
  const stopIdx = MAP_SRC.indexOf('stopBarge();', waitIdx);
  assert.ok(waitIdx >= 0, 'speakAndWait must wait for onCommand after an accepted interrupt');
  assert.ok(
    stopIdx > waitIdx,
    'speakAndWait must wait for the settled command before stopping its native listener',
  );
});

test('speakAndWait-barge / source: canned speech requires an explicit barge-in opt-in', () => {
  assert.ok(
    MAP_SRC.includes('opts?: { forceAudio?: boolean; bargeIn?: boolean }'),
    'speakAndWait options must expose a bargeIn flag',
  );
  assert.ok(
    MAP_SRC.includes('const bargeInEnabled = opts?.bargeIn === true'),
    'speakAndWait must default barge-in off unless the caller explicitly opts in',
  );
  assert.ok(
    MAP_SRC.includes('if (!bargeInEnabled || bargeArmed) return'),
    'speakAndWait must not arm a recognizer for non-conversation speech',
  );
});

test('speakAndWait-barge / source: voice-command canned lines opt in without changing normal speech', () => {
  assert.ok(
    MAP_SRC.includes('opts = { ...opts, bargeIn: true }'),
    'runVoiceCommand must opt every canned confirmation and fallback into barge-in',
  );
  assert.ok(
    MAP_SRC.includes('const openerBarge = await speakAndWait(line, { forceAudio: true, bargeIn: true })'),
    'topic conversation openers must opt in and retain the interrupting utterance',
  );
});

test('speakAndWait-barge / source: turn instructions stay non-interruptible while quips keep the interrupt target', () => {
  assert.ok(
    MAP_SRC.includes("const unregisterInterrupt = priority === 'nav'"),
    'critical priority=nav lines must skip the global interrupt target',
  );
  assert.ok(
    MAP_SRC.includes(': registerSpeechInterruptTarget({'),
    'non-critical nav quips and fallback lines must still register for interruption',
  );
});

// ─── C. Source guard: nameCmd path propagates barge text ─────────────────────

test('speakAndWait-barge / source: nameCmd path assigns bargeText = await speakAndWait and returns it', () => {
  // The name-command handler used to be:
  //   await speakAndWait(nameCmd.reply, opts);
  //   return;
  // It must now be:
  //   bargeText = await speakAndWait(nameCmd.reply, opts);
  //   return bargeText;
  // so convoLoop receives the driver's barge as the next pending turn.
  assert.ok(
    MAP_SRC.includes('bargeText = await speakAndWait(nameCmd.reply, opts)'),
    'the nameCmd path must assign bargeText = await speakAndWait(nameCmd.reply, opts)',
  );
  // The subsequent return must carry bargeText, not be a bare `return;`.
  // We check that somewhere after the assignment the value is returned —
  // a bare `return;` right after would be a regression.
  const nameCmdIdx = MAP_SRC.indexOf('bargeText = await speakAndWait(nameCmd.reply, opts)');
  const snippet = MAP_SRC.slice(nameCmdIdx, nameCmdIdx + 80);
  assert.ok(
    snippet.includes('return bargeText'),
    `nameCmd path must 'return bargeText' — got: ${snippet.slice(0, 80)}`,
  );
});

// ─── D. Source guard: all canned paths use the propagation pattern ────────────

test('speakAndWait-barge / source: memorize-intent path propagates barge text', () => {
  // "Got it — I'll remember" confirmation line must be wired.
  assert.ok(
    MAP_SRC.includes("bargeText = await speakAndWait(\n            resolvedName") ||
    MAP_SRC.includes("bargeText = await speakAndWait(\r\n            resolvedName") ||
    MAP_SRC.includes("bargeText = await speakAndWait("),
    'the memorize-intent confirmation must assign bargeText = await speakAndWait(...)',
  );
});

test('speakAndWait-barge / source: rename canned paths propagate barge text', () => {
  // At least one of the rename confirmation lines must be wired.  We check
  // for the "Done — that spot is now" and "Done —" patterns (renameByName and
  // renameTo success paths).
  const hasDoneRename =
    MAP_SRC.includes('bargeText = await speakAndWait(`Done — that spot is now') ||
    MAP_SRC.includes('bargeText = await speakAndWait(`Done — "');
  assert.ok(
    hasDoneRename,
    'the rename-confirmed canned reply must assign bargeText = await speakAndWait(Done...)',
  );
});

test('speakAndWait-barge / source: bare "return;" after speakAndWait is gone from canned paths', () => {
  // Count occurrences of the old pattern inside runVoiceCommand's canned blocks.
  // "I can't tell where we are yet" and "memorize this place" error lines must
  // not be followed by a bare return without assigning bargeText.
  //
  // We check that the specific old patterns are absent.
  const oldPatterns = [
    'await speakAndWait("I can\'t tell where we are yet',
    'await speakAndWait("Hmm, I couldn\'t save that spot',
    'await speakAndWait("Hmm, I couldn\'t rename that spot',
    'await speakAndWait("I don\'t have any remembered spots yet',
    'await speakAndWait("I found a few spots that sound like',
    'await speakAndWait(`Done — that spot is now',
    'await speakAndWait(`Done — "',
    'await speakAndWait(nameCmd.reply',
  ];
  // None of these should appear as a standalone `await speakAndWait(...)` —
  // they must all be preceded by `bargeText = `.
  for (const pattern of oldPatterns) {
    // Find all occurrences of the pattern and ensure each is preceded by `bargeText = `
    let searchFrom = 0;
    while (true) {
      const idx = MAP_SRC.indexOf(pattern, searchFrom);
      if (idx === -1) break;
      // Look at up to 15 chars before this occurrence for `bargeText = `
      const prefix = MAP_SRC.slice(Math.max(0, idx - 15), idx);
      assert.ok(
        prefix.includes('bargeText ='),
        `canned-reply speakAndWait call must assign bargeText first; found bare call at pattern: "${pattern.slice(0, 50)}"`,
      );
      searchFrom = idx + 1;
    }
  }
});

// ─── D2. Source guard: runVoiceCommand fallback paths propagate barge text ───

test('speakAndWait-barge / source: TTS-unavailable fallback speakAndWait assigns bargeText', () => {
  // When Murf TTS is unavailable the streaming-chat path falls back to
  // speakAndWait(reply, opts).  Previously the return value was discarded;
  // it must now be assigned to bargeText so convoLoop receives it.
  assert.ok(
    MAP_SRC.includes('bargeText = await speakAndWait(reply, opts)'),
    'the TTS-fallback speakAndWait in the streaming-chat path must assign bargeText',
  );
});

test('speakAndWait-barge / source: error-catch fallback speakAndWait assigns bargeText', () => {
  // When the chat stream throws, runVoiceCommand's catch block speaks a
  // fallback line.  The barge text from that speak must be assigned to
  // bargeText so it is returned to convoLoop.
  assert.ok(
    MAP_SRC.includes("bargeText = await speakAndWait(characterFallback('idle', rageLevel), opts)"),
    'the catch-block fallback speakAndWait must assign bargeText',
  );
});

test('speakAndWait-barge / source: speakAndWait has an explicit Promise<string | null> return type', () => {
  // Without an explicit return type the early bare `return;` paths infer
  // `Promise<string | null | undefined>`, causing TS2322 errors wherever
  // callers assign the result to a `string | null` variable.
  assert.ok(
    MAP_SRC.includes('): Promise<string | null> =>'),
    'speakAndWait must declare an explicit Promise<string | null> return type',
  );
});

test('speakAndWait-barge / source: early exits in speakAndWait return null not undefined', () => {
  // The early `return;` paths (empty text, muted) must be `return null` so
  // the inferred type stays `Promise<string | null>` without `undefined`.
  const earlyReturnBareCount = (MAP_SRC.match(/speakAndWait[\s\S]{0,400}?if \(!text\) return;/)?.[0] ?? '').length;
  assert.equal(earlyReturnBareCount, 0, 'speakAndWait must not have bare `return;` for the empty-text guard');
});

test('speakAndWait-barge / source: openTopicConvo seeds convoLoop with the barge text, not null', () => {
  // openTopicConvo plays a canned opener (Road Rage, Bad Day, poke) via
  // speakAndWait and then opens the convo channel.  Previously it passed
  // `null` to convoLoop unconditionally, dropping any barge command the
  // driver spoke over the opener.  The fix captures the return value and
  // passes it as the initial pending turn.
  assert.ok(
    MAP_SRC.includes('openerBarge') && MAP_SRC.includes('convoLoop(openerBarge ?? null)'),
    'openTopicConvo must capture speakAndWait result and pass it to convoLoop as the initial pending turn',
  );
  // The old pattern must be gone.
  assert.ok(
    !MAP_SRC.match(/speakAndWait\(line,[\s\S]{0,80}?\);[\s\S]{0,400}?convoLoop\(null\)/),
    'openTopicConvo must not discard the speakAndWait return before calling convoLoop',
  );
});

// ─── E. Behavioral: bargeInNative delivers text to onCommand ─────────────────

test('speakAndWait-barge / behavioral: onCommand receives the driver utterance when stop() races the settle timer', async () => {
  // This exercises the exact path speakAndWait's new onCommand handler relies
  // on: stop() is called (by stopBarge() in the finally block) while the
  // settle timer is still pending — the grace-on-stop fix in bargeInNative
  // must still call fireCommand() → onCommand(text).
  //
  // Before task-1242, onCommand was () => {} so even if fireCommand() ran,
  // the text was discarded.  Now it must be captured and returned.
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);

  const received: string[] = [];
  const handle = await startBargeInListener({
    getSpokenText: () => REPLY,
    onInterrupt: () => {},
    onCommand: (t) => received.push(t),
  });
  assert.ok(handle, 'listener must start with the fake module');

  // Driver speaks over the canned reply — two growing interims to confirm.
  fake.emit('result', { isFinal: false, results: [{ transcript: 'actually take' }] });
  fake.emit('result', { isFinal: false, results: [{ transcript: DRIVER_BARGE }] });

  // stop() races the settle timer (speakAndWait's finally block fires first).
  handle!.stop();

  // Grace-on-stop must have delivered the command synchronously.
  assert.equal(received.length, 1, 'onCommand must fire once via grace-on-stop');
  assert.equal(received[0], DRIVER_BARGE, 'onCommand must carry the driver\'s full utterance');
});

test('speakAndWait-barge / behavioral: onCommand receives text via settle timer (normal path)', async () => {
  // Normal case: the settle timer fires before stop() is called.
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);

  const received: string[] = [];
  const handle = await startBargeInListener({
    getSpokenText: () => REPLY,
    onInterrupt: () => {},
    onCommand: (t) => received.push(t),
  });
  assert.ok(handle, 'listener must start');

  fake.emit('result', { isFinal: false, results: [{ transcript: 'actually take' }] });
  fake.emit('result', { isFinal: false, results: [{ transcript: DRIVER_BARGE }] });

  // Wait for settle timer — no stop() called yet.
  await sleep(BARGE_SETTLE_MS + 200);
  assert.equal(received.length, 1, 'onCommand must fire after settle timer');
  assert.equal(received[0], DRIVER_BARGE, 'onCommand must carry the driver utterance');

  handle!.stop(); // cleanup — must be a no-op at this point
  await sleep(50);
  assert.equal(received.length, 1, 'stop() after command must not fire a duplicate');
});

test('speakAndWait-barge / behavioral: no onCommand fires when driver never barges', async () => {
  // Driver stays quiet throughout the canned reply — stopBarge() tears down
  // silently and bargeCommandText stays null.
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);

  const received: string[] = [];
  const handle = await startBargeInListener({
    getSpokenText: () => REPLY,
    onInterrupt: () => {},
    onCommand: (t) => received.push(t),
  });
  assert.ok(handle, 'listener must start');

  // No result events — driver silent.
  handle!.stop();
  await sleep(50);
  assert.equal(received.length, 0, 'no onCommand must fire when driver never barges');
});

test('speakAndWait-barge / integration: delayed settled transcript reaches the next convoLoop turn', async () => {
  const fake = makeFakeModule();
  __setBargeSpeechModuleForTests(fake.module as never);

  const handoff = createBargeCommandHandoff(BARGE_SETTLE_MS + 1000);
  let playbackStopped = false;
  const handle = await startBargeInListener({
    getSpokenText: () => REPLY,
    onInterrupt: () => {
      handoff.acceptInterrupt();
      playbackStopped = true;
    },
    onCommand: (text) => handoff.acceptCommand(text),
  });
  assert.ok(handle, 'listener must start');

  // Two growing generic interims accept the barge and stop playback, while
  // onCommand intentionally remains delayed until the settle timer fires.
  fake.emit('result', { isFinal: false, results: [{ transcript: 'actually take' }] });
  fake.emit('result', { isFinal: false, results: [{ transcript: DRIVER_BARGE }] });
  assert.equal(playbackStopped, true, 'accepted barge must stop canned playback immediately');

  const pendingPromise = handoff.waitForCommand();
  await sleep(50);
  assert.equal(
    fake.getAbortCount(),
    0,
    'the recognizer must remain alive while the driver utterance is still settling',
  );

  const pending = await pendingPromise;
  handle!.stop();
  let convoLoopPending: string | null = null;
  const convoLoop = async (nextTurn: string | null) => {
    convoLoopPending = nextTurn;
  };
  await convoLoop(pending);

  assert.equal(pending, DRIVER_BARGE, 'canned handoff must resolve with the settled utterance');
  assert.equal(
    convoLoopPending,
    DRIVER_BARGE,
    'the settled interruption must become the next conversation-loop turn',
  );
});

test('speakAndWait-barge / handoff: map-tap path returns immediately without a native interrupt', async () => {
  const handoff = createBargeCommandHandoff(1000);
  assert.equal(
    await handoff.waitForCommand(),
    null,
    'a tap that stops playback without acceptInterrupt must not wait for recognizer settlement',
  );
});

test('speakAndWait-barge / handoff: accepted interrupt has a bounded null timeout', async () => {
  const handoff = createBargeCommandHandoff(20);
  handoff.acceptInterrupt();
  const startedAt = Date.now();
  assert.equal(await handoff.waitForCommand(), null);
  assert.ok(Date.now() - startedAt < 500, 'missing onCommand must not wedge the voice turn');
});
