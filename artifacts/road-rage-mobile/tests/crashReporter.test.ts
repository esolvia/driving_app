/**
 * Runs the crash-reporter behavioral test with Node's module mocking enabled.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));

test('crash reports are persisted before send and retried on startup', () => {
  const target = join(testDir, 'crashReporter.mocked.ts');
  const result = spawnSync(
    process.execPath,
    ['--experimental-test-module-mocks', '--import', 'tsx', '--test', target],
    {
      cwd: join(testDir, '..'),
      encoding: 'utf8',
      timeout: 30_000,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith('NODE_TEST')),
      ) as NodeJS.ProcessEnv,
    },
  );
  const output = `${result.stdout}\n${result.stderr}`;
  assert.equal(
    result.status,
    0,
    `mocked crash-reporter test failed (exit ${result.status}):\n${output}`,
  );
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  assert.doesNotMatch(output, /# pass 0\b/, `expected a passing test:\n${output}`);
});