/**
 * The memorize voice command waits for reverse geocoding before it saves and
 * speaks. A hung network must release that command promptly so map.tsx can use
 * its existing timestamp-label fallback.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  REVERSE_GEOCODE_TIMEOUT_MS,
  reverseGeocodeLabel,
} from '../lib/nav';

const realFetch = globalThis.fetch;

test('reverseGeocodeLabel aborts a hung lookup and returns null', async (t) => {
  t.after(() => {
    globalThis.fetch = realFetch;
  });

  let receivedSignal: AbortSignal | undefined;
  globalThis.fetch = (async (_url: string, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      receivedSignal = init?.signal as AbortSignal | undefined;
      receivedSignal?.addEventListener('abort', () => reject(new Error('aborted')));
    })) as typeof fetch;

  const startedAt = Date.now();
  const label = await reverseGeocodeLabel(40.7128, -74.006);
  const elapsedMs = Date.now() - startedAt;

  assert.equal(label, null);
  assert.equal(receivedSignal?.aborted, true, 'the reverse-geocode request must be aborted');
  assert.ok(
    elapsedMs >= REVERSE_GEOCODE_TIMEOUT_MS - 250 &&
      elapsedMs < REVERSE_GEOCODE_TIMEOUT_MS + 1_500,
    `hung lookup should settle near its ${REVERSE_GEOCODE_TIMEOUT_MS}ms deadline; took ${elapsedMs}ms`,
  );
});