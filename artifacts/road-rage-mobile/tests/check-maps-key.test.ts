import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';

// CJS module; keep this a relative require (no @/ alias — see esbuild note).
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { classifyResponse, runCheck, maskKey } = require('../scripts/check-maps-key.js');

const silentLog = { warn: () => {}, log: () => {}, error: () => {} };

function tmpAppJson(apiKey?: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maps-key-'));
  const file = path.join(dir, 'app.json');
  fs.writeFileSync(
    file,
    JSON.stringify({
      expo: {
        android: {
          package: 'com.example.app',
          config: apiKey === undefined ? {} : { googleMaps: { apiKey } },
        },
      },
    }),
  );
  return file;
}

const VALID_KEY = 'AIza' + 'A'.repeat(35);

function fetchReturning(body: unknown) {
  return async () => ({ json: async () => body });
}

test('classifyResponse: OK passes', () => {
  assert.equal(classifyResponse({ status: 'OK' }).verdict, 'pass');
  assert.equal(classifyResponse({ status: 'ZERO_RESULTS' }).verdict, 'pass');
});

test('classifyResponse: billing-disabled REQUEST_DENIED fails', () => {
  const r = classifyResponse({
    status: 'REQUEST_DENIED',
    error_message: 'You must enable Billing on the Google Cloud Project at ...',
  });
  assert.equal(r.verdict, 'fail');
});

test('classifyResponse: invalid key fails', () => {
  const r = classifyResponse({
    status: 'REQUEST_DENIED',
    error_message: 'The provided API key is invalid.',
  });
  assert.equal(r.verdict, 'fail');
});

test('classifyResponse: Android-restriction denial is a conditional pass with warning', () => {
  const r = classifyResponse({
    status: 'REQUEST_DENIED',
    error_message:
      'API keys with Android application restrictions cannot be used with this API.',
  });
  assert.equal(r.verdict, 'pass-with-warning');
  assert.match(r.reason, /Maps SDK for Android/);
});

test('classifyResponse: API-restriction denial is a conditional pass with warning', () => {
  const r = classifyResponse({
    status: 'REQUEST_DENIED',
    error_message: 'This API key is not authorized to use this API.',
  });
  assert.equal(r.verdict, 'pass-with-warning');
});

test('classifyResponse: OVER_DAILY_LIMIT fails closed (can mean billing/payment failure)', () => {
  const r = classifyResponse({ status: 'OVER_DAILY_LIMIT' });
  assert.equal(r.verdict, 'fail');
  assert.match(r.reason, /billing/i);
});

test('classifyResponse: OVER_QUERY_LIMIT fails closed', () => {
  const r = classifyResponse({ status: 'OVER_QUERY_LIMIT', error_message: 'quota exceeded' });
  assert.equal(r.verdict, 'fail');
});

test('classifyResponse: unknown REQUEST_DENIED fails closed', () => {
  const r = classifyResponse({ status: 'REQUEST_DENIED', error_message: 'mystery denial' });
  assert.equal(r.verdict, 'fail');
});

test('classifyResponse: malformed response fails closed', () => {
  assert.equal(classifyResponse(null).verdict, 'fail');
  assert.equal(classifyResponse({}).verdict, 'fail');
});

test('classifyResponse: unexpected status fails closed', () => {
  assert.equal(classifyResponse({ status: 'INVALID_REQUEST' }).verdict, 'fail');
});

test('runCheck: accepted key returns ok', async () => {
  const result = await runCheck({
    appJsonPath: tmpAppJson(VALID_KEY),
    fetchImpl: fetchReturning({ status: 'OK' }),
    log: silentLog,
  });
  assert.equal(result.ok, true);
});

test('runCheck: denied key blocks with actionable message', async () => {
  const result = await runCheck({
    appJsonPath: tmpAppJson(VALID_KEY),
    fetchImpl: fetchReturning({
      status: 'REQUEST_DENIED',
      error_message: 'You must enable Billing on the Google Cloud Project',
    }),
    log: silentLog,
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /console\.cloud\.google\.com/);
  assert.match(result.message, /Refusing to kick the build/);
});

test('runCheck: missing key blocks', async () => {
  const result = await runCheck({
    appJsonPath: tmpAppJson(undefined),
    fetchImpl: fetchReturning({ status: 'OK' }),
    log: silentLog,
  });
  assert.equal(result.ok, false);
});

test('runCheck: malformed key blocks without calling Google', async () => {
  let called = false;
  const result = await runCheck({
    appJsonPath: tmpAppJson('not-a-real-key'),
    fetchImpl: (async () => {
      called = true;
      return { json: async () => ({ status: 'OK' }) };
    }) as never,
    log: silentLog,
  });
  assert.equal(result.ok, false);
  assert.equal(called, false);
});

test('runCheck: network failure fails closed', async () => {
  const result = await runCheck({
    appJsonPath: tmpAppJson(VALID_KEY),
    fetchImpl: async () => {
      throw new Error('ECONNRESET');
    },
    log: silentLog,
  });
  assert.equal(result.ok, false);
  assert.match(result.message, /Failing closed/);
});

test('runCheck: sends Android package identity header', async () => {
  let seenHeaders: Record<string, string> = {};
  await runCheck({
    appJsonPath: tmpAppJson(VALID_KEY),
    fetchImpl: (async (_url: string, opts: { headers: Record<string, string> }) => {
      seenHeaders = opts.headers;
      return { json: async () => ({ status: 'OK' }) };
    }) as never,
    log: silentLog,
  });
  assert.equal(seenHeaders['X-Android-Package'], 'com.example.app');
});

test('maskKey never reveals the middle of the key', () => {
  const masked = maskKey(VALID_KEY);
  assert.ok(masked.length < 20);
  assert.ok(!masked.includes('A'.repeat(20)));
});
