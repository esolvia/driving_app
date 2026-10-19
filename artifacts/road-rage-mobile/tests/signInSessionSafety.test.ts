/**
 * Regression coverage for the legacy sign-in deep-link route.
 *
 * Sign-in no longer owns an authentication flow. It may only redirect to the
 * returning-user OTP screen, where the API token is obtained and persisted before
 * post-auth navigation. If session creation returns to sign-in.tsx, these tests
 * require its token-confirmation contract to be revisited rather than silently
 * restoring the old token-less navigation path.
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));
const signInSource = readFileSync(join(testDir, '../app/(auth)/sign-in.tsx'), 'utf8');
const normalizedSignInSource = signInSource.replace(/\/\/\s?/g, '').replace(/\s+/g, ' ');

describe('sign-in session safety', () => {
  test('only redirects legacy deep links to the unified auth screen', () => {
    const redirectTargets = [
      ...signInSource.matchAll(/<Redirect\s+href=["']([^"']+)["']/g),
    ].map((match) => match[1]);

    assert.deepEqual(
      redirectTargets,
      ['/(auth)/sign-up'],
      'sign-in.tsx must stay inside the auth flow and must not navigate to an authenticated screen',
    );
  });

  test('does not create or finalize a session without token confirmation', () => {
    assert.doesNotMatch(
      signInSource,
      /\b(?:signIn\.create|signIn\.finalize|setActive|router\.(?:push|replace))\s*\(/,
      'if sign-in.tsx starts authenticating again, it must confirm a valid token before post-auth navigation',
    );
  });

  test('documents why waitForToken is not required on this redirect route', () => {
    assert.match(
      normalizedSignInSource,
      /intentionally does not call waitForToken/i,
      'sign-in.tsx must preserve the audited reason that token retry is not applicable',
    );
    assert.match(
      normalizedSignInSource,
      /does not create or finalize an auth session/i,
      'the documented reason must remain tied to the absence of session creation',
    );
    assert.match(
      normalizedSignInSource,
      /persists it through AuthContext before any post-auth navigation/i,
      'the documented flow must state that token persistence precedes post-auth navigation',
    );
  });
});