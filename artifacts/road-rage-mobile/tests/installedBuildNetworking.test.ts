/**
 * Installed-build networking guard (Task: fresh phone install must reach prod).
 *
 * Background: all prior installed builds failed every network call because
 * EXPO_PUBLIC_DOMAIN was undefined on EAS build machines, so API_BASE became
 * "https://undefined/api". The fix bakes EXPO_PUBLIC_DOMAIN into eas.json
 * build profiles. These tests guard against regression:
 *
 *  1. Every profile in eas.json "build" defines env.EXPO_PUBLIC_DOMAIN
 *     (a new profile without it would silently ship a broken build).
 *  2. No mobile source hardcodes the dev domain (.replit.dev) or localhost
 *     into API calls.
 *
 * The live prod smoke-checks (HTTPS probes of the sign-up/onboard endpoints)
 * live in tests/smoke/prodNetworking.smoke.ts and run via `pnpm test:smoke`
 * so the default unit suite stays hermetic when offline.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const root = join(__dir, '..');

// ---------------------------------------------------------------------------
// 1. eas.json build profiles must bake EXPO_PUBLIC_DOMAIN
// ---------------------------------------------------------------------------
const eas = JSON.parse(readFileSync(join(root, 'eas.json'), 'utf8'));
const PROD_DOMAIN = 'drive-directions.replit.app';

test('eas.json has at least one build profile', () => {
  const profiles = Object.keys(eas.build ?? {});
  assert.ok(profiles.length > 0, 'expected build profiles in eas.json');
});

test('every eas.json build profile defines env.EXPO_PUBLIC_DOMAIN', () => {
  for (const [name, profile] of Object.entries<any>(eas.build ?? {})) {
    const domain = profile?.env?.EXPO_PUBLIC_DOMAIN;
    assert.ok(
      typeof domain === 'string' && domain.length > 0,
      `build profile "${name}" is missing env.EXPO_PUBLIC_DOMAIN — ` +
        'installed builds from this profile would call https://undefined/api',
    );
    assert.ok(
      !domain.includes('replit.dev'),
      `build profile "${name}" points EXPO_PUBLIC_DOMAIN at a temporary ` +
        `.replit.dev dev domain (${domain}); use the production domain`,
    );
    assert.equal(
      domain,
      PROD_DOMAIN,
      `build profile "${name}" EXPO_PUBLIC_DOMAIN should be ${PROD_DOMAIN}`,
    );
  }
});

// ---------------------------------------------------------------------------
// 2. No hardcoded dev domain / localhost in app or lib source
// ---------------------------------------------------------------------------
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(entry)) out.push(p);
  }
  return out;
}

test('no mobile source hardcodes .replit.dev or localhost for API calls', () => {
  const files = [...walk(join(root, 'app')), ...walk(join(root, 'lib'))];
  const offenders: string[] = [];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    // Flag literal dev/localhost origins. Allow comments mentioning them is
    // still unsafe to distinguish cheaply, so any occurrence is flagged —
    // keep dev-domain references out of shipped mobile source entirely.
    if (/\.replit\.dev/.test(src) || /https?:\/\/localhost/.test(src) || /127\.0\.0\.1/.test(src)) {
      offenders.push(f.replace(root + '/', ''));
    }
  }
  assert.deepEqual(
    offenders,
    [],
    `hardcoded dev domain or localhost found in: ${offenders.join(', ')} — ` +
      'installed builds cannot reach these; derive URLs from EXPO_PUBLIC_DOMAIN',
  );
});
