import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  shouldOfferEmailFallback,
  requestOtpCode,
  type OtpFetch,
} from '../lib/sendOtp';

const testDir = dirname(fileURLToPath(import.meta.url));
const signUpSource = readFileSync(join(testDir, '../app/(auth)/sign-up.tsx'), 'utf8');

const RATE_LIMIT_MESSAGE = 'Too many code requests. Please wait 10 minutes before trying again.';
const SMS_FAILURE_MESSAGE = "We couldn't send a code by SMS — please contact support.";

async function errorFromRequest(fetchImpl: OtpFetch): Promise<Error> {
  try {
    await requestOtpCode('https://example.test', '15551234567', fetchImpl);
    assert.fail('requestOtpCode should reject a failed send-OTP response');
  } catch (caught: unknown) {
    assert.ok(caught instanceof Error);
    return caught;
  }
}

test('sign-up renders the rate-limit message verbatim for a 429 send-OTP response', async () => {
  const mockFetch: OtpFetch = async () => ({
    ok: false,
    status: 429,
    json: async () => ({ error: RATE_LIMIT_MESSAGE }),
  });

  const error = await errorFromRequest(mockFetch);

  assert.equal(
    error.message,
    RATE_LIMIT_MESSAGE,
    'the rate-limit-specific error Text must not fall through to a generic network error',
  );
});

test('sign-up renders the contact-support message for a 502 SMS delivery failure', async () => {
  const mockFetch: OtpFetch = async () => ({
    ok: false,
    status: 502,
    json: async () => ({ error: SMS_FAILURE_MESSAGE }),
  });

  const error = await errorFromRequest(mockFetch);

  assert.equal(
    error.message,
    SMS_FAILURE_MESSAGE,
    'the SMS delivery failure must direct the driver to contact support',
  );
  assert.equal(shouldOfferEmailFallback(error, 'sms'), true);
});

test('sign-up offers email recovery for an SMS 500 response', async () => {
  const mockFetch: OtpFetch = async () => ({
    ok: false,
    status: 500,
    json: async () => ({ error: 'Server error' }),
  });

  const error = await errorFromRequest(mockFetch);

  assert.equal(shouldOfferEmailFallback(error, 'sms'), true);
});

test('sign-up offers email recovery when the SMS request throws', async () => {
  const mockFetch: OtpFetch = async () => {
    throw new Error('network unavailable');
  };

  const error = await errorFromRequest(mockFetch);

  assert.equal(shouldOfferEmailFallback(error, 'sms'), true);
});

test('sign-up passes production request errors to its visible error Text', () => {
  assert.match(
    signUpSource,
    /await requestOtpCode\(API_BASE,\s*digits\)/,
    'the screen must use the production request function covered above',
  );
  assert.match(
    signUpSource,
    /catch \(e: any\) \{[\s\S]{0,240}setError\(e\.message \?\? 'Failed to send code\. Try again\.'\)/,
    'the screen must put request errors into its rendered error state',
  );
  assert.match(
    signUpSource,
    /<Text style=\{styles\.error\}>\{error\}<\/Text>/,
    'the send-OTP error state must be rendered verbatim on the sign-up screen',
  );
});