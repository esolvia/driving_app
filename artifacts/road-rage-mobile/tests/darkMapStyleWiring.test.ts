import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

const mapSource = readFileSync(resolve(import.meta.dirname, '../app/map.tsx'), 'utf8');
const styleSource = readFileSync(resolve(import.meta.dirname, '../constants/mapStyle.ts'), 'utf8');

test('native standard map uses the branded Shotgun light style and preserves satellite imagery', () => {
  // The app uses SHOTGUN_MAP_STYLE — a light-blue palette matching the web basemap tint.
  // It is defined locally in map.tsx rather than imported, and requires userInterfaceStyle="light".
  assert.match(mapSource, /const SHOTGUN_MAP_STYLE\s*=\s*\[/, 'SHOTGUN_MAP_STYLE must be defined locally in map.tsx');
  assert.match(mapSource, /userInterfaceStyle="light"/, 'native map must use light UI style to match the Shotgun blue palette');
  assert.match(
    mapSource,
    /customMapStyle=\{mapType === 'standard' \? SHOTGUN_MAP_STYLE : undefined\}/,
    'standard mapType must apply SHOTGUN_MAP_STYLE; satellite/terrain must get no custom style',
  );
  // DARK_MAP_STYLE must not be applied to the map — the user chose the light palette.
  assert.doesNotMatch(
    mapSource,
    /customMapStyle=\{[^}]*DARK_MAP_STYLE/,
    'DARK_MAP_STYLE must not be wired to customMapStyle',
  );
});

test('Shotgun light map palette keeps the required land, road, and water character', () => {
  // SHOTGUN_MAP_STYLE is defined inline in map.tsx — check its key colour decisions.
  assert.match(mapSource, /color: '#eef4fb'/, 'base land should be very light blue');
  assert.match(mapSource, /road\.highway[\s\S]*?color: '#a9c0e2'/, 'highways should be blue-toned');
  assert.match(mapSource, /poi\.park[\s\S]*?color: '#abd6a5'/, 'parks should stay distinct from the blue land');
  assert.match(
    mapSource,
    /featureType: 'water'[\s\S]*?color: '#9cc0ea'/,
    'water should retain its distinct blue tone',
  );
});

test('DARK_MAP_STYLE constant is still well-formed in mapStyle.ts (available for future use)', () => {
  assert.match(styleSource, /color: '#0b0d10'/, 'dark-style land should be near-black');
  assert.match(styleSource, /road\.highway[\s\S]*?color: '#3a2c22'/, 'dark-style highways should be ember-toned');
  assert.match(styleSource, /poi\.business/, 'dark-style street-level business POIs should remain visible');
});