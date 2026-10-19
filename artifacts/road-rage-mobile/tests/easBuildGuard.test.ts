import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const mobileDir = path.resolve(__dirname, '..');
const buildScript = path.join(mobileDir, 'scripts', 'eas-build.js');

test('EAS build guard fails before launching the CLI when EAS_NO_VCS is missing', () => {
  const env = { ...process.env };
  delete env.EAS_NO_VCS;

  const result = spawnSync(process.execPath, [buildScript, '--platform', 'android'], {
    cwd: mobileDir,
    encoding: 'utf8',
    env,
  });

  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to start an EAS build without EAS_NO_VCS=1/);
  assert.match(result.stderr, /pnpm eas:build:android/);
});

test('EAS build guard forwards arguments after EAS_NO_VCS is enabled', () => {
  const fakeBin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-eas-'));
  const argsFile = path.join(fakeBin, 'args.json');
  const fakeEas = path.join(fakeBin, 'eas');

  fs.writeFileSync(
    fakeEas,
    `#!/usr/bin/env node\nrequire('node:fs').writeFileSync(process.env.EAS_ARGS_FILE, JSON.stringify(process.argv.slice(2)));\n`,
    { mode: 0o755 },
  );

  try {
    const result = spawnSync(
      process.execPath,
      [buildScript, '--platform', 'ios', '--profile', 'preview'],
      {
        cwd: mobileDir,
        encoding: 'utf8',
        env: {
          ...process.env,
          EAS_NO_VCS: '1',
          EAS_ARGS_FILE: argsFile,
          PATH: `${fakeBin}${path.delimiter}${process.env.PATH ?? ''}`,
        },
      },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(argsFile, 'utf8')), [
      'build',
      '--platform',
      'ios',
      '--profile',
      'preview',
    ]);
  } finally {
    fs.rmSync(fakeBin, { recursive: true, force: true });
  }
});

test('every supported EAS build command uses the guarded wrapper', () => {
  const packageJson = JSON.parse(
    fs.readFileSync(path.join(mobileDir, 'package.json'), 'utf8'),
  ) as { scripts: Record<string, string> };

  const buildScripts = Object.entries(packageJson.scripts).filter(([name]) =>
    name.startsWith('eas:build:'),
  );

  assert.ok(buildScripts.length > 0);
  for (const [name, command] of buildScripts) {
    assert.match(command, /EAS_NO_VCS=1 node scripts\/eas-build\.js/, name);
  }
});