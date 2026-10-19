#!/usr/bin/env node

/**
 * Local EAS build entrypoint.
 *
 * EAS_NO_VCS prevents the EAS CLI from cloning and uploading this monorepo's
 * large .git directory. Keep this check local: EAS build hooks run only after
 * the upload has already happened.
 */
const { spawnSync } = require('node:child_process');

if (process.env.EAS_NO_VCS !== '1') {
  console.error(
    [
      'Refusing to start an EAS build without EAS_NO_VCS=1.',
      'Use one of the supported commands instead:',
      '  pnpm eas:build:android',
      '  pnpm eas:build:ios',
      '  pnpm eas:build:production',
      'The flag avoids uploading the repository’s large .git archive.',
    ].join('\n'),
  );
  process.exit(1);
}

const result = spawnSync('eas', ['build', ...process.argv.slice(2)], {
  env: process.env,
  stdio: 'inherit',
});

if (result.error) {
  console.error(`Unable to start EAS CLI: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? 1);