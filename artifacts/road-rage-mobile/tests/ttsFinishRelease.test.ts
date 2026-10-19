/**
 * Task 523: the wake loop must never be permanently stuck when Karen is
 * interrupted mid-sentence (or playback dies before it starts).
 *
 * PcmCollector.playNow() arms the module-level TTS-finish signal
 * (_ttsFinishResolve / _ttsFinishPromise) BEFORE touching the filesystem or
 * the audio session. If FileSystem.writeAsStringAsync throws, or
 * Audio.Sound.createAsync fails, playNow() exits without ever reaching the
 * finish() helper — so play()'s finally block is the only thing standing
 * between the wake loop and a promise that never resolves. If that finally
 * block ever disappears (or stops resetting _ttsFinishPromise), every
 * waitForTtsFinish() caller in useWakeWord would hang until its 5s safety
 * race, permanently degrading wake responsiveness.
 *
 * Two layers of protection here:
 *   1. Source-level assertions that the finally-block release exists in BOTH
 *      serialized players (PcmCollector.play and StreamingPcmPlayer.play).
 *   2. A pure simulator mirroring play()'s exact arm/throw/finally logic,
 *      proving waitForTtsFinish() resolves promptly (well inside the wake
 *      loop's 5-second safety cap) when playNow throws after arming.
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
const wakeSrc = readFileSync(join(__dir, '../hooks/useWakeWord.ts'), 'utf8');

// ─── Source-level wiring assertions ──────────────────────────────────────────

test('play() releases the TTS-finish signal in a finally block (belt-and-braces)', () => {
  // The release block must appear inside a finally so throws in playNow
  // (writeAsStringAsync, createAsync) can't leave _ttsFinishResolve armed.
  const releaseBlock =
    'const res = _ttsFinishResolve;\n' +
    '        _ttsFinishResolve = null;\n' +
    '        _ttsFinishPromise = Promise.resolve();\n' +
    '        res?.();';
  const finallyIdx: number[] = [];
  let from = 0;
  for (;;) {
    const i = audioSrc.indexOf('} finally {', from);
    if (i === -1) break;
    finallyIdx.push(i);
    from = i + 1;
  }
  assert.ok(finallyIdx.length >= 2, 'both serialized play() paths must have a finally block');
  // Each finally block (PcmCollector.play and StreamingPcmPlayer.play) must
  // contain the release sequence within its next ~600 chars.
  const releasingFinallies = finallyIdx.filter((i) =>
    audioSrc.slice(i, i + 600).includes(releaseBlock),
  );
  assert.ok(
    releasingFinallies.length >= 2,
    'both PcmCollector.play() and StreamingPcmPlayer.play() finally blocks must reset _ttsFinishResolve, reset _ttsFinishPromise to Promise.resolve(), and call the stored resolver',
  );
});

test('the finish signal is armed before any throwing native call in playNow', () => {
  // Arming order matters: if the promise were armed AFTER writeAsStringAsync,
  // a throw there would be harmless — but the finally block would also be the
  // only guard for createAsync. Assert the documented order still holds so
  // the finally block's coverage claim stays true.
  const armIdx = audioSrc.indexOf('_ttsFinishPromise = new Promise<void>((res) => {');
  const writeIdx = audioSrc.indexOf('FileSystem.writeAsStringAsync');
  const createIdx = audioSrc.indexOf('Audio.Sound.createAsync');
  assert.ok(armIdx !== -1 && writeIdx !== -1 && createIdx !== -1, 'expected markers present');
  assert.ok(
    armIdx < writeIdx && armIdx < createIdx,
    'the TTS-finish signal must be armed before writeAsStringAsync/createAsync so the finally release is what guards those throws',
  );
});

test('waitForTtsFinish() returns the module promise (not a fresh one)', () => {
  assert.ok(
    audioSrc.includes('export function waitForTtsFinish(): Promise<void> {\n  return _ttsFinishPromise;\n}'),
    'waitForTtsFinish must return the live module-level promise so a finally-block reset is observable by pending and future callers',
  );
});

test('useWakeWord bounds every waitForTtsFinish() with a 5s safety race', () => {
  // Even with the finally guard, the wake loop must never bet its life on a
  // single promise — both call sites race against a 5s cap.
  const waits = wakeSrc.split('waitForTtsFinish()').length - 1;
  assert.ok(waits >= 2, 'expected both waitForTtsFinish call sites in useWakeWord');
  const races = wakeSrc.split('setTimeout(r, 5000)').length - 1;
  assert.ok(
    races >= waits,
    'every waitForTtsFinish() in useWakeWord must be raced against a 5000ms safety timeout',
  );
});

// ─── Behavioral simulation ───────────────────────────────────────────────────
// Mirrors play()'s serialize → arm → playNow-throws → finally-release flow
// with the exact same module-level-promise shape as lib/audio.ts.

function makeAudioModule() {
  let _ttsFinishPromise: Promise<void> = Promise.resolve();
  let _ttsFinishResolve: (() => void) | null = null;
  let _playSerial: Promise<unknown> = Promise.resolve();

  async function playNowThatThrows(failure: 'write' | 'create'): Promise<'done'> {
    // Arm the signal exactly like PcmCollector.playNow().
    _ttsFinishPromise = new Promise<void>((res) => {
      _ttsFinishResolve = res;
    });
    if (failure === 'write') throw new Error('writeAsStringAsync failed');
    await Promise.resolve(); // mode set etc.
    throw new Error('Audio.Sound.createAsync failed');
  }

  function play(failure: 'write' | 'create'): Promise<'done' | 'interrupted'> {
    const run = _playSerial.then(async (): Promise<'done' | 'interrupted'> => {
      try {
        return await playNowThatThrows(failure);
      } finally {
        const res = _ttsFinishResolve;
        _ttsFinishResolve = null;
        _ttsFinishPromise = Promise.resolve();
        res?.();
      }
    });
    _playSerial = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  return {
    play,
    waitForTtsFinish: () => _ttsFinishPromise,
    resolverArmed: () => _ttsFinishResolve !== null,
  };
}

for (const failure of ['write', 'create'] as const) {
  test(`waitForTtsFinish() resolves promptly when play() throws during ${failure} (after arming)`, async () => {
    const mod = makeAudioModule();
    const playPromise = mod.play(failure).catch(() => 'threw' as const);

    // Give the microtask queue a beat so playNow arms the signal, then grab
    // the armed promise like the wake loop does mid-playback.
    await new Promise((r) => setTimeout(r, 0));
    const waited = mod.waitForTtsFinish();

    // 5-second safety cap (the wake loop's race) — the finally release must
    // win this race by a mile. Use 1s here to keep the suite fast: prompt
    // release means microseconds, not "just under 5s".
    let capFired = false;
    const cap = new Promise<void>((r) =>
      setTimeout(() => {
        capFired = true;
        r();
      }, 1000),
    );
    await Promise.race([waited, cap]);
    assert.equal(capFired, false, 'waitForTtsFinish must resolve via the finally release, not the safety cap');

    assert.equal(await playPromise, 'threw', 'play() must reject (not hang) when playNow throws');
    assert.equal(mod.resolverArmed(), false, '_ttsFinishResolve must be reset to null');
    // Future callers must get an immediately-resolved promise.
    let futureResolved = false;
    await Promise.race([
      mod.waitForTtsFinish().then(() => {
        futureResolved = true;
      }),
      new Promise((r) => setTimeout(r, 50)),
    ]);
    assert.equal(futureResolved, true, 'post-failure waitForTtsFinish() must resolve immediately');
  });
}

test('a throw in one play() does not wedge the serial queue for the next play()', async () => {
  const mod = makeAudioModule();
  await mod.play('write').catch(() => {});
  // Second job must still run (and also release the signal on its throw).
  const second = await mod.play('create').catch(() => 'threw' as const);
  assert.equal(second, 'threw');
  assert.equal(mod.resolverArmed(), false);
});
