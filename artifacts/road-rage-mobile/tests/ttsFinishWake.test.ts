/**
 * "Hey Rager" wake-after-Karen latency contract (#522).
 *
 * The wake loop resumes recording by awaiting waitForTtsFinish() instead of a
 * fixed 2-second backoff. This wrapper runs the module-mocked tests
 * (tests/ttsFinishWake.mocked.ts) in a flagged child node process — they
 * exercise the REAL lib/audio.ts:
 *   - waitForTtsFinish() resolves immediately when no TTS is active
 *   - a wait armed mid-play() is pending, then resolves within ~200ms of the
 *     clip finishing
 *   - the signal resets after playback (no leftover armed promise)
 *
 * Why a child process: the mocked tests use node:test's mock.module(), which
 * requires --experimental-test-module-mocks. That flag is rejected in
 * NODE_OPTIONS and the suite's standard runner is plain `tsx --test`, so we
 * spawn one flagged process here instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

test('waitForTtsFinish resolves promptly after play() and immediately when idle (mocked expo-av, real lib/audio.ts)', () => {
  const target = join(__dir, 'ttsFinishWake.mocked.ts');
  const res = spawnSync(
    process.execPath,
    // --test-force-exit: lib/audio.ts arms a 45s playback watchdog timer per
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
    `mocked tts-finish-wake tests failed (exit ${res.status}):\n${output}`,
  );
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  assert.doesNotMatch(output, /# pass 0\b/, `expected at least one passing test:\n${output}`);
});
