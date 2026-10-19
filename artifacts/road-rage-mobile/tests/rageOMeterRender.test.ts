/**
 * Wrapper for the component-level RageOMeter render test.
 *
 * The behavioral test uses node:test module mocks to load the real React Native
 * component without a device runtime. Node only enables mock.module() through
 * a process flag, so the standard suite launches the mocked test as a child.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

test('RageOMeter component render checks pass', () => {
  const target = join(__dir, 'rageOMeterRender.mocked.ts');
  const result = spawnSync(
    process.execPath,
    ['--experimental-test-module-mocks', '--import', 'tsx', '--test', target],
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

  assert.strictEqual(
    result.status,
    0,
    `mocked RageOMeter component test failed (exit ${result.status}):\n${output}`,
  );
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  assert.doesNotMatch(output, /# pass 0\b/, `expected at least one passing test:\n${output}`);
});