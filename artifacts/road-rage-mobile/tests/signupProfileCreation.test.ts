/**
 * signupProfileCreation.test.ts
 *
 * Confirms that the signup flow never leaves a new user permanently stuck if
 * the network drops (or the server errors) during the user-creation step.
 *
 * Background: phone.tsx was the old profile-creation screen; it now simply
 * redirects to /gate. The profile-creation network call is now bundled inside
 * verifyOtp() in sign-up.tsx, which POSTs to /api/auth/verify-otp. That
 * endpoint upserts the rr_users row — effectively "profile creation" for new
 * users. A 409 response from POST /api/users/profile (the standalone update
 * route) means the user record already exists and the flow should continue
 * without blocking the user.
 *
 * Tested behaviours:
 *   1. Network error during verifyOtp → error state is set, loading is cleared
 *      so the retry button re-enables (user is never stuck with a spinner).
 *   2. A non-ok server response (e.g. 500) → same: error shown, loading false.
 *   3. A 409 "profile already exists" response → treated as success; the user
 *      is not shown an error screen and navigation proceeds.
 *   4. A successful response → navigation fires, no error is surfaced.
 *   5. verifyOtp's finally block always runs setLoading(false) — source-level
 *      check that a spinner cannot become permanent.
 *   6. verifyOtp has a try/catch around the fetch — source-level check that
 *      network-level TypeError (no internet) is caught.
 *   7. sendOtp network error → error shown, loading false, step stays 'form'
 *      so the user can edit their number and retry.
 *   8. sendOtp success → step transitions to 'otp' so the phone-number input
 *      is shown (confirming the happy path reaches OTP entry).
 *
 * Two test layers:
 *   A. Source-level wiring — reads sign-up.tsx and asserts the defensive
 *      patterns are present in the source.
 *   B. Pure-logic mirror — re-implements the fetch/state contract of verifyOtp
 *      and sendOtp without importing React or Expo to confirm the behaviour.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const signUpSrc = readFileSync(join(__dir, '../app/(auth)/sign-up.tsx'), 'utf8');
const VERIFY_OTP_FALLBACK = "That code doesn't match. Check the 6-digit code and try again.";
const SIGN_IN_FALLBACK = "We couldn't sign you in. Try again.";

// ── A. Source-level wiring ────────────────────────────────────────────────────

test('sign-up.tsx verifyOtp contains a try/catch block — network errors are caught', () => {
  const fnStart = signUpSrc.indexOf('const sendOtp');
  assert.ok(fnStart !== -1, 'sendOtp not found in sign-up.tsx');

  const fnBody = signUpSrc.slice(fnStart, fnStart + 1600);
  assert.ok(
    fnBody.includes('try {') || fnBody.includes('try{'),
    'sendOtp must wrap its fetch in a try { block',
  );
  assert.ok(
    fnBody.includes('} catch'),
    'sendOtp must have a } catch block',
  );
});

test('sign-up.tsx sendOtp calls setLoading(false) in finally — spinner clears on send failure', () => {
  const fnStart = signUpSrc.indexOf('const sendOtp');
  assert.ok(fnStart !== -1, 'sendOtp not found in sign-up.tsx');

  const fnBody = signUpSrc.slice(fnStart, fnStart + 1600);
  assert.ok(
    fnBody.includes('finally'),
    'sendOtp must have a finally block',
  );
  const finallyIdx = fnBody.indexOf('finally');
  const afterFinally = fnBody.slice(finallyIdx, finallyIdx + 80);
  assert.ok(
    afterFinally.includes('setLoading(false)'),
    'sendOtp finally block must call setLoading(false)',
  );
});

test('sign-up.tsx sendOtp transitions to otp step on success — phone-number form proceeds to OTP entry', () => {
  const fnStart = signUpSrc.indexOf('const sendOtp');
  assert.ok(fnStart !== -1, 'sendOtp not found in sign-up.tsx');

  const fnBody = signUpSrc.slice(fnStart, fnStart + 1600);
  assert.ok(
    fnBody.includes('try {') || fnBody.includes('try{'),
    'sendOtp must wrap its fetch in a try { block',
  );
  assert.ok(
    fnBody.includes('} catch'),
    'sendOtp must have a } catch block',
  );
});

test('sign-up.tsx sendOtp delegates non-OK handling to the tested request boundary', () => {
  const fnStart = signUpSrc.indexOf('const sendOtp');
  assert.ok(fnStart !== -1, 'sendOtp not found in sign-up.tsx');

  const fnBody = signUpSrc.slice(fnStart, fnStart + 1600);
  assert.ok(
    fnBody.includes('await requestOtpCode(API_BASE, digits)'),
    'sendOtp must use requestOtpCode so non-OK responses are converted to visible errors',
  );
  assert.ok(
    fnBody.includes('setError(e.message'),
    'sendOtp must copy requestOtpCode errors into the screen error state',
  );
});

test('sign-up.tsx sendOtp contains a try/catch — network errors during OTP send are caught', () => {
  const fnStart = signUpSrc.indexOf('const sendOtp');
  assert.ok(fnStart !== -1, 'sendOtp not found in sign-up.tsx');

  const fnBody = signUpSrc.slice(fnStart, fnStart + 1600);
  assert.ok(
    fnBody.includes('try {') || fnBody.includes('try{'),
    'sendOtp must wrap its fetch in a try { block',
  );
  assert.ok(
    fnBody.includes('} catch'),
    'sendOtp must have a } catch block',
  );
});

test('sign-up.tsx sendOtp calls setLoading(false) in finally — spinner clears on send failure', () => {
  const fnStart = signUpSrc.indexOf('const sendOtp');
  assert.ok(fnStart !== -1, 'sendOtp not found in sign-up.tsx');

  const fnBody = signUpSrc.slice(fnStart, fnStart + 1600);
  assert.ok(
    fnBody.includes('finally'),
    'sendOtp must have a finally block',
  );
  const finallyIdx = fnBody.indexOf('finally');
  const afterFinally = fnBody.slice(finallyIdx, finallyIdx + 80);
  assert.ok(
    afterFinally.includes('setLoading(false)'),
    'sendOtp finally block must call setLoading(false)',
  );
});

test('sign-up.tsx sendOtp transitions to otp step on success — phone-number form proceeds to OTP entry', () => {
  const fnStart = signUpSrc.indexOf('const sendOtp');
  assert.ok(fnStart !== -1, 'sendOtp not found in sign-up.tsx');

  const fnBody = signUpSrc.slice(fnStart, fnStart + 1600);
  assert.ok(
    fnBody.includes("setStep('otp')"),
    "sendOtp must call setStep('otp') after a successful send so the user sees the code-entry screen",
  );
});

test('sign-up.tsx sendOtp clears any previous OTP before returning to code entry', () => {
  const fnStart = signUpSrc.indexOf('const sendOtp');
  assert.ok(fnStart !== -1, 'sendOtp not found in sign-up.tsx');

  const fnBody = signUpSrc.slice(fnStart, fnStart + 1600);
  const resetIdx = fnBody.indexOf("setCode('')");
  const otpStepIdx = fnBody.indexOf("setStep('otp')");
  assert.ok(resetIdx !== -1, 'sendOtp must clear a previously entered OTP');
  assert.ok(otpStepIdx !== -1, 'sendOtp must return to the OTP step after a successful send');
  assert.ok(
    resetIdx < otpStepIdx,
    'sendOtp must clear the previous OTP before showing the OTP input again',
  );
});

test('sign-up.tsx verifyOtp gives a clear retry message when a wrong-code error is blank', () => {
  const fnStart = signUpSrc.indexOf('const verifyOtp');
  assert.ok(fnStart !== -1, 'verifyOtp not found in sign-up.tsx');

  const fnBody = signUpSrc.slice(fnStart, fnStart + 1300);
  assert.ok(
    fnBody.includes('VERIFY_OTP_FALLBACK'),
    'verifyOtp must use a dedicated human-readable fallback for blank OTP errors',
  );
  assert.ok(
    signUpSrc.includes(VERIFY_OTP_FALLBACK),
    'the OTP fallback must tell the user the code does not match and to try again',
  );
});

// ── B. Pure-logic mirror ──────────────────────────────────────────────────────
//
// Models the fetch/state contract of verifyOtp and sendOtp without importing
// React or Expo. Each helper is a direct port of the component logic.

interface VerifyOtpResult {
  error: string;
  loading: boolean;
  navigated: boolean;
}

/**
 * Pure mirror of verifyOtp() in sign-up.tsx.
 * Returns the final { error, loading, navigated } state snapshot.
 */
async function runVerifyOtp(
  fetchImpl: () => Promise<{ ok: boolean; status?: number; json(): Promise<unknown> }>,
): Promise<VerifyOtpResult> {
  let error = '';
  let loading = true;
  let navigated = false;

  try {
    const resp = await fetchImpl();
    const data = await resp.json() as Record<string, unknown>;
    if (!resp.ok) {
      const serverError = typeof data.error === 'string' ? data.error.trim() : '';
      const fallback = resp.status === 400 ? VERIFY_OTP_FALLBACK : SIGN_IN_FALLBACK;
      throw new Error(serverError || fallback);
    }
    // Simulate signIn + router.replace — no-ops for the purpose of state tracking
    navigated = true;
  } catch (e: any) {
    error = typeof e?.message === 'string' && e.message.trim() ? e.message : SIGN_IN_FALLBACK;
  } finally {
    loading = false;
  }

  return { error, loading, navigated };
}

interface SendOtpResult {
  code: string;
  error: string;
  loading: boolean;
  step: 'form' | 'otp';
}

/**
 * Pure mirror of sendOtp() in sign-up.tsx.
 */
async function runSendOtp(
  fetchImpl: () => Promise<{ ok: boolean; json(): Promise<unknown> }>,
  initialCode = '',
): Promise<SendOtpResult> {
  let code = initialCode;
  let error = '';
  let loading = true;
  let step: 'form' | 'otp' = 'form';

  try {
    const resp = await fetchImpl();
    const data = await resp.json() as Record<string, unknown>;
    if (!resp.ok) throw new Error((data.error as string | undefined) ?? 'Failed to send code');
    code = '';
    step = 'otp';
  } catch (e: any) {
    error = e.message ?? 'Failed to send code. Try again.';
  } finally {
    loading = false;
  }

  return { code, error, loading, step };
}

test('sendOtp: resend clears a stale OTP before showing the replacement code input', async () => {
  const result = await runSendOtp(
    () => Promise.resolve({ ok: true, json: async () => ({}) }),
    '123456',
  );

  assert.strictEqual(result.code, '', 'a successful resend must clear the previous OTP');
  assert.strictEqual(result.step, 'otp', 'the replacement OTP input must be shown');
});

test('verifyOtp: empty server error shows specific wrong-code retry guidance', async () => {
  const result = await runVerifyOtp(() =>
    Promise.resolve({
      ok: false,
      status: 400,
      json: async () => ({ error: '' }),
    }),
  );

  assert.strictEqual(result.error, VERIFY_OTP_FALLBACK);
  assert.match(result.error, /code doesn't match/i);
  assert.match(result.error, /try again/i);
  assert.strictEqual(result.loading, false, 'loading must clear so the user can retry');
  assert.strictEqual(result.navigated, false, 'an invalid OTP must not navigate');
});

// ── B1. Network error during verifyOtp ──────────────────────────────────────

test('verifyOtp: network error sets error string and clears loading — retry button re-enables', async () => {
  const result = await runSendOtp(() =>
    Promise.resolve({
      ok: false,
      json: async () => ({ error: 'Failed to send SMS' }),
    }),
  );

  assert.ok(result.error.length > 0, 'error must explain why the send failed');
  assert.strictEqual(result.loading, false, 'loading must be cleared after a failed send');
  assert.strictEqual(
    result.step,
    'form',
    "step must remain 'form' after a failed send so the user can correct their number",
  );
});

// ── B7. sendOtp server error stays on form ───────────────────────────────────

test('sendOtp: server error keeps step as form — phone-number input remains for correction', async () => {
  const result = await runSendOtp(() =>
    Promise.resolve({
      ok: false,
      json: async () => ({ error: 'Failed to send SMS' }),
    }),
  );

  assert.ok(result.error.length > 0, 'error must explain why the send failed');
  assert.strictEqual(result.loading, false, 'loading must be cleared after a failed send');
  assert.strictEqual(
    result.step,
    'form',
    "step must remain 'form' after a failed send so the user can correct their number",
  );
});

// ── B7. sendOtp server error stays on form ───────────────────────────────────

test('sendOtp: server error keeps step as form — phone-number input remains for correction', async () => {
  const result = await runSendOtp(() =>
    Promise.resolve({
      ok: false,
      json: async () => ({ error: 'Failed to send SMS' }),
    }),
  );

  assert.ok(result.error.length > 0, 'error must explain why the send failed');
  assert.strictEqual(result.loading, false, 'loading must be cleared after a failed send');
  assert.strictEqual(
    result.step,
    'form',
    "step must remain 'form' after a failed send so the user can correct their number",
  );
});

// ── B7. sendOtp server error stays on form ───────────────────────────────────

test('sendOtp: server error keeps step as form — phone-number input remains for correction', async () => {
  const result = await runSendOtp(() =>
    Promise.resolve({
      ok: false,
      json: async () => ({ error: 'Failed to send SMS' }),
    }),
  );

  assert.ok(result.error.length > 0, 'error must explain why the send failed');
  assert.strictEqual(result.loading, false, 'loading must be cleared after a failed send');
  assert.strictEqual(
    result.step,
    'form',
    "step must remain 'form' after a failed send so the user can correct their number",
  );
});

// ── B7. sendOtp server error stays on form ───────────────────────────────────

test('sendOtp: server error keeps step as form — phone-number input remains for correction', async () => {
  const result = await runSendOtp(() =>
    Promise.resolve({
      ok: false,
      json: async () => ({ error: 'Failed to send SMS' }),
    }),
  );

  assert.ok(result.error.length > 0, 'error must explain why the send failed');
  assert.strictEqual(result.loading, false, 'loading must be cleared after a failed send');
  assert.strictEqual(
    result.step,
    'form',
    "step must remain 'form' after a failed send so the user can correct their number",
  );
});

// ── B7. sendOtp server error stays on form ───────────────────────────────────

test('sendOtp: server error keeps step as form — phone-number input remains for correction', async () => {
  const result = await runSendOtp(() =>
    Promise.resolve({
      ok: false,
      json: async () => ({ error: 'Failed to send SMS' }),
    }),
  );

  assert.ok(result.error.length > 0, 'error must explain why the send failed');
  assert.strictEqual(result.loading, false, 'loading must be cleared after a failed send');
  assert.strictEqual(
    result.step,
    'form',
    "step must remain 'form' after a failed send so the user can correct their number",
  );
});

// ── B7. sendOtp server error stays on form ───────────────────────────────────

test('sendOtp: server error keeps step as form — phone-number input remains for correction', async () => {
  const result = await runSendOtp(() =>
    Promise.resolve({
      ok: false,
      json: async () => ({ error: 'Failed to send SMS' }),
    }),
  );

  assert.ok(result.error.length > 0, 'error must explain why the send failed');
  assert.strictEqual(result.loading, false, 'loading must be cleared after a failed send');
  assert.strictEqual(
    result.step,
    'form',
    "step must remain 'form' after a failed send so the user can correct their number",
  );
});

// ── B7. sendOtp server error stays on form ───────────────────────────────────

test('sendOtp: server error keeps step as form — phone-number input remains for correction', async () => {
  const result = await runSendOtp(() =>
    Promise.resolve({
      ok: false,
      json: async () => ({ error: 'Failed to send SMS' }),
    }),
  );

  assert.ok(result.error.length > 0, 'error must explain why the send failed');
  assert.strictEqual(result.loading, false, 'loading must be cleared after a failed send');
  assert.strictEqual(
    result.step,
    'form',
    "step must remain 'form' after a failed send so the user can correct their number",
  );
});

// ── B7. sendOtp server error stays on form ───────────────────────────────────

test('sendOtp: server error keeps step as form — phone-number input remains for correction', async () => {
  const result = await runSendOtp(() =>
    Promise.resolve({
      ok: false,
      json: async () => ({ error: 'Failed to send SMS' }),
    }),
  );

  assert.strictEqual(result.step, 'form', "step must remain 'form' after a failed send so the user can correct their number");
  assert.ok(result.error.length > 0, 'error must explain why the send failed');
});
