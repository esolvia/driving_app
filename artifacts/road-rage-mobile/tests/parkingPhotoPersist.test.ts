/**
 * Wrapper that runs the module-mocked parking photo durability tests
 * (tests/parkingPhotoPersist.mocked.ts) in a child node process.
 *
 * Why a child process: the mocked tests use node:test's mock.module(), which
 * requires the --experimental-test-module-mocks flag. That flag is rejected in
 * NODE_OPTIONS and the suite's standard runner is plain `tsx --test`, so the
 * flag can't be applied to the whole suite — we spawn one flagged process here
 * instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

test('parking photo survives a simulated cache wipe (mocked expo-file-system)', () => {
  const target = join(__dir, 'parkingPhotoPersist.mocked.ts');
  const res = spawnSync(
    process.execPath,
    ['--experimental-test-module-mocks', '--import', 'tsx', '--test', target],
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
    `mocked parking photo tests failed (exit ${res.status}):\n${output}`,
  );
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  assert.doesNotMatch(output, /# pass 0\b/, `expected at least one passing test:\n${output}`);
});
