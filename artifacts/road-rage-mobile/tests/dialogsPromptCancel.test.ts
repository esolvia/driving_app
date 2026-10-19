/**
 * Runs the real dialogs helper with react-native mocked in a child process.
 * The standard Node runner cannot load react-native's native implementation.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

test('web prompt cancellation calls onCancel rather than submitting null', () => {
  const result = spawnSync(
    process.execPath,
    [
      '--experimental-test-module-mocks',
      '--import',
      'tsx',
      '--test',
      '--test-force-exit',
      join(__dir, 'dialogsPromptCancel.mocked.ts'),
    ],
    {
      cwd: join(__dir, '..'),
      encoding: 'utf8',
      timeout: 120_000,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith('NODE_TEST')),
      ) as NodeJS.ProcessEnv,
    },
  );

  const output = `${result.stdout}\n${result.stderr}`;
  assert.strictEqual(result.status, 0, `mocked dialogs test failed:\n${output}`);
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  assert.doesNotMatch(output, /# pass 0\b/, `expected a passing test:\n${output}`);
});