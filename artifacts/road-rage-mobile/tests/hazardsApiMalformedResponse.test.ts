import assert from 'node:assert/strict';
import { test } from 'node:test';

import { reportHazard } from '../lib/hazardsApi';

test('reportHazard logs and returns null when a successful response has no hazard payload', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const warnings: unknown[][] = [];

  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({ saved: true }),
  })) as unknown as typeof fetch;
  console.warn = (...args: unknown[]) => { warnings.push(args); };

  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  });

  const reported = await reportHazard('hazard', 40.7128, -74.006);

  assert.equal(reported, null);
  assert.deepEqual(warnings, [
    ['[hazards] Report endpoint returned a successful response with an invalid hazard payload.'],
  ]);
});

test('reportHazard rejects syntactically valid JSON with a malformed hazard object', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const warnings: unknown[][] = [];
  const validHazard = {
    id: 'hazard-1',
    kind: 'hazard',
    lat: 40.7128,
    lon: -74.006,
    reports: 1,
    createdAt: '2026-08-20T00:00:00.000Z',
  };
  const malformedHazards: Array<[string, unknown]> = [
    ['empty object', {}],
    ['array', []],
    ['empty id', { ...validHazard, id: '' }],
    ['unsupported kind', { ...validHazard, kind: 'pothole' }],
    ['non-finite latitude', { ...validHazard, lat: Number.POSITIVE_INFINITY }],
    ['non-numeric longitude', { ...validHazard, lon: '-74.006' }],
    ['negative report count', { ...validHazard, reports: -1 }],
    ['fractional report count', { ...validHazard, reports: 1.5 }],
    ['invalid timestamp', { ...validHazard, createdAt: 'not-a-date' }],
    ['non-string note', { ...validHazard, note: 123 }],
  ];

  console.warn = (...args: unknown[]) => { warnings.push(args); };
  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  });

  for (const [description, hazard] of malformedHazards) {
    globalThis.fetch = (async () => ({
      ok: true,
      json: async () => ({ hazard }),
    })) as unknown as typeof fetch;

    assert.equal(
      await reportHazard('hazard', 40.7128, -74.006),
      null,
      `${description} must not be accepted as a Hazard`,
    );
  }

  assert.equal(warnings.length, malformedHazards.length);
  for (const warning of warnings) {
    assert.deepEqual(warning, [
      '[hazards] Report endpoint returned a successful response with an invalid hazard payload.',
    ]);
  }
});

test('reportHazard logs and returns null when a successful response contains invalid JSON', async (t) => {
  const originalFetch = globalThis.fetch;
  const originalWarn = console.warn;
  const parseError = new SyntaxError('Unexpected end of JSON input');
  const warnings: unknown[][] = [];

  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => { throw parseError; },
  })) as unknown as typeof fetch;
  console.warn = (...args: unknown[]) => { warnings.push(args); };

  t.after(() => {
    globalThis.fetch = originalFetch;
    console.warn = originalWarn;
  });

  const reported = await reportHazard('hazard', 40.7128, -74.006);

  assert.equal(reported, null);
  assert.deepEqual(warnings, [
    ['[hazards] Report endpoint returned a successful response with invalid JSON.', parseError],
  ]);
});

test('reportHazard returns the reported hazard from a valid successful response', async (t) => {
  const originalFetch = globalThis.fetch;
  const hazard = {
    id: 'hazard-1',
    kind: 'hazard' as const,
    lat: 40.7128,
    lon: -74.006,
    reports: 1,
    createdAt: '2026-08-20T00:00:00.000Z',
  };

  globalThis.fetch = (async () => ({
    ok: true,
    json: async () => ({ hazard }),
  })) as unknown as typeof fetch;

  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  assert.deepEqual(await reportHazard('hazard', 40.7128, -74.006), hazard);
});