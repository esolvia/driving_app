import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  requestOtpCode,
  shouldOfferEmailFallback,
  type OtpFetch,
} from '../lib/sendOtp';

const testDir = dirname(fileURLToPath(import.meta.url));
const appDir = join(testDir, '../app');
const indexSource = readFileSync(join(appDir, 'index.tsx'), 'utf8');
const onboardSource = readFileSync(join(appDir, '(auth)/onboard.tsx'), 'utf8');
const signInSource = readFileSync(join(appDir, '(auth)/sign-in.tsx'), 'utf8');
const otpSource = readFileSync(join(appDir, '(auth)/sign-up.tsx'), 'utf8');

type MockResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<Record<string, unknown>>;
};
describe('returning-user email OTP recovery journey', () => {
  test('the live unauthenticated flow exposes the returning-user OTP screen', () => {
    assert.ok(indexSource.includes("if (!isLoaded || !hydrated || fadeStarted.current) return;"));
    assert.match(indexSource, /const target: Href = !isSignedIn[\s\S]*\? '\/\(auth\)\/onboard'/);
    assert.ok(indexSource.includes('if (redirectHref) return <Redirect href={redirectHref} />;'));
    assert.ok(onboardSource.includes("router.push('/(auth)/sign-up')"));
    assert.ok(signInSource.includes('<Redirect href="/(auth)/sign-up" />'));
    assert.ok(otpSource.includes('Send via email instead'));
  });
  const smsFailures: Array<{ label: string; failure: MockResponse | Error }> = [
    {
      label: '502 response',
      failure: {
        ok: false,
        status: 502,
        json: async () => ({ error: "We couldn't send a code by SMS" }),
      },
    },
    {
      label: '500 response',
      failure: {
        ok: false,
        status: 500,
        json: async () => ({ error: 'Server error' }),
      },
    },
    {
      label: 'transport exception',
      failure: new Error('network unavailable'),
    },
  ];

  for (const { label, failure } of smsFailures) {
    test(`SMS ${label} → email send → email verification yields an authenticated session`, async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const responses: Array<MockResponse | Error> = [
      failure,
      {
        ok: true,
        status: 200,
        json: async () => ({ sent: true }),
      },
      {
        ok: true,
        status: 200,
        json: async () => ({
          token: 'email-verified-token',
          user: { id: 42, name: 'Driver', phone: '15550001234' },
        }),
      },
    ];

    const fetchMock: OtpFetch = async (url, init) => {
      requests.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
      const response = responses.shift();
      assert.ok(response, 'the recovery journey must not make unexpected requests');
      if (response instanceof Error) throw response;
      return response;
    };

    let smsError: unknown;
    try {
      await requestOtpCode('https://example.test', '5550001234', fetchMock);
      assert.fail('the initial SMS request must fail');
    } catch (error) {
      smsError = error;
    }
    assert.equal(shouldOfferEmailFallback(smsError, 'sms'), true);

    await requestOtpCode('https://example.test', '5550001234', 'email', fetchMock);

    const verifyResponse = await fetchMock('https://example.test/api/auth/verify-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: '5550001234',
        code: '123456',
        channel: 'email',
      }),
    });
    const auth = await verifyResponse.json() as Record<string, unknown>;

    assert.equal(auth.token, 'email-verified-token');
    assert.deepEqual(
      requests.map((request) => request.body.channel),
      ['sms', 'email', 'email'],
    );
    assert.equal(requests[2].body.name, undefined, 'returning-user verification must use sign-in mode');
    });
  }
});
