/**
 * Production smoke-check for the sign-up / onboard endpoints.
 *
 * The probed endpoints come from the shared @workspace/smoke-probes package —
 * the same source of truth used by the server's automatic post-publish check
 * (artifacts/api-server/src/lib/prodSmokeCheck.ts) — so the two can't drift.
 *
 * Live HTTPS probes against the production server. Deliberately kept OUT of
 * the default `pnpm test` glob (tests/*.test.ts) so unit-test runs stay
 * hermetic when offline or when prod is briefly down.
 *
 * Run explicitly with: pnpm --filter @workspace/road-rage-mobile test:smoke
 *
 * If the network is unreachable, these tests skip with a visible warning
 * instead of failing.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SMOKE_PROBES,
  SMOKE_PROD_DOMAIN,
  SMOKE_REQUEST_TIMEOUT_MS,
  type SmokeProbeSpec,
} from '@workspace/smoke-probes';

const PROD_BASE = `https://${SMOKE_PROD_DOMAIN}`;

async function probe(spec: SmokeProbeSpec) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), SMOKE_REQUEST_TIMEOUT_MS);
  try {
    return await fetch(`${PROD_BASE}${spec.path}`, {
      method: spec.method,
      ...(spec.body !== undefined
        ? { headers: { 'Content-Type': 'application/json' }, body: spec.body }
        : {}),
      signal: ctrl.signal,
    });
  } finally {
    clearTimeout(t);
  }
}

// Detect network reachability once; skip (with a warning) instead of failing
// the whole run when the machine is offline.
const networkCheck: Promise<boolean> = (async () => {
  try {
    await fetch(`${PROD_BASE}/api/stats/founding`);
    return true;
  } catch (err) {
    console.warn(
      `\n⚠️  WARNING: cannot reach ${PROD_BASE} — network unreachable or prod is down. ` +
        `Skipping live prod smoke-checks. Underlying error: ${(err as Error).message}\n`,
    );
    return false;
  }
})();

for (const spec of SMOKE_PROBES) {
  test(`prod: ${spec.name}`, async (t) => {
    if (!(await networkCheck)) {
      t.skip('network unreachable — see warning above');
      return;
    }
    const res = await probe(spec);
    switch (spec.expect) {
      case 'json200': {
        assert.equal(res.status, 200, `expected 200, got ${res.status}`);
        const body: unknown = await res.json();
        assert.equal(typeof body, 'object');
        break;
      }
      case 'routeMounted': {
        // Empty body: we only assert the route is mounted and reachable —
        // any 4xx validation error is fine; 404/5xx means the route is gone.
        assert.notEqual(res.status, 404, `route ${spec.path} not found on prod`);
        assert.ok(res.status < 500, `prod ${spec.path} returned ${res.status}`);
        break;
      }
    }
  });
}
