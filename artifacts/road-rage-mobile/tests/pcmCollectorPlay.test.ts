/**
 * Unit tests for PcmCollector.play() timing guarantees (Task 328 / #18 fix).
 *
 * Verifies:
 *   1. play() resolves 'done' on the didJustFinish event — not prematurely
 *   2. On web, an 80ms post-finish delay fires before resolve (browser tail-samples fix)
 *   3. The safety-net setTimeout fires 'done' when the event never arrives
 *   4. On web the safety-net floor is max(300, estimatedMs) + 500
 *   5. 'interrupted' is returned when AppState goes to background mid-playback
 *   6. Once resolved, duplicate event/timeout calls are no-ops (idempotent)
 *   7. Source-level: speakAndWait in map.tsx awaits collector.play() before
 *      the 250ms microphone-pad setTimeout — so the mic never opens early
 *
 * Because PcmCollector.play() depends on expo-av (a native module), we mirror
 * its exact promise/callback logic as a pure PlaybackSimulator class.  The
 * simulator includes the web vs native branch so the platform-specific 80ms
 * post-finish pad is testable without any native bindings.
 *
 * Source-level string assertions validate that the production code hasn't
 * drifted away from the shape the simulator models.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const audioSrc = readFileSync(join(__dir, '../lib/audio.ts'), 'utf8');
const mapSrc   = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ─── Source-level wiring assertions ──────────────────────────────────────────
// These fail immediately when the production code drifts, so a regression
// cannot silently pass the pure-logic tests below.

test('audio.ts resolves on didJustFinish — not on a hardcoded timer', () => {
  assert.ok(
    audioSrc.includes('status.didJustFinish'),
    'PcmCollector.play() must check status.didJustFinish in its playback callback',
  );
});

test('audio.ts calls setOnPlaybackStatusUpdate to hook the real playback event', () => {
  assert.ok(
    audioSrc.includes('setOnPlaybackStatusUpdate'),
    'PcmCollector.play() must use setOnPlaybackStatusUpdate to receive didJustFinish',
  );
});

test('audio.ts adds an 80ms web post-finish delay before releasing the mic', () => {
  assert.ok(
    audioSrc.includes('setTimeout(() => finish(\'done\'), 80)'),
    'on web, PcmCollector.play() must delay finish() by 80ms after didJustFinish so browser tail-samples complete',
  );
});

test('audio.ts calls finish done directly on native (no 80ms delay)', () => {
  // The else branch after the web setTimeout must call finish('done') directly
  assert.ok(
    audioSrc.includes("} else {\n            finish('done');\n          }"),
    'on native, PcmCollector.play() must call finish(\'done\') directly without the 80ms web delay',
  );
});

test('audio.ts computes safetyNetMs with a web floor of max(300, estimatedMs) + 500', () => {
  assert.ok(
    audioSrc.includes('Math.max(300, estimatedMs) + 500'),
    'web safety-net must be Math.max(300, estimatedMs) + 500 to protect very short clips',
  );
});

test('audio.ts computes safetyNetMs as estimatedMs + 500 on native', () => {
  assert.ok(
    audioSrc.includes('estimatedMs + 500'),
    'native safety-net must be estimatedMs + 500',
  );
});

test('audio.ts uses safetyNetMs as the setTimeout argument', () => {
  assert.ok(
    audioSrc.includes('setTimeout(() => finish(\'done\'), safetyNetMs)'),
    'safety-net setTimeout must use the computed safetyNetMs variable',
  );
});

test('audio.ts guards against duplicate resolution with a resolved flag', () => {
  assert.ok(
    audioSrc.includes('if (resolved) return;'),
    'finish() must guard with a resolved flag so duplicate events are ignored',
  );
});

test('audio.ts clears the safety-net timeout when finish fires first', () => {
  assert.ok(
    audioSrc.includes('if (timeoutId !== null) clearTimeout(timeoutId);'),
    'finish() must cancel the safety-net timer so it cannot fire after the event resolves',
  );
});

test('audio.ts listens for AppState background to resolve interrupted', () => {
  assert.ok(
    audioSrc.includes("nextState === 'background'"),
    'PcmCollector.play() must watch for AppState background and resolve interrupted',
  );
});

test('audio.ts removes the AppState listener inside finish()', () => {
  assert.ok(
    audioSrc.includes('appStateSub?.remove();'),
    'finish() must call appStateSub?.remove() so the listener is cleaned up after each clip',
  );
});

test('audio.ts removes the AppState listener INSIDE the finish() body (Task 519)', () => {
  // The remove() call must live inside finish() itself — not in some later
  // cleanup path — so EVERY resolution path (didJustFinish, safety-net
  // timeout, barge-in stop, background interrupt) tears the listener down.
  // A leaked listener could resolve a FUTURE play() as 'interrupted' when
  // the phone locks during the next trip's clip.
  const finishStart = audioSrc.indexOf("const finish = (outcome: 'done' | 'interrupted') => {");
  assert.ok(finishStart !== -1, 'audio.ts must declare finish(outcome) inside play/playNow');
  // finish() ends at the resolve(outcome) line followed by its closing brace.
  const finishEnd = audioSrc.indexOf('resolve(outcome);', finishStart);
  assert.ok(finishEnd !== -1, 'finish() must end by resolving the playback promise');
  const finishBody = audioSrc.slice(finishStart, finishEnd);
  assert.ok(
    finishBody.includes('appStateSub?.remove();'),
    'appStateSub?.remove() must appear INSIDE the finish() body so every resolution path cleans it up',
  );
  assert.ok(
    finishBody.includes('appStateSub = null;'),
    'finish() must null out appStateSub after removal so a duplicate finish cannot double-remove',
  );
});

test('audio.ts calls sound.unloadAsync() inside finish() to free resources', () => {
  assert.ok(
    audioSrc.includes('sound.unloadAsync()'),
    'finish() must call sound.unloadAsync() so audio resources are freed after playback',
  );
});

test('map.tsx wraps Speech.speak fallback in a promise so the mic pad awaits it', () => {
  // speakAndWait must capture a promise from the fallback and await it alongside
  // collector.play() — otherwise the mic opens while Karen is still speaking
  // via the device TTS path when server TTS is unavailable (#18 fallback fix).
  assert.ok(
    mapSrc.includes('fallbackPromise = new Promise<void>'),
    'speakAndWait must capture Speech.speak in a promise (fallbackPromise = new Promise<void>)',
  );
  assert.ok(
    mapSrc.includes('onDone: done'),
    'the fallback promise must resolve via Speech.speak onDone callback',
  );
  assert.ok(
    mapSrc.includes('onError: done'),
    'the fallback promise must also resolve via Speech.speak onError so errors never hang the mic',
  );
  assert.ok(
    /const cap = setTimeout\(resolve, \d+\)/.test(mapSrc),
    'the fallback promise must carry a safety-cap timer so a Speech.speak that never calls back cannot hang the voice turn forever',
  );
  assert.ok(
    mapSrc.includes('await Promise.all([playPromise, fallbackPromise])'),
    'speakAndWait must await both the streaming playback promise and fallbackPromise together before the 250ms pad',
  );
});

test('map.tsx awaits streaming playback before the 250ms mic pad', () => {
  // In speakAndWait the pad must come AFTER playback resolves. Playback is
  // now the streaming player's play() promise (started early so audio begins
  // while chunks are still arriving — #1098), awaited via Promise.all.
  const playIdx = mapSrc.indexOf('await Promise.all([playPromise, fallbackPromise])');
  const padIdx  = mapSrc.indexOf('await new Promise((r) => setTimeout(r, 250));');

  assert.ok(playIdx !== -1, 'speakAndWait must contain: await Promise.all([playPromise, fallbackPromise])');
  assert.ok(padIdx  !== -1, 'speakAndWait must contain: await new Promise((r) => setTimeout(r, 250))');
  assert.ok(
    playIdx < padIdx,
    'the 250ms mic-pad setTimeout must appear AFTER awaiting playback in speakAndWait',
  );
});

test('map.tsx 250ms pad is 250 — not a shorter value that could open the mic early', () => {
  assert.ok(
    mapSrc.includes('setTimeout(r, 250)'),
    'mic pad must be exactly 250ms — reducing it could open the mic before audio finishes',
  );
});

// ─── PlaybackSimulator ────────────────────────────────────────────────────────
// Mirrors the exact promise/callback shape of PcmCollector.play() including:
//   - the resolved guard (idempotent finish)
//   - the web 80ms post-finish delay before calling finish('done')
//   - the safety-net setTimeout using safetyNetMs
//   - AppState background → finish('interrupted')
//   - clearTimeout on first resolution
//   - appStateSub.remove() tracking
//   - sound.unloadAsync() tracking

class PlaybackSimulator {
  /** Fire to simulate expo-av's didJustFinish status event */
  fireDidJustFinish: () => void;
  /** Fire to simulate AppState going to 'background' */
  fireBackground: () => void;

  /** The promise that mirrors PcmCollector.play()'s returned promise */
  result: Promise<'done' | 'interrupted'>;

  private resolveResult!: (v: 'done' | 'interrupted') => void;
  private resolved = false;
  private timeoutId: ReturnType<typeof setTimeout> | null = null;

  /** Observable side-effects mirroring production code */
  unloadCalled   = false;
  listenerRemoved = false;

  /**
   * @param safetyNetMs  mirrors the computed safetyNetMs in PcmCollector.play()
   * @param platform     'web' | 'native' — controls the 80ms post-finish branch
   */
  constructor(safetyNetMs: number, platform: 'web' | 'native' = 'native') {
    const finish = (outcome: 'done' | 'interrupted') => {
      if (this.resolved) return;            // mirrors: if (resolved) return
      this.resolved = true;
      if (this.timeoutId !== null) {
        clearTimeout(this.timeoutId);       // mirrors: clearTimeout(timeoutId)
        this.timeoutId = null;
      }
      this.listenerRemoved = true;         // mirrors: appStateSub?.remove()
      this.unloadCalled    = true;         // mirrors: sound.unloadAsync()
      this.resolveResult(outcome);
    };

    // mirrors: sound.setOnPlaybackStatusUpdate handler
    this.fireDidJustFinish = () => {
      if (platform === 'web') {
        // mirrors: setTimeout(() => finish('done'), 80)
        setTimeout(() => finish('done'), 80);
      } else {
        finish('done');
      }
    };

    // mirrors: AppState 'change' listener
    this.fireBackground = () => finish('interrupted');

    this.result = new Promise<'done' | 'interrupted'>((resolve) => {
      this.resolveResult = resolve;
      // mirrors: timeoutId = setTimeout(() => finish('done'), safetyNetMs)
      this.timeoutId = setTimeout(() => finish('done'), safetyNetMs);
    });
  }
}

