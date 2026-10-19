import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  resolveCompanionPortraitUrl,
  selectCompanionPortraitSource,
} from '../lib/companionPortraitDisplay';

const testDir = dirname(fileURLToPath(import.meta.url));
const appDir = join(testDir, '../app');
const componentsDir = join(testDir, '../components');
const mapSource = readFileSync(join(appDir, 'map.tsx'), 'utf8');
const modalSource = readFileSync(join(componentsDir, 'BuddyPortraitModal.tsx'), 'utf8');
const routeSheetSource = readFileSync(join(componentsDir, 'RouteBottomSheet.tsx'), 'utf8');

test('a reloaded object-storage portrait is preferred over the bundled portrait', () => {
  const storedPath = '/api/storage/objects/companion-portraits/42/persisted.png';
  const resolvedUrl = resolveCompanionPortraitUrl(storedPath);

  assert.ok(resolvedUrl?.endsWith(storedPath));
  assert.deepEqual(
    selectCompanionPortraitSource(resolvedUrl, null, 123),
    { uri: resolvedUrl },
  );
});

test('a failed or legacy temporary portrait falls back to the bundled portrait', () => {
  const storedPath = '/api/storage/objects/companion-portraits/42/persisted.png';
  const resolvedUrl = resolveCompanionPortraitUrl(storedPath);

  assert.equal(resolveCompanionPortraitUrl('https://oaidalleapiprodscus.blob.core.windows.net/expired.png'), null);
  assert.equal(selectCompanionPortraitSource(resolvedUrl, resolvedUrl, 123), 123);
});

test('map hydration and every buddy surface share the persisted portrait fallback', () => {
  assert.ok(
    mapSource.includes('portraitUrl: resolveCompanionPortraitUrl(profile.portrait_url)'),
    'profile reload must carry the sanitized stored portrait into map state',
  );
  assert.ok(
    mapSource.includes('selectCompanionPortraitSource('),
    'map must prefer the permanent portrait before the bundled asset',
  );
  assert.ok(
    mapSource.includes('onTalkPortraitError={handleBuddyPortraitError}'),
    'route TALK portraits must report remote image failures',
  );
  assert.ok(
    mapSource.includes('onPortraitError={handleBuddyPortraitError}'),
    'buddy modal and floating portrait must report remote image failures',
  );
  assert.ok(
    modalSource.includes('onError={onPortraitError}'),
    'the large buddy card must fall back when the remote image fails',
  );
  assert.ok(
    routeSheetSource.match(/onError=\{onPortraitError\}/g)?.length === 2,
    'both route TALK portrait variants must fall back on image failure',
  );
});