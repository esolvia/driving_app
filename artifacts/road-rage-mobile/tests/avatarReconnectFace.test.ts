/**
 * Reconnect loop must restore the SAME avatar face (#550).
 *
 * Two layers:
 *  1. Wrapper that runs the module-mocked hook tests
 *     (tests/avatarReconnectFace.mocked.ts) in a child node process — they
 *     exercise the REAL hooks/useAvatarReconnect.ts through a simulated
 *     poll-dead → reconnect cycle and assert createAvatarSession is called
 *     with the concrete avatar id from avatarIdRef, never undefined
 *     (undefined = server default face = Anastasia).
 *  2. Source-level guard on the hook: the reconnect effect must pass
 *     avatarIdRef.current to createAvatarSession, and map.tsx must wire a
 *     real avatarIdRef into the hook.
 *
 * Why a child process for (1): the mocked tests use node:test's mock.module(),
 * which requires --experimental-test-module-mocks. That flag is rejected in
 * NODE_OPTIONS and the suite's standard runner is plain `tsx --test`, so we
 * spawn one flagged process here instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

test('reconnect cycle restores the same avatar id (mocked react + avatarApi, real hook)', () => {
  const target = join(__dir, 'avatarReconnectFace.mocked.ts');
  const res = spawnSync(
    process.execPath,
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
    `mocked avatar-reconnect-face tests failed (exit ${res.status}):\n${output}`,
  );
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  assert.doesNotMatch(output, /# pass 0\b/, `expected at least one passing test:\n${output}`);
});

// ── (2) source-level wiring guards ───────────────────────────────────────────

test('useAvatarReconnect forwards avatarIdRef.current into createAvatarSession', () => {
  const hookSrc = readFileSync(join(__dir, '../hooks/useAvatarReconnect.ts'), 'utf8');
  assert.ok(
    hookSrc.includes('createAvatarSession(avatarIdRef.current)'),
    'the reconnect effect must call createAvatarSession(avatarIdRef.current) — a bare createAvatarSession() reverts to the server default face',
  );
});

test('map.tsx passes an avatarIdRef into useAvatarReconnect', () => {
  const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
  const callIdx = mapSrc.indexOf('useAvatarReconnect(');
  assert.ok(callIdx !== -1, 'map.tsx must use useAvatarReconnect');
  const callBlock = mapSrc.slice(callIdx, mapSrc.indexOf('})', callIdx) + 2);
  assert.ok(
    /avatarIdRef/.test(callBlock),
    'the useAvatarReconnect options in map.tsx must include avatarIdRef',
  );
});