// ─── Helper ───────────────────────────────────────────────────────────────────

/** Promises that will never resolve — used to assert a promise is still pending */
async function isPending(p: Promise<unknown>): Promise<boolean> {
  let settled = false;
  p.then(() => { settled = true; }).catch(() => { settled = true; });
  await Promise.resolve();
  return !settled;
}

// ─── Native path tests ────────────────────────────────────────────────────────

test('native: resolves done immediately when didJustFinish fires', async () => {
  const sim = new PlaybackSimulator(60_000, 'native');

  assert.ok(await isPending(sim.result), 'must be pending before event fires');

  sim.fireDidJustFinish();

  const outcome = await sim.result;
  assert.strictEqual(outcome, 'done');
});

test('native: resolves done on safety-net timeout when event never fires', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const SAFETY_MS = 3_000;
  const sim = new PlaybackSimulator(SAFETY_MS, 'native');

  t.mock.timers.tick(SAFETY_MS + 1);

  const outcome = await sim.result;
  assert.strictEqual(outcome, 'done', 'safety-net must resolve done when event never arrives');
});

test('native: resolves interrupted when AppState goes to background', async () => {
  const sim = new PlaybackSimulator(60_000, 'native');

  sim.fireBackground();

  const outcome = await sim.result;
  assert.strictEqual(outcome, 'interrupted');
});

