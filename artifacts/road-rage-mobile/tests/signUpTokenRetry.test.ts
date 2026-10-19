/**
 * Tests for the sign-up token-retry flow.
 *
 * Covers three scenarios required by the spec:
 *
 *   1. getToken() returns null twice then a valid string →
 *      waitForToken resolves with that string (user would be navigated to '/').
 *
 *   2. getToken() returns null for all 3 attempts →
 *      waitForToken resolves with null, and sign-up.tsx shows the
 *      session-specific error ("couldn't reach your session").
 *
 *   3. A non-OK verify-otp response → sign-up.tsx throws/shows the
 *      sign-in message ("couldn't sign you in"), NOT
 *      the session message.
 *
 * All timer delays are bypassed with a no-op sleep injector so the suite
 * runs in milliseconds.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { waitForToken } from '../lib/tokenRetry';

const __dir = dirname(fileURLToPath(import.meta.url));
const signUpSrc = readFileSync(join(__dir, '../app/(auth)/sign-up.tsx'), 'utf8');

// ── no-op sleep so tests don't wait on real timers ────────────────────────────
const noSleep = (_ms: number) => Promise.resolve();

// ─────────────────────────────────────────────────────────────────────────────
// 1. Token resolves on the 3rd attempt → waitForToken returns the token
// ─────────────────────────────────────────────────────────────────────────────

describe('waitForToken — token resolves after two null attempts', () => {
  test('returns the token on the 3rd call when first two return null', async () => {
    let calls = 0;
    const getToken = async (): Promise<string | null> => {
      calls++;
      if (calls < 3) return null;
      return 'valid-session-token';
    };

    const result = await waitForToken(getToken, 3, 600, noSleep);

    assert.equal(result, 'valid-session-token', 'must return the token once it is available');
    assert.equal(calls, 3, 'must call getToken exactly 3 times');
  });

  test('sleep is called between retries but not before the first attempt', async () => {
    let sleepCalls = 0;
    const delayValues: number[] = [];
    const trackSleep = (ms: number) => {
      sleepCalls++;
      delayValues.push(ms);
      return Promise.resolve();
    };

    let calls = 0;
    const getToken = async (): Promise<string | null> => {
      calls++;
      return calls >= 3 ? 'tok' : null;
    };

    await waitForToken(getToken, 3, 600, trackSleep);

    // 3 attempts → 2 inter-attempt sleeps (no sleep before attempt 1)
    assert.equal(sleepCalls, 2, 'sleep must be called once between each retry, not before the first');
    assert.deepEqual(
      delayValues,
      [600, 600],
      'each retry must pass the configured 600 ms delay to sleep',
    );
  });

  test('does not start the next attempt until its retry delay resolves', async () => {
    let resolveSleep: (() => void) | undefined;
    let calls = 0;
    const getToken = async (): Promise<string | null> => {
      calls++;
      return calls === 1 ? null : 'token-after-delay';
    };
    const trackingSleep = (ms: number) => {
      assert.equal(ms, 600, 'the real retry delay value must be forwarded to sleep');
      return new Promise<void>((resolve) => { resolveSleep = resolve; });
    };

    const resultPromise = waitForToken(getToken, 2, 600, trackingSleep);
    await Promise.resolve();
    await Promise.resolve();

    assert.equal(calls, 1, 'the second attempt must wait for sleep instead of firing immediately');
    assert.ok(resolveSleep, 'a retry sleep must be scheduled after the failed first attempt');

    resolveSleep();
    assert.equal(await resultPromise, 'token-after-delay');
    assert.equal(calls, 2);
  });

  test('resolves with the token even when it arrives on attempt 1 (no null returns)', async () => {
    const getToken = async () => 'instant-token';
    const result = await waitForToken(getToken, 3, 600, noSleep);
    assert.equal(result, 'instant-token');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 2. All 3 attempts return null → waitForToken returns null
// ─────────────────────────────────────────────────────────────────────────────

describe('waitForToken — all attempts fail', () => {
  test('returns null when getToken always returns null', async () => {
    let calls = 0;
    const getToken = async (): Promise<string | null> => { calls++; return null; };

    const result = await waitForToken(getToken, 3, 600, noSleep);

    assert.equal(result, null, 'must return null when every attempt fails');
    assert.equal(calls, 3, 'must exhaust all 3 attempts before giving up');
  });

  test('respects the attempts parameter — stops exactly at the limit', async () => {
    let calls = 0;
    const getToken = async (): Promise<string | null> => { calls++; return null; };

    await waitForToken(getToken, 5, 600, noSleep);
    assert.equal(calls, 5, 'must try exactly 5 times when attempts=5');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 3. Ref-replacement regression — live indirection picks up updated getter
//
// Simulates the React lifecycle: signIn() triggers a re-render which updates
// getTokenRef.current to a new closure over the stored token. The wrapper
// `() => getTokenRef.current()` must pick this up on attempt 2; a direct
// snapshot `getTokenRef.current` would call the stale null-returning closure
// for all three attempts and leave the user stuck.
// ─────────────────────────────────────────────────────────────────────────────

describe('waitForToken — live ref indirection picks up updated getter after signIn', () => {
  test('returns token when the ref is replaced with a real getter on attempt 2', async () => {
    // Simulate a ref object whose .current starts as a null-returning function,
    // then is swapped to a token-returning function after the first call
    // (mirrors: signIn() → React re-render → getTokenRef.current updated).
    const ref = { current: async (): Promise<string | null> => null };

    let callCount = 0;
    // The wrapper passed to waitForToken — reads ref.current on every call.
    const liveGetter = () => ref.current();

    // On the first call leave the ref as-is (returns null).
    // After that, swap to a token-returning function (simulates re-render).
    const originalCurrent = ref.current;
    ref.current = async () => {
      callCount++;
      if (callCount === 1) {
        // First attempt: still null — signIn hasn't committed yet
        ref.current = async () => 'post-signIn-token'; // swap for next call
        return null;
      }
      return 'post-signIn-token';
    };

    const result = await waitForToken(liveGetter, 3, 600, noSleep);

    assert.equal(result, 'post-signIn-token', 'must return the token once the ref is updated');
    assert.equal(callCount, 1, 'first attempt should have fired exactly once via the original getter');
  });

  test('snapshot of ref.current (the anti-pattern) always returns null — proves indirection is necessary', async () => {
    // This test documents the bug that the indirection fixes.
    // Capturing getTokenRef.current directly snapshots the stale closure.
    const ref = { current: async (): Promise<string | null> => null };

    // Swap the ref after construction — simulates post-signIn re-render
    const snapshot = ref.current; // ← anti-pattern: captured once
    ref.current = async () => 'post-signIn-token';

    // Calling the snapshot always returns null even though ref.current changed
    const result = await snapshot();
    assert.equal(result, null, 'a snapshot of the ref misses post-signIn updates and always returns null');

    // The live indirection reads the updated ref
    const liveResult = await ref.current();
    assert.equal(liveResult, 'post-signIn-token', 'live indirection correctly sees the updated getter');
  });

  test('waitForToken with snapshot anti-pattern exhausts all attempts despite ref update', async () => {
    const ref = { current: async (): Promise<string | null> => null };
    // Snapshot before swap — the bug
    const staleGetter = ref.current;
    // Simulate re-render: ref is now updated
    ref.current = async () => 'post-signIn-token';

    // Using the stale getter means all 3 attempts return null
    const result = await waitForToken(staleGetter, 3, 600, noSleep);
    assert.equal(result, null, 'stale snapshot misses the ref update and exhausts all retries returning null');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// 4. Source-level checks — correct error messages in sign-up.tsx
// ─────────────────────────────────────────────────────────────────────────────

describe('sign-up.tsx — error message wiring', () => {
  test('offers an email fallback after recoverable SMS delivery failures', () => {
    assert.ok(
      signUpSrc.includes('shouldOfferEmailFallback(e, channel)'),
      'sign-up.tsx must recognize recoverable SMS delivery failures separately from other errors',
    );
    assert.ok(
      signUpSrc.includes('Send via email instead') && signUpSrc.includes("sendOtp('email')"),
      'sign-up.tsx must offer an actionable email fallback after an SMS delivery failure',
    );
    assert.ok(
      signUpSrc.includes('channel: otpChannel'),
      'sign-up.tsx must verify using the channel that delivered the code',
    );
  });

  test('contains a session-specific error distinct from the sign-in error', () => {
    // The session error must mention "session" and must be different from the
    // generic sign-in message.
    assert.ok(
      signUpSrc.toLowerCase().includes('session'),
      'sign-up.tsx must contain a session-specific error message for exhausted token retries',
    );
  });

  test('contains the sign-in error message for a non-OK verify-otp response', () => {
    assert.ok(
      signUpSrc.includes("couldn't sign you in") ||
        signUpSrc.includes("could not sign you in"),
      "sign-up.tsx must contain the sign-in error message for non-OK verify-otp responses",
    );
  });

  test('session error and sign-in error are distinct strings', () => {
    // Extract both message substrings and confirm they differ.
    const sessionMatch = signUpSrc.match(/['"](.*?session.*?)['"]/i);
    const signInMatch = signUpSrc.match(/['"](.*?sign you in.*?)['"]/i);

    assert.ok(sessionMatch, 'sign-up.tsx must contain a quoted session-related error string');
    assert.ok(signInMatch, 'sign-up.tsx must contain a quoted sign-in error string');
    assert.notEqual(
      sessionMatch![1],
      signInMatch![1],
      'session error and sign-in error must be different messages',
    );
  });

  test('uses waitForToken from lib/tokenRetry via live ref indirection', () => {
    assert.ok(
      signUpSrc.includes('waitForToken'),
      'sign-up.tsx must call waitForToken to poll for the session token after signIn()',
    );
    assert.ok(
      signUpSrc.includes("from '@/lib/tokenRetry'") ||
        signUpSrc.includes('from "@/lib/tokenRetry"'),
      "sign-up.tsx must import waitForToken from '@/lib/tokenRetry'",
    );
    // The call must pass an arrow-function wrapper so each retry reads the ref
    // live (picks up the updated getToken after React re-renders following signIn).
    // waitForToken(getTokenRef.current, ...) would snapshot the stale closure.
    assert.ok(
      signUpSrc.includes('() => getTokenRef.current()'),
      "sign-up.tsx must pass '() => getTokenRef.current()' to waitForToken — not getTokenRef.current directly",
    );
  });

  test('uses TOKEN_RETRY_ATTEMPTS and TOKEN_RETRY_DELAY_MS constants', () => {
    assert.ok(
      signUpSrc.includes('TOKEN_RETRY_ATTEMPTS'),
      'sign-up.tsx must pass TOKEN_RETRY_ATTEMPTS to waitForToken',
    );
    assert.ok(
      signUpSrc.includes('TOKEN_RETRY_DELAY_MS'),
      'sign-up.tsx must pass TOKEN_RETRY_DELAY_MS to waitForToken',
    );
  });

  test('passes TOKEN_RETRY_DELAY_MS as waitForToken’s delay argument', () => {
    assert.match(
      signUpSrc,
      /waitForToken\(\s*\(\)\s*=>\s*getTokenRef\.current\(\)\s*,\s*TOKEN_RETRY_ATTEMPTS\s*,\s*TOKEN_RETRY_DELAY_MS\s*\)/s,
      'sign-up.tsx must pass TOKEN_RETRY_DELAY_MS as the third (delayMs) argument to waitForToken',
    );
  });

  test('router.replace("/") call exists for successful navigation', () => {
    assert.ok(
      signUpSrc.includes("router.replace('/')") ||
        signUpSrc.includes('router.replace("/")'),
      "sign-up.tsx must call router.replace('/') when the token is successfully obtained",
    );
  });
});
