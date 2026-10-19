/**
 * Avatar thumbnail CDN reachability checks.
 *
 * Fires a HEAD request against every AVATAR_CHARACTERS[].thumb URL.
 * Fails the suite if any URL returns a non-2xx status — catching a silent
 * HeyGen CDN rotation before it ships a blank face to users.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 *
 * Note: these tests require outbound network access.  If the CI environment
 * is air-gapped, add `--test-name-pattern` to skip them, or gate on an env
 * var (SKIP_NETWORK_TESTS=1).
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';

import { AVATAR_CHARACTERS } from '../lib/avatars';

const SKIP = process.env['SKIP_NETWORK_TESTS'] === '1';

/**
 * Fire a HEAD request and return the HTTP status code.
 * Falls back to GET if the server rejects HEAD with 405.
 */
async function headStatus(url: string): Promise<number> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000); // 10 s timeout

  try {
    const res = await fetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      // redirect: 'follow' is the default — CDN redirects are fine
    });

    // Some servers return 405 Method Not Allowed for HEAD; retry with GET
    if (res.status === 405) {
      const res2 = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
      });
      return res2.status;
    }

    return res.status;
  } finally {
    clearTimeout(timeout);
  }
}

describe('avatar thumbnail CDN reachability', () => {
  if (SKIP) {
    test('skipped — SKIP_NETWORK_TESTS=1', () => {
      // intentional no-op: network checks disabled by env var
    });
    return;
  }

  for (const avatar of AVATAR_CHARACTERS) {
    test(`${avatar.label} thumb URL returns 2xx — ${avatar.thumb}`, async () => {
      let status: number;
      try {
        status = await headStatus(avatar.thumb);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        assert.fail(
          `Network request failed for avatar "${avatar.label}" (${avatar.thumb}): ${msg}\n` +
            `This usually means the HeyGen CDN URL has been rotated or the domain is unreachable.`,
        );
      }

      assert.ok(
        status >= 200 && status < 300,
        `Avatar "${avatar.label}" thumb returned HTTP ${status} — expected 2xx.\n` +
          `URL: ${avatar.thumb}\n` +
          `The shared quote card will show a grey initial instead of the face.\n` +
          `Update AVATAR_CHARACTERS[].thumb in lib/avatars.ts with the new CDN URL.`,
      );
    });
  }
});
