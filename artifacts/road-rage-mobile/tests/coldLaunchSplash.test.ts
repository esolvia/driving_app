import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const testDir = dirname(fileURLToPath(import.meta.url));
const indexSource = readFileSync(join(testDir, '../app/index.tsx'), 'utf8');

test('cold launch keeps the branded splash visible while either provider hydrates', () => {
  assert.match(indexSource, /import \{ Feather \} from '@expo\/vector-icons';/);
  assert.match(indexSource, /testID="cold-launch-splash"/);
  assert.match(indexSource, /testID="cold-launch-logo"[\s\S]*<Feather name="navigation"/);
  assert.match(indexSource, /testID="cold-launch-brand"[\s\S]*SHOTGUN NAVIGATOR/);

  const hydrationGate = indexSource.indexOf('if (!isLoaded || !hydrated || fadeStarted.current) return;');
  const splash = indexSource.indexOf('testID="cold-launch-splash"');
  assert.ok(hydrationGate >= 0, 'the transition must be guarded by both hydration flags');
  assert.ok(splash > hydrationGate, 'splash must be the fallback when either flag is false');
});

test('cold launch does not redirect until auth and rage hydration both finish', () => {
  const gateStart = indexSource.indexOf('if (!isLoaded || !hydrated || fadeStarted.current) return;');
  const redirectStart = indexSource.indexOf('if (redirectHref) return <Redirect', gateStart);
  const transitionBlock = indexSource.slice(gateStart, redirectStart);

  assert.match(transitionBlock, /const target: Href = !isSignedIn[\s\S]*\? '\/\(auth\)\/onboard'/);
  assert.match(transitionBlock, /: consented \? '\/map' : '\/\(wizard\)\/step1'/);
  assert.match(transitionBlock, /if \(finished\) setRedirectHref\(target\)/);
  assert.doesNotMatch(
    indexSource.slice(0, gateStart),
    /<Redirect\b/,
    'no redirect may run before the shared hydration gate',
  );
});