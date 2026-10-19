/**
 * Regression checks for the speed-limit polling effect. When a trip ends,
 * origin is cleared; React must run this effect's cleanup so no old interval
 * keeps calling the speed-limit API or commits an in-flight response.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

function speedLimitEffectSource(): string {
  const marker = '// speed limit polling (#40)';
  const start = mapSrc.indexOf(marker);
  assert.notStrictEqual(start, -1, 'Expected the speed limit polling effect in map.tsx');

  const end = mapSrc.indexOf('// speeding check', start);
  assert.notStrictEqual(end, -1, 'Expected the speeding check after the speed limit polling effect');

  return mapSrc.slice(start, end);
}

test('speed-limit poll tracks origin so trip-end cleanup runs', () => {
  const effect = speedLimitEffectSource();

  assert.match(
    effect,
    /}, \[driveMode,\s*origin\]\);/,
    'Expected speed-limit useEffect dependencies to include origin, so clearing origin at trip end runs cleanup',
  );
});

test('speed-limit poll cleanup cancels in-flight work and clears its interval', () => {
  const effect = speedLimitEffectSource();

  assert.match(
    effect,
    /return \(\) => \{\s*cancelled = true;\s*clearInterval\(id\);\s*\};/,
    'Expected speed-limit cleanup to set cancelled = true alongside clearInterval(id)',
  );
});

test('speed-limit API responses check cancelled before updating state', () => {
  const effect = speedLimitEffectSource();

  assert.match(
    effect,
    /if \(!cancelled\) setSpeedLimitMph\(mph\);/,
    'Expected fetchSpeedLimit responses to check !cancelled before setSpeedLimitMph',
  );
});