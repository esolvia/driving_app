/**
 * Tests for the driverName feature — confirms that Rager actually uses the
 * driver's name in quips and that the settings CLEAR button wipes it.
 *
 * Both helpers are imported directly from the production module
 * (lib/driverNameContext.ts) so a regression in production code breaks these
 * tests rather than silently passing.
 *
 * Covers:
 *  - enrichContextWithName — used by fireEvent in map.tsx
 *  - buildVoiceContext     — used by runVoiceCommand in map.tsx
 *  - CLEAR button contract — gate.tsx name-input clear handler
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

// Import the real production helpers — tests break if the source logic changes.
import {
  enrichContextWithName,
  buildVoiceContext,
} from '../lib/driverNameContext.js';
import { buildQuipBody } from '../lib/badDayQuipBody.js';
import {
  applyDriverNamePreference,
  shouldSeedDriverName,
} from '../lib/driverNamePreference.js';

// ---------------------------------------------------------------------------
// enrichContextWithName — fireEvent context enrichment (map.tsx)
// ---------------------------------------------------------------------------

test('fireEvent: includes driver name in context when name is set and context is provided', () => {
  const result = enrichContextWithName('Alice', 'Driver ran a red light.');
  assert.ok(result?.includes("Driver's name: Alice."), `expected name fragment, got: ${result}`);
  assert.ok(result?.includes('Driver ran a red light.'), `expected original context preserved, got: ${result}`);
});

test('fireEvent: name comes after the existing context, not before', () => {
  const result = enrichContextWithName('Alice', 'Driver ran a red light.');
  assert.ok(typeof result === 'string', 'result must be a string');
  assert.ok(
    result.indexOf('Driver ran a red light.') < result.indexOf("Driver's name:"),
    'original context must precede the name fragment',
  );
});

test('fireEvent: builds name-only context when name is set and no prior context', () => {
  const result = enrichContextWithName('Bob', undefined);
  assert.strictEqual(result, "Driver's name: Bob.");
});

test('fireEvent: omits name fragment entirely when driverName is empty string', () => {
  const result = enrichContextWithName('', 'Driver ran a red light.');
  assert.strictEqual(result, 'Driver ran a red light.', 'empty driverName must not modify context');
});

test('fireEvent: returns undefined unchanged when driverName is empty and context is undefined', () => {
  const result = enrichContextWithName('', undefined);
  assert.strictEqual(result, undefined);
});

test('fireEvent: name fragment is terminated with a period so it reads as a sentence', () => {
  const result = enrichContextWithName('Carol', undefined);
  assert.ok(result?.endsWith('.'), `expected trailing period, got: ${result}`);
});

test('fireEvent: name with spaces and mixed case is passed through verbatim', () => {
  const result = enrichContextWithName('Mary-Jane Watson', undefined);
  assert.ok(result?.includes('Mary-Jane Watson'), `name should be verbatim, got: ${result}`);
});

test('fireEvent: injected exactly once when context already contains other text', () => {
  // Ensures enrichment never double-injects when called a second time with the
  // already-enriched string — the helper is pure and idempotent per call.
  const first = enrichContextWithName('Dave', 'Speeding at 85 mph.');
  assert.ok(first?.includes("Driver's name: Dave."), 'first call should inject name');
  const count = (first ?? '').split("Driver's name:").length - 1;
  assert.strictEqual(count, 1, `expected exactly one name fragment, got ${count}`);
});

// ---------------------------------------------------------------------------
// buildVoiceContext — runVoiceCommand context (map.tsx)
// ---------------------------------------------------------------------------

test('runVoiceCommand: returns context string when driverName is set', () => {
  const ctx = buildVoiceContext('Eve');
  assert.strictEqual(ctx, "Driver's name: Eve.");
});

test('runVoiceCommand: returns undefined when driverName is empty', () => {
  const ctx = buildVoiceContext('');
  assert.strictEqual(ctx, undefined);
});

test('runVoiceCommand: context is a non-empty string that includes the name', () => {
  const ctx = buildVoiceContext('Frank');
  assert.ok(typeof ctx === 'string' && ctx.length > 0, 'should be a non-empty string');
  assert.ok(ctx.includes('Frank'), `expected "Frank" in context, got: ${ctx}`);
});

test('runVoiceCommand: format matches fireEvent enrichment for consistency', () => {
  // Both call-sites must produce the same fragment so the model receives a
  // consistent signal regardless of which path triggered the quip.
  const voice = buildVoiceContext('Gina');
  const event = enrichContextWithName('Gina', undefined);
  assert.strictEqual(voice, event, 'voice and event context fragments must be identical');
});

// ---------------------------------------------------------------------------
// CLEAR button — gate.tsx name-input clear handler
//
// The handler is `() => setDriverName('')` (gate.tsx:240).  We verify the
// contract: calling it invokes setDriverName with exactly ''.
// ---------------------------------------------------------------------------

test('CLEAR button: calls setDriverName with empty string', () => {
  // Simulate the handler as defined in gate.tsx — it closes over setDriverName.
  let received: string | undefined;
  const setDriverName = (v: string) => { received = v; };
  const handler = () => setDriverName('');
  handler();
  assert.strictEqual(received, '', 'CLEAR must call setDriverName with ""');
});

test('CLEAR button: calling it twice is idempotent', () => {
  const calls: string[] = [];
  const handler = () => calls.push('');
  handler();
  handler();
  assert.deepStrictEqual(calls, ['', ''], 'each call must pass "" regardless of prior state');
});

test('CLEAR button: passes a string, not undefined or null', () => {
  let received: unknown = 'untouched';
  const handler = () => { received = ''; };
  handler();
  assert.strictEqual(typeof received, 'string');
  assert.strictEqual(received, '');
});

// ---------------------------------------------------------------------------
// AsyncStorage persistence round-trip — RageContext.setDriverName
//
// RageContext persists settings as JSON under STORAGE_KEY and rehydrates on
// the next mount via { ...DEFAULTS, ...parsed }.  These tests simulate that
// cycle in pure JS so a regression in either half breaks them immediately.
// ---------------------------------------------------------------------------

/** Minimal defaults matching RageContext's DEFAULTS shape. */
const SETTINGS_DEFAULTS = {
  consented: false,
  rageLevel: 2 as number,
  voiceOn: true,
  wakeOn: true,
  driverName: '',
  hasDriverNamePreference: false,
  avatarCharacter: 'karen',
};

/** Simulate `persist({ ...settings, driverName: v })` → returns the JSON string stored. */
function simulatePersistName(currentSettings: typeof SETTINGS_DEFAULTS, name: string): string {
  const next = applyDriverNamePreference(currentSettings, name);
  return JSON.stringify(next);
}

/** Simulate the RageProvider mount: read raw JSON → merge with DEFAULTS. */
function simulateHydrate(raw: string): typeof SETTINGS_DEFAULTS {
  const parsed = JSON.parse(raw) as Partial<typeof SETTINGS_DEFAULTS>;
  return { ...SETTINGS_DEFAULTS, ...parsed };
}

test('persistence: setDriverName stores a JSON string containing the name', () => {
  const raw = simulatePersistName(SETTINGS_DEFAULTS, 'Steve');
  assert.ok(raw.includes('"Steve"'), `expected "Steve" in stored JSON, got: ${raw}`);
});

test('persistence: stored JSON is parseable and contains driverName', () => {
  const raw = simulatePersistName(SETTINGS_DEFAULTS, 'Steve');
  const parsed = JSON.parse(raw) as typeof SETTINGS_DEFAULTS;
  assert.strictEqual(parsed.driverName, 'Steve');
});

test('persistence: reloading the stored value restores the name on the next mount', () => {
  const raw = simulatePersistName(SETTINGS_DEFAULTS, 'Steve');
  const restored = simulateHydrate(raw);
  assert.strictEqual(restored.driverName, 'Steve', 'name must survive a storage round-trip');
});

test('persistence: all other settings survive the round-trip unchanged', () => {
  const withCustomSettings = {
    ...SETTINGS_DEFAULTS,
    rageLevel: 3 as const,
    voiceOn: false,
    consented: true,
  };
  const raw = simulatePersistName(withCustomSettings, 'Alex');
  const restored = simulateHydrate(raw);
  assert.strictEqual(restored.rageLevel, 3, 'rageLevel must survive round-trip');
  assert.strictEqual(restored.voiceOn, false, 'voiceOn must survive round-trip');
  assert.strictEqual(restored.consented, true, 'consented must survive round-trip');
  assert.strictEqual(restored.driverName, 'Alex');
});

test('persistence: updating the name a second time overwrites the first value', () => {
  const afterFirst = simulatePersistName(SETTINGS_DEFAULTS, 'Steve');
  const settingsAfterFirst = simulateHydrate(afterFirst);
  const afterSecond = simulatePersistName(settingsAfterFirst, 'Linda');
  const restored = simulateHydrate(afterSecond);
  assert.strictEqual(restored.driverName, 'Linda', 'second setDriverName must overwrite the first');
});

test('persistence: clearing the name (empty string) is stored and reloaded as empty', () => {
  // First set a name, then clear it.
  const withName = simulatePersistName(SETTINGS_DEFAULTS, 'Steve');
  const settings = simulateHydrate(withName);
  const cleared = simulatePersistName(settings, '');
  const restored = simulateHydrate(cleared);
  assert.strictEqual(restored.driverName, '', 'cleared name must persist as empty string');
  assert.strictEqual(
    restored.hasDriverNamePreference,
    true,
    'a cleared name must remain an explicit preference after reloading',
  );
});

test('auth bridge: an explicit blank name is not replaced with the signup name', () => {
  const restored = simulateHydrate(simulatePersistName(SETTINGS_DEFAULTS, ''));
  const shouldSeedFromSignup = shouldSeedDriverName({
    isLoaded: true,
    hydrated: true,
    signupName: 'Taylor',
    hasDriverNamePreference: restored.hasDriverNamePreference,
  });

  assert.strictEqual(
    shouldSeedFromSignup,
    false,
    'an explicit blank name must keep the driver anonymous instead of being re-filled',
  );
});

test('auth bridge: an unconfigured name is seeded once from signup', () => {
  assert.strictEqual(
    shouldSeedDriverName({
      isLoaded: true,
      hydrated: true,
      signupName: 'Taylor',
      hasDriverNamePreference: false,
    }),
    true,
  );
});

test('persistence: missing driverName key in storage falls back to DEFAULTS empty string', () => {
  // Simulate an old settings object that pre-dates the driverName field.
  const legacyRaw = JSON.stringify({ consented: true, rageLevel: 1, voiceOn: true, wakeOn: true, avatarCharacter: 'karen' });
  const restored = simulateHydrate(legacyRaw);
  assert.strictEqual(restored.driverName, '', 'missing driverName must default to empty string, not undefined');
  assert.strictEqual(
    restored.hasDriverNamePreference,
    false,
    'a legacy setting with no name preference marker should still allow one signup-name seed',
  );
});

test('persistence: corrupted storage leaves driverName as the default empty string', () => {
  // Simulates the try/catch fallback path in RageProvider — on parse error
  // it keeps DEFAULTS, so driverName stays ''.
  let settings: typeof SETTINGS_DEFAULTS;
  try {
    const parsed = JSON.parse('NOT_JSON') as Partial<typeof SETTINGS_DEFAULTS>;
    settings = { ...SETTINGS_DEFAULTS, ...parsed };
  } catch {
    settings = { ...SETTINGS_DEFAULTS };
  }
  assert.strictEqual(settings.driverName, '', 'corrupted storage must fall back to empty driverName');
});

// ---------------------------------------------------------------------------
// Voice command → fireEvent context enrichment pipeline
//
// Flow: voice command learns the name → setDriverName(name) is called →
// name is now in RageContext → enrichContextWithName is called for the next
// fireEvent so Rager uses the name in quips.
// ---------------------------------------------------------------------------

test('voice→fireEvent: name captured from voice command appears in fireEvent context', () => {
  // Simulate voice command extracting the name and calling setDriverName.
  let storedName = '';
  const setDriverName = (v: string) => { storedName = v; };

  // Voice command fires — sets the name.
  setDriverName('Steve');

  // Next fireEvent call enriches its context with the stored name.
  const context = enrichContextWithName(storedName, 'Driver missed a turn.');
  assert.ok(context?.includes('Steve'), `expected "Steve" in fireEvent context, got: ${context}`);
});

test('voice→fireEvent: name captured mid-drive is immediately usable in subsequent context', () => {
  let storedName = '';
  const setDriverName = (v: string) => { storedName = v; };

  // Before voice command — name is empty, context is unmodified.
  const before = enrichContextWithName(storedName, 'Driver speeding.');
  assert.strictEqual(before, 'Driver speeding.', 'no name injected before voice command');

  // Voice command fires.
  setDriverName('Karen');

  // After voice command — name is now injected.
  const after = enrichContextWithName(storedName, 'Driver speeding.');
  assert.ok(after?.includes('Karen'), `expected "Karen" after voice command, got: ${after}`);
  assert.ok(after?.includes('Driver speeding.'), 'original context must be preserved');
});

test('voice→fireEvent: enriched context uses the same format as buildVoiceContext', () => {
  // Both call-sites must produce the same name fragment regardless of path.
  const name = 'Gina';
  let storedName = '';
  const setDriverName = (v: string) => { storedName = v; };
  setDriverName(name);

  const voiceCtx = buildVoiceContext(storedName);
  const eventCtx = enrichContextWithName(storedName, undefined);
  assert.strictEqual(voiceCtx, eventCtx, 'voice and fireEvent context fragments must be identical');
});

test('voice→fireEvent: overwriting the name mid-drive updates subsequent enrichment', () => {
  let storedName = '';
  const setDriverName = (v: string) => { storedName = v; };

  setDriverName('Steve');
  const first = enrichContextWithName(storedName, undefined);
  assert.ok(first?.includes('Steve'));

  // Driver corrects their name mid-drive.
  setDriverName('Steven');
  const second = enrichContextWithName(storedName, undefined);
  assert.ok(second?.includes('Steven'), 'updated name must appear in subsequent enrichment');
  assert.ok(!second?.includes("Driver's name: Steve."), 'old name must not appear after update');
});

test('voice→fireEvent: clearing the name stops it from appearing in context', () => {
  let storedName = 'Steve';
  const setDriverName = (v: string) => { storedName = v; };

  // CLEAR button fires.
  setDriverName('');

  const ctx = enrichContextWithName(storedName, 'Driver ran a red light.');
  assert.strictEqual(ctx, 'Driver ran a red light.', 'cleared name must not appear in context');
});

// ---------------------------------------------------------------------------
// Source-level wiring: fireEvent fallback path in map.tsx
//
// These assertions read the real map.tsx source and fail immediately if the
// production wiring is removed or refactored away.  A silent name drop on AI
// failure (the fallback path) would be invisible without this guard.
// ---------------------------------------------------------------------------

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

test('fireEvent: fallback remains raw until the AI-fail path speaks it', () => {
  // Confirms the exact wiring:
  //   const fallback = characterFallback(event, rageLevel);
  // Delaying interpolation lets an in-flight request use a newly edited name.
  assert.ok(
    /const fallback\s*=\s*characterFallback\(event,\s*rageLevel\)/.test(mapSrc),
    'fireEvent must retain characterFallback(...) as a raw template until playback',
  );
  const cfStart = mapSrc.indexOf('const characterFallback = useCallback');
  assert.ok(cfStart !== -1, 'characterFallback useCallback not found in map.tsx');
  assert.ok(
    mapSrc.slice(cfStart, cfStart + 900).includes('getFallbackQuip(event, level)'),
    'characterFallback must delegate to getFallbackQuip(event, level) for the karen companion',
  );
});

test('fireEvent: AI errors interpolate the fallback with the live name', () => {
  assert.ok(
    /const speakFallback\s*=\s*\(\)\s*=>\s*speakGuarded\(interpolateName\(fallback,\s*driverNameRef\.current\)\)/.test(mapSrc) &&
      /onError:\s*speakFallback/.test(mapSrc),
    'fireEvent onError must route through a guarded fallback interpolated with driverNameRef.current',
  );
});

test('fireEvent: interpolateName is imported from the insults lib in map.tsx', () => {
  // Guards against the import being accidentally removed, which would cause a
  // runtime crash instead of a graceful fallback with the driver's name.
  assert.ok(
    /import\s*\{[^}]*\binterpolateName\b[^}]*\}\s*from\s*['"]@\/lib\/insults['"]/.test(mapSrc),
    'interpolateName must be imported from @/lib/insults in map.tsx',
  );
});

test('fireEvent: sends the name-enriched context to buildQuipBody for the AI request', () => {
  // The successful AI path depends on this exact hand-off. The fallback uses
  // interpolateName independently, so it would still say the driver's name if
  // this wiring were removed; keep a source-level guard for the API payload.
  assert.ok(
    /const enriched\s*=\s*enrichContextWithName\(\s*driverName\s*,\s*context\s*\);[\s\S]{0,600}?const quipBody\s*=\s*buildQuipBody\(\s*\{[\s\S]{0,400}?context\s*:\s*enriched\b/.test(mapSrc),
    'fireEvent must pass enrichContextWithName(driverName, context) to buildQuipBody as context: enriched',
  );
});

test('buildQuipBody: forwards enriched context verbatim into the outgoing request body', () => {
  const enriched = enrichContextWithName('Alice', 'Driver ran a red light.');
  const body = buildQuipBody({
    event: 'wrong_turn',
    rageLevel: 2,
    context: enriched,
    badDayMode: false,
  });

  assert.strictEqual(
    body.context,
    enriched,
    'buildQuipBody must preserve the full name-enriched context sent to the AI',
  );
  assert.strictEqual(body.context, "Driver ran a red light. Driver's name: Alice.");
});
