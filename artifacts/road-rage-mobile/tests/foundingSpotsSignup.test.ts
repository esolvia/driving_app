/**
 * Ensures the sign-up screen makes the limited founding offer clear without
 * falsely advertising it after every founding place has been claimed.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = dirname(fileURLToPath(import.meta.url));
const signUpSource = readFileSync(join(directory, '../app/(auth)/sign-up.tsx'), 'utf8');

test('sign-up fetches the public founding count and only accepts successful responses', () => {
  assert.match(
    signUpSource,
    /fetch\(`\$\{API_BASE\}\/api\/stats\/founding`\)/,
    'sign-up must request the live public founding-member count',
  );
  assert.match(
    signUpSource,
    /if \(!response\.ok\) throw new Error\('Founding stats unavailable'\)/,
    'an unavailable count endpoint must leave the banner hidden instead of displaying invalid data',
  );
});

test('sign-up displays a remaining-spots message for every valid count, including zero', () => {
  assert.ok(
    signUpSource.includes('spotsLeft !== null'),
    'a reported zero must be rendered instead of being treated as an unavailable count',
  );
  assert.ok(
    signUpSource.includes('founding spots left'),
    'the banner must show potential members how many founding places remain',
  );
});

test('a full founding program does not promise late signups lifetime premium', () => {
  assert.ok(
    signUpSource.includes("spotsLeft > 0\n                    ? 'Lifetime premium — free forever'\n                    : 'Founding membership is full'"),
    'the lifetime-premium promise must be replaced with a full-program state at zero spots',
  );
});