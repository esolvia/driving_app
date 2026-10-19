/**
 * Web-bundle isolation guard for the tilt sensor (#1169).
 *
 * Metro follows static requires regardless of runtime Platform.OS guards, so
 * the universal map screen must never reference expo-sensors directly — only
 * the platform-split adapter (lib/tiltSensor.ts native / tiltSensor.web.ts
 * no-op) may. If map.tsx (or the web adapter) ever gains a direct reference,
 * expo-sensors lands in the web bundle and can break the web build.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const root = join(__dirname, '..');

/** True when source actually imports/requires expo-sensors (comments don't count). */
const referencesExpoSensors = (src: string): boolean =>
  /require\(['"]expo-sensors['"]\)/.test(src) || /from ['"]expo-sensors['"]/.test(src) || /import\(['"]expo-sensors['"]\)/.test(src);

test('map.tsx never references expo-sensors directly', () => {
  const src = readFileSync(join(root, 'app/map.tsx'), 'utf8');
  assert.ok(!referencesExpoSensors(src), 'map.tsx must go through lib/tiltSensor, not expo-sensors');
  assert.ok(src.includes("from '@/lib/tiltSensor'"), 'map.tsx should use the platform-split tilt adapter');
});

test('web adapter exists and is a no-op with no native imports', () => {
  const webPath = join(root, 'lib/tiltSensor.web.ts');
  assert.ok(existsSync(webPath), 'lib/tiltSensor.web.ts must exist for Metro platform resolution');
  const src = readFileSync(webPath, 'utf8');
  assert.ok(!referencesExpoSensors(src), 'web adapter must not touch expo-sensors');
  assert.ok(/return null/.test(src), 'web adapter subscribeTilt must be a no-op returning null');
});

test('native adapter keeps its require lazy (inside the function)', () => {
  const src = readFileSync(join(root, 'lib/tiltSensor.ts'), 'utf8');
  const topLevelImport = /^import .*expo-sensors/m.test(src);
  assert.ok(!topLevelImport, 'expo-sensors must be lazily required, never top-level imported');
  assert.ok(src.includes("require('expo-sensors')"), 'native adapter should lazily require expo-sensors');
});
