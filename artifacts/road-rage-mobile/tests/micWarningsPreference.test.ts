/**
 * Regression guard for the per-driver wake-word warning preference.
 * Keep imports relative: test-reachable source must not pull React Native
 * through an @/ alias.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');
const contextSrc = readFileSync(join(__dir, '../contexts/RageContext.tsx'), 'utf8');

test('mic warnings default on and persist with the rest of driver settings', () => {
  assert.match(contextSrc, /micWarnings:\s*boolean;/);
  assert.match(contextSrc, /micWarnings:\s*true,/);
  assert.match(contextSrc, /setMicWarnings:\s*\(v:\s*boolean\)\s*=>/);
  assert.match(contextSrc, /setMicWarnings:\s*\(v\)\s*=>\s*persist\(\{\s*\.\.\.settings,\s*micWarnings:\s*v\s*\}\)/);
});

test('settings exposes a separate Mic warnings control', () => {
  assert.match(mapSrc, /testID="mic-warnings-toggle"/);
  assert.match(mapSrc, /MIC WARNINGS/);
  assert.match(mapSrc, /updateMicWarnings\(!micWarnings\)/);
});

test('muting warnings leaves the wake loop alone and no-ops its warning callbacks', () => {
  assert.match(mapSrc, /const wakeIsListening\s*=\s*wakeOn && voiceTurn === 'idle'/);
  assert.match(
    mapSrc,
    /onDeafened:\s*useCallback\(\(\)\s*=>\s*\{\s*if\s*\(!micWarningsRef\.current\)\s*return;/,
  );
  assert.match(
    mapSrc,
    /onSilent:\s*useCallback\(\(\)\s*=>\s*\{\s*if\s*\(!micWarningsRef\.current\)\s*return;/,
  );
  assert.match(
    mapSrc,
    /const showWakeWarning\s*=\s*useCallback\(\(kind: 'deaf' \| 'silent'\)\s*=>\s*\{\s*if\s*\(!micWarningsRef\.current\)\s*return;/,
  );
  assert.match(mapSrc, /if\s*\(!enabled\)\s*\{[\s\S]*?setWakeWarning\(null\);/);
});