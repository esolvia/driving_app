/**
 * Trip-start double-speak contract (#1164).
 *
 * Two layers:
 *  1. Wrapper that runs the module-mocked behavioral tests
 *     (tests/tripStartDoubleSpeak.mocked.ts) in a child node process — they
 *     exercise the REAL lib/audio.ts StreamingPcmPlayer: stop() before the
 *     device-TTS fallback commit means late server PCM chunks never become
 *     audible (hasStarted stays false), and a positive control proves the
 *     assertion has teeth.
 *  2. Source-level guards on map.tsx that lock in the unavailable-callback
 *     ordering: the hasStarted early-return, then player.stop(), and only
 *     THEN usedFallback = true — so a late server chunk can never start PCM
 *     playback on top of Speech.speak ("she stutters and repeats herself").
 *
 * Why a child process for (1): the mocked tests use node:test's
 * mock.module(), which requires --experimental-test-module-mocks. That flag
 * is rejected in NODE_OPTIONS and the suite's standard runner is plain
 * `tsx --test`, so we spawn one flagged process here instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const audioSrc = readFileSync(join(__dir, '../lib/audio.ts'), 'utf8');

// ── (1) real lib/audio.ts behavior, in a flagged child process ───────────────

test('late PCM chunk after stop() never speaks (mocked expo-av, real lib/audio.ts)', () => {
  const target = join(__dir, 'tripStartDoubleSpeak.mocked.ts');
  const res = spawnSync(
    process.execPath,
    // --test-force-exit: lib/audio.ts arms long safety timers per playback
    // job; without force-exit the child lingers until those timers fire.
    ['--experimental-test-module-mocks', '--import', 'tsx', '--test', '--test-force-exit', target],
    {
      cwd: join(__dir, '..'),
      encoding: 'utf8',
      timeout: 120_000,
      // Strip the parent test-runner's context vars, otherwise the child
      // detects a recursive node:test run and skips the files entirely.
      env: Object.fromEntries(
        Object.entries(process.env).filter(([k]) => !k.startsWith('NODE_TEST')),
      ) as NodeJS.ProcessEnv,
    },
  );
  const output = `${res.stdout}\n${res.stderr}`;
  assert.strictEqual(
    res.status,
    0,
    `mocked double-speak tests failed (exit ${res.status}):\n${output}`,
  );
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  assert.doesNotMatch(output, /# pass 0\b/, `expected at least one passing test:\n${output}`);
});

// ── (2) source-level ordering guards ─────────────────────────────────────────

/** Extract the streamSpeak unavailable-callback block from map.tsx. */
function unavailableCallbackBlock(): string {
  const anchor = mapSrc.indexOf('if (player.hasStarted) return;');
  assert.ok(
    anchor !== -1,
    'map.tsx unavailable callback must early-return when streamed audio already started (player.hasStarted)',
  );
  // The commit point ends the ordering-sensitive prologue.
  const commit = mapSrc.indexOf('usedFallback = true;', anchor);
  assert.ok(commit !== -1, 'usedFallback = true must follow the hasStarted guard');
  return mapSrc.slice(anchor, commit);
}

test('map.tsx hard-stops the streaming player BEFORE committing to device TTS', () => {
  const block = unavailableCallbackBlock();
  assert.ok(
    block.includes('player.stop();'),
    'player.stop() must run after the hasStarted guard and BEFORE usedFallback = true — ' +
      'otherwise a late server chunk starts PCM playback on top of Speech.speak (#1164)',
  );
});

test('lib/audio.ts StreamingPcmPlayer.add discards chunks after stop()', () => {
  const classIdx = audioSrc.indexOf('class StreamingPcmPlayer');
  assert.ok(classIdx !== -1, 'StreamingPcmPlayer class must exist');
  const addIdx = audioSrc.indexOf('add(b64: string): void {', classIdx);
  assert.ok(addIdx !== -1, 'StreamingPcmPlayer.add must exist');
  const guard = audioSrc.indexOf('if (this.stopRequested) return;', addIdx);
  const decode = audioSrc.indexOf('base64Decode(b64)', addIdx);
  assert.ok(guard !== -1 && decode !== -1 && guard < decode,
    'add() must check stopRequested before buffering — late chunks after stop() are discarded');
});

test('lib/audio.ts hasStarted reflects audible playback, not merely play() being called', () => {
  assert.ok(
    audioSrc.includes('get hasStarted(): boolean {') &&
      /get hasStarted\(\): boolean \{\s*return this\.audible;/.test(audioSrc),
    'hasStarted must return the audible flag — an empty/failed stream must still allow the device-TTS fallback',
  );
});
