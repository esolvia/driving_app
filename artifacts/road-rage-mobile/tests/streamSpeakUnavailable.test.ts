/**
 * Wrapper for streamSpeak's module-mocked SSE tests. The real rageApi module
 * imports Expo and React Native modules, so the focused tests run in a child
 * Node process where those modules can be mocked safely.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

test('streamSpeak surfaces tts_unavailable without delivering audio (mocked SSE)', () => {
  const target = join(__dir, 'streamSpeakUnavailable.mocked.ts');
  const res = spawnSync(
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
  const output = `${res.stdout}\n${res.stderr}`;
  assert.strictEqual(
    res.status,
    0,
    `mocked streamSpeak unavailable tests failed (exit ${res.status}):\n${output}`,
  );
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  assert.doesNotMatch(output, /# pass 0\b/, `expected at least one passing test:\n${output}`);
});