/**
 * parkingSignOutGate.test.ts
 *
 * Confirms the loadParkingSpot mount effect in map.tsx is gated so the
 * parking pin cannot reappear after sign-out:
 *   1. The effect skips loading when there is no authenticated user (!user).
 *   2. The async load result is ignored if the effect is cleaned up
 *      (cancelled flag) before the promise resolves.
 *   3. The effect re-runs on auth changes (depends on user auth state),
 *      not a bare [] mount-only dependency.
 *
 * These are source-level checks — the race itself (a brief remount during
 * Clerk session teardown) is not reproducible in Node.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

/** Extract the effect block containing the loadParkingSpot() call. */
function parkingEffect(): string {
  const idx = mapSrc.indexOf('loadParkingSpot().then');
  assert.ok(idx > -1, 'map.tsx must call loadParkingSpot().then on mount');
  // Grab a window around the call — the effect is a handful of lines.
  const start = mapSrc.lastIndexOf('useEffect(', idx);
  assert.ok(start > -1, 'loadParkingSpot call must live inside a useEffect');
  const end = mapSrc.indexOf('}, [', idx);
  assert.ok(end > -1, 'effect must have a dependency array');
  const depsEnd = mapSrc.indexOf(']);', end);
  return mapSrc.slice(start, depsEnd + 3);
}

describe('parking pin sign-out race gate', () => {
  test('effect is gated on the user being authenticated', () => {
    const effect = parkingEffect();
    assert.match(
      effect,
      /if\s*\(\s*!user\s*\)\s*return/,
      'effect must early-return when there is no authenticated user',
    );
  });

  test('async load is cancelled/ignored after cleanup', () => {
    const effect = parkingEffect();
    assert.match(
      effect,
      /let\s+cancelled\s*=\s*false/,
      'effect must declare a cancelled flag',
    );
    assert.match(
      effect,
      /if\s*\(\s*s\s*&&\s*!cancelled\s*\)\s*setParkingSpot\(s\)/,
      'setParkingSpot must be skipped once cancelled',
    );
    assert.match(
      effect,
      /return\s*\(\)\s*=>\s*\{\s*cancelled\s*=\s*true;?\s*\}/,
      'cleanup must set cancelled = true',
    );
  });

  test('effect depends on auth state, not a bare mount-only []', () => {
    const effect = parkingEffect();
    assert.match(
      effect,
      /\},\s*\[\s*!!user\s*\]\)/,
      'dependency array must include the user auth state',
    );
  });

  test('cancelled-flag semantics: late resolve after cleanup is ignored', async () => {
    // Model the effect body to prove the flag actually suppresses the set.
    let stateSet = 0;
    let cancelled = false;
    let resolveLoad!: (s: object | null) => void;
    const load = new Promise<object | null>((r) => { resolveLoad = r; });
    load.then((s) => { if (s && !cancelled) stateSet++; });
    // cleanup runs before the promise resolves
    cancelled = true;
    resolveLoad({ latitude: 1, longitude: 2 });
    await load;
    await new Promise((r) => setImmediate(r));
    assert.strictEqual(stateSet, 0, 'late resolve must not set state after cleanup');
  });
});
