// iOS maps stance: the app uses the default react-native-maps provider,
// which is Apple Maps on iOS — no API key or ios.config.googleMapsApiKey
// is needed. These tests catch two regressions:
//  1. Someone adds an iOS Google Maps key blindly (dead config, implies a
//     provider switch nobody made).
//  2. Someone switches the map to PROVIDER_GOOGLE on iOS without adding the
//     required key/config — that would only surface on real iPhones.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';

const baseConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '..', 'app.json'), 'utf8'),
).expo;

test('app.json declares no iOS googleMapsApiKey (Apple Maps default needs none)', () => {
  assert.equal(baseConfig?.ios?.config?.googleMapsApiKey, undefined);
});

test('the app never uses PROVIDER_GOOGLE — if this fails, iOS now needs a Google Maps key', () => {
  const roots = ['app', 'components', 'lib'].map((d) =>
    path.resolve(__dirname, '..', d),
  );
  const offenders: string[] = [];
  const walk = (dir: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(tsx?|jsx?)$/.test(entry.name)) {
        if (fs.readFileSync(full, 'utf8').includes('PROVIDER_GOOGLE')) {
          offenders.push(full);
        }
      }
    }
  };
  roots.forEach(walk);
  assert.deepEqual(
    offenders,
    [],
    'PROVIDER_GOOGLE found — iOS now needs ios.config.googleMapsApiKey in ' +
      'app.json (mirror the Android key) plus test coverage: ' +
      offenders.join(', '),
  );
});