test('native: safety-net is cancelled when didJustFinish fires first', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const SAFETY_MS = 2_000;
  const sim = new PlaybackSimulator(SAFETY_MS, 'native');

  sim.fireDidJustFinish();
  const outcome = await sim.result;
  assert.strictEqual(outcome, 'done');

  // Advance past safety-net — must NOT cause a second resolution (already settled)
  t.mock.timers.tick(SAFETY_MS + 500);
  const outcome2 = await sim.result;
  assert.strictEqual(outcome2, 'done', 'safety-net must be cancelled; outcome unchanged');
});

test('native: second fireDidJustFinish is a no-op', async () => {
  const sim = new PlaybackSimulator(60_000, 'native');

  sim.fireDidJustFinish();
  sim.fireDidJustFinish(); // duplicate

  const outcome = await sim.result;
  assert.strictEqual(outcome, 'done');
});

test('native: fireBackground after didJustFinish is a no-op — outcome stays done', async () => {
  const sim = new PlaybackSimulator(60_000, 'native');

  sim.fireDidJustFinish();
  sim.fireBackground();

  const outcome = await sim.result;
  assert.strictEqual(outcome, 'done', 'first resolution wins');
});

test('native: didJustFinish after background is a no-op — outcome stays interrupted', async () => {
  const sim = new PlaybackSimulator(60_000, 'native');

  sim.fireBackground();
  sim.fireDidJustFinish();

  const outcome = await sim.result;
  assert.strictEqual(outcome, 'interrupted', 'first resolution wins');
});

test('native: unloadAsync and listener removal happen on resolution', async () => {
  const sim = new PlaybackSimulator(60_000, 'native');

  sim.fireDidJustFinish();
  await sim.result;

  assert.ok(sim.unloadCalled,    'sound.unloadAsync() must be called');
  assert.ok(sim.listenerRemoved, 'appStateSub?.remove() must be called');
});

test('native: unloadAsync is called when safety-net fires', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const SAFETY_MS = 1_000;
  const sim = new PlaybackSimulator(SAFETY_MS, 'native');

  t.mock.timers.tick(SAFETY_MS + 1);
  await sim.result;

  assert.ok(sim.unloadCalled, 'unloadAsync must be called even when safety-net fires');
});

// ─── Task 519: AppState listener cleanup on every resolution path ────────────

test('native: appStateSub.remove() is called after didJustFinish fires (Task 519)', async () => {
  const sim = new PlaybackSimulator(60_000, 'native');

  assert.ok(!sim.listenerRemoved, 'listener must still be attached before resolution');
  sim.fireDidJustFinish();
  await sim.result;

  assert.ok(sim.listenerRemoved, 'appStateSub.remove() must be called after didJustFinish');
});

test('native: appStateSub.remove() is called when the safety-net timeout fires (Task 519)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const SAFETY_MS = 1_000;
  const sim = new PlaybackSimulator(SAFETY_MS, 'native');

  assert.ok(!sim.listenerRemoved, 'listener must still be attached before the timeout');
  t.mock.timers.tick(SAFETY_MS + 1);
  await sim.result;

  assert.ok(
    sim.listenerRemoved,
    'appStateSub.remove() must be called even when the didJustFinish event never arrives and the safety-net resolves playback',
  );
});

test('native: appStateSub.remove() is called on background interrupt too (Task 519)', async () => {
  const sim = new PlaybackSimulator(60_000, 'native');

  sim.fireBackground();
  await sim.result;

  assert.ok(
    sim.listenerRemoved,
    'the interrupted path must also remove the listener — it must never survive its own trigger',
  );
});

test('a background event AFTER resolution cannot leak into a later playback (Task 519)', async () => {
  // Models the leak the task guards against: if the listener survived
  // finish(), a phone-lock during the NEXT clip would resolve that clip as
  // 'interrupted'. Removal + the resolved guard make the late event a no-op.
  const sim = new PlaybackSimulator(60_000, 'native');
  sim.fireDidJustFinish();
  assert.strictEqual(await sim.result, 'done');
  assert.ok(sim.listenerRemoved, 'listener removed at first resolution');

  // Late background event on the OLD (removed) listener: harmless no-op.
  sim.fireBackground();
  assert.strictEqual(await sim.result, 'done', 'first clip outcome unchanged');

  // A NEW playback (next trip's clip) is unaffected by the old listener.
  const next = new PlaybackSimulator(60_000, 'native');
  next.fireDidJustFinish();
  assert.strictEqual(await next.result, 'done', 'next clip resolves done — no ghost interruption');
});

test('web: appStateSub.remove() is called when the safety-net fires (Task 519)', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const SAFETY_MS = 800;
  const sim = new PlaybackSimulator(SAFETY_MS, 'web');

  t.mock.timers.tick(SAFETY_MS + 1);
  await sim.result;

  assert.ok(sim.listenerRemoved, 'web safety-net path must also remove the listener');
});

// ─── Web path tests ───────────────────────────────────────────────────────────

test('web: does NOT resolve immediately on didJustFinish — waits 80ms first', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const sim = new PlaybackSimulator(60_000, 'web');

  // Fire the event — this queues an 80ms timer internally, does NOT resolve yet
  sim.fireDidJustFinish();

  // At 79ms the promise must still be pending
  t.mock.timers.tick(79);
  assert.ok(await isPending(sim.result), 'must still be pending at 79ms — 80ms pad not elapsed');

  // At 80ms it resolves
  t.mock.timers.tick(1);
  const outcome = await sim.result;
  assert.strictEqual(outcome, 'done', 'must resolve done after the 80ms web pad');
});

test('web: resolves done on safety-net when event never fires', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const SAFETY_MS = 4_000;
  const sim = new PlaybackSimulator(SAFETY_MS, 'web');

  t.mock.timers.tick(SAFETY_MS + 1);

  const outcome = await sim.result;
  assert.strictEqual(outcome, 'done', 'web safety-net must fire when event never arrives');
});

test('web: safety-net uses max(300, estimatedMs) + 500 floor', () => {
  // A very short clip would give estimatedMs ≈ 0; floor ensures 300 + 500 = 800ms minimum.
  // We verify the formula from the source assertion above; this test validates the constant.
  const estimatedMs = 0; // near-zero clip
  const safetyNetMs = Math.max(300, estimatedMs) + 500;
  assert.strictEqual(safetyNetMs, 800, 'web floor: max(300,0)+500 = 800ms minimum safety-net');

  const estimatedMs2 = 1_000; // 1 second clip
  const safetyNetMs2 = Math.max(300, estimatedMs2) + 500;
  assert.strictEqual(safetyNetMs2, 1_500, 'web: estimatedMs > 300 → estimatedMs+500 applies');
});

test('web: interrupted still resolves without the 80ms delay', async () => {
  const sim = new PlaybackSimulator(60_000, 'web');

  sim.fireBackground(); // background → interrupted, no 80ms delay

  const outcome = await sim.result;
  assert.strictEqual(outcome, 'interrupted');
});

test('web: safety-net cancels the pending 80ms pad if it fires first', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  // Safety-net is shorter than the 80ms web pad — pathological but must not double-resolve
  const sim = new PlaybackSimulator(40, 'web'); // 40ms safety-net

  sim.fireDidJustFinish(); // queues an 80ms timer

  // Safety-net fires at 40ms, before the 80ms pad
  t.mock.timers.tick(50);
  const outcome = await sim.result;
  assert.strictEqual(outcome, 'done', 'safety-net wins when it fires before 80ms pad');

  // Advancing past 80ms must NOT cause a second resolution
  t.mock.timers.tick(50);
  const outcome2 = await sim.result;
  assert.strictEqual(outcome2, 'done', 'no double resolution after safety-net wins');
});

// ─── 250ms mic-pad ordering test ─────────────────────────────────────────────
// Drives a minimal async sequence mirroring speakAndWait:
//   await collector.play();
//   await new Promise((r) => setTimeout(r, 250));
// and asserts the pad starts only AFTER play() resolves.

test('250ms mic pad starts only after play() resolves — not before', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const events: string[] = [];

  const sim = new PlaybackSimulator(60_000, 'native');

  const sequenceP = (async () => {
    // Step 1: await play()
    const playOutcome = await sim.result;
    events.push(`play:${playOutcome}`);

    // Step 2: 250ms pad (mirrors speakAndWait)
    await new Promise<void>((r) => setTimeout(r, 250));
    events.push('pad:done');
  })();

  // Still pending — neither play nor pad done yet
  await Promise.resolve();
  assert.deepStrictEqual(events, [], 'nothing should be done while play() is pending');

  // Resolve play
  sim.fireDidJustFinish();
  await Promise.resolve(); await Promise.resolve();
  assert.deepStrictEqual(events, ['play:done'], 'play done; pad timer running but not yet fired');

  // Complete the 250ms pad
  t.mock.timers.tick(250);
  await sequenceP;
  assert.deepStrictEqual(events, ['play:done', 'pad:done'], '250ms pad fires after play, not before');
});
