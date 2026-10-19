/**
 * fetchWithRetry (#bulletproofing) — timeout, single bounded retry, and
 * abort semantics for interactive nav fetches in lib/nav.ts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithRetry } from '../lib/nav';

const realFetch = globalThis.fetch;

function mockFetch(impl: (url: string, init?: RequestInit) => Promise<Response>) {
  let calls = 0;
  globalThis.fetch = (async (url: any, init?: any) => {
    calls++;
    return impl(String(url), init);
  }) as typeof fetch;
  return { count: () => calls };
}

function restore() {
  globalThis.fetch = realFetch;
}

const ok = () => new Response('{"ok":true}', { status: 200 });

test('success on first attempt — no retry', async (t) => {
  t.after(restore);
  const m = mockFetch(async () => ok());
  const res = await fetchWithRetry('https://x.test/a');
  assert.equal(res.status, 200);
  assert.equal(m.count(), 1);
});

test('network error retries once, then succeeds', async (t) => {
  t.after(restore);
  let first = true;
  const m = mockFetch(async () => {
    if (first) {
      first = false;
      throw new TypeError('Network request failed');
    }
    return ok();
  });
  const res = await fetchWithRetry('https://x.test/a');
  assert.equal(res.status, 200);
  assert.equal(m.count(), 2);
});

test('5xx retries once; second 5xx is returned (bounded — never a loop)', async (t) => {
  t.after(restore);
  const m = mockFetch(async () => new Response('boom', { status: 503 }));
  const res = await fetchWithRetry('https://x.test/a');
  assert.equal(res.status, 503, 'second transient answer is surfaced, not thrown');
  assert.equal(m.count(), 2);
});

test('429 retries once', async (t) => {
  t.after(restore);
  let first = true;
  const m = mockFetch(async () => {
    if (first) {
      first = false;
      return new Response('slow down', { status: 429 });
    }
    return ok();
  });
  const res = await fetchWithRetry('https://x.test/a');
  assert.equal(res.status, 200);
  assert.equal(m.count(), 2);
});

test('4xx (non-429) is an answer — returned immediately, never retried', async (t) => {
  t.after(restore);
  const m = mockFetch(async () => new Response('nope', { status: 404 }));
  const res = await fetchWithRetry('https://x.test/a');
  assert.equal(res.status, 404);
  assert.equal(m.count(), 1);
});

test('persistent network failure throws after exactly two attempts', async (t) => {
  t.after(restore);
  const m = mockFetch(async () => {
    throw new TypeError('Network request failed');
  });
  await assert.rejects(() => fetchWithRetry('https://x.test/a'), /Network request failed/);
  assert.equal(m.count(), 2);
});

test('timeout aborts the attempt and retries once', async (t) => {
  t.after(restore);
  const m = mockFetch(
    (_url, init) =>
      new Promise<Response>((resolve, reject) => {
        const sig = init?.signal as AbortSignal | undefined;
        if (m.count() === 2) return resolve(ok()); // second attempt: instant success
        // First attempt hangs until the internal timeout aborts it.
        sig?.addEventListener('abort', () => reject(new Error('aborted')));
      }),
  );
  const res = await fetchWithRetry('https://x.test/a', undefined, { timeoutMs: 50 });
  assert.equal(res.status, 200);
  assert.equal(m.count(), 2);
});

test('external abort is honored immediately and never retried', async (t) => {
  t.after(restore);
  const ctrl = new AbortController();
  const m = mockFetch(
    (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        (init?.signal as AbortSignal | undefined)?.addEventListener('abort', () =>
          reject(new Error('user aborted')),
        );
        setTimeout(() => ctrl.abort(), 10);
      }),
  );
  await assert.rejects(() => fetchWithRetry('https://x.test/a', undefined, { signal: ctrl.signal }));
  assert.equal(m.count(), 1, 'caller-driven abort must not burn the retry');
});

test('already-aborted external signal short-circuits without fetching', async (t) => {
  t.after(restore);
  const ctrl = new AbortController();
  ctrl.abort();
  const m = mockFetch(async () => ok());
  await assert.rejects(() => fetchWithRetry('https://x.test/a', undefined, { signal: ctrl.signal }));
  assert.equal(m.count(), 0);
});
