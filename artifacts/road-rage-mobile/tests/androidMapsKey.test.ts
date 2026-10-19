// Confirms the Android Google Maps API key survives config changes.
// Installed Android builds hard-crash on launch without
// android.config.googleMaps.apiKey. The key lives statically in app.json —
// Expo Launch (Replit's publish flow) requires static config; a dynamic
// app.config.js breaks its build, so do NOT reintroduce one.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

const root = path.resolve(__dirname, '..');
const baseConfig = JSON.parse(
  fs.readFileSync(path.join(root, 'app.json'), 'utf8'),
).expo;

test('no dynamic app.config.js/ts exists (it breaks the Expo Launch build)', () => {
  assert.ok(!fs.existsSync(path.join(root, 'app.config.js')), 'app.config.js must not exist');
  assert.ok(!fs.existsSync(path.join(root, 'app.config.ts')), 'app.config.ts must not exist');
});

test('app.json has a non-empty android.config.googleMaps.apiKey (missing key = launch crash)', () => {
  const apiKey = baseConfig?.android?.config?.googleMaps?.apiKey;
  assert.equal(typeof apiKey, 'string');
  assert.ok(apiKey.length > 10, 'android googleMaps apiKey is missing or empty');
});

test('other android fields are intact (package, permissions)', () => {
  assert.equal(baseConfig.android?.package, 'com.roadrage.navigator');
  assert.ok(Array.isArray(baseConfig.android?.permissions));
  assert.ok(baseConfig.android.permissions.includes('ACCESS_FINE_LOCATION'));
});
