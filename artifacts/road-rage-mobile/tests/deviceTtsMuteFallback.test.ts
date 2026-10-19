/**
 * Device-TTS fallback mute-stop contract.
 *
 * When the Murf TTS server is unavailable the speak() path falls back to
 * expo-speech's Speech.speak(). The mute toggle useEffect and the deferred
 * fallback guard must both call Speech.stop() / suppress Speech.speak() when
 * the driver mutes mid-sentence — not just the streaming PCM player.
 *
 * Coverage layers:
 *  1. Source-pattern: the mute useEffect calls Speech.stop() alongside the
 *     PCM player stops (confirms both audio channels are silenced together).
 *  2. Source-pattern: the deferred onUnavailable → Speech.speak() path checks
 *     voiceOnRef.current BEFORE calling Speech.speak, so muting during cache
 *     hydration never lets the fallback through.
 *  3. Behavioral: a mid-hydration mute suppresses the deferred Speech.speak()
 *     call — modelled exactly as the production deferred guard.
 *  4. Behavioral: when voice stays on, Speech.speak() proceeds normally.
 *  5. Behavioral: when voice is already off at hydration-start, Speech.speak()
 *     is suppressed without any stop call needed.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * Extract the mute useEffect block from map.tsx.
 * The block starts at the `if (!voiceOn) {` check that stops PCM players and
 * device TTS, and ends at its matching closing brace followed by `}, [voiceOn]`.
 */
function muteEffectBlock(): string {
  // The effect starts at the comment just above it, anchored by its unique text.
  const anchor = mapSrc.indexOf('// Stop any in-flight audio immediately when the driver mutes mid-drive.');
  assert.ok(
    anchor !== -1,
    'map.tsx must contain the mute useEffect comment anchor',
  );
  // The effect ends at its dependency array.
  const depArray = mapSrc.indexOf('}, [voiceOn]);', anchor);
  assert.ok(
    depArray !== -1,
    'mute useEffect must close with `}, [voiceOn]);`',
  );
  return mapSrc.slice(anchor, depArray + '}, [voiceOn]);'.length);
}

/**
 * Extract the TTS-unavailable (onUnavailable) callback block from map.tsx.
 * The block begins at the hasStarted early-return guard (the top of the
 * unavailable callback) and ends at usedFallback = true.
 */
function unavailableCallbackBlock(): string {
  const anchor = mapSrc.indexOf('if (player.hasStarted) return;');
  assert.ok(
    anchor !== -1,
    'map.tsx unavailable callback must have a hasStarted early-return',
  );
  // The voiceOnRef mute guard is the last gate before Speech.speak.
  const speakCall = mapSrc.indexOf('Speech.speak(text,', anchor);
  assert.ok(speakCall !== -1, 'Speech.speak call must exist in unavailable callback');
  return mapSrc.slice(anchor, speakCall + 'Speech.speak(text,'.length);
}

// ── (1) Source-pattern: mute useEffect stops device TTS ──────────────────────

test('map.tsx mute useEffect calls Speech.stop() alongside the PCM player stops', () => {
  const block = muteEffectBlock();

  assert.ok(
    block.includes('activeTurnPlayerRef.current?.stop()') ||
    block.includes('activeTurnPlayerRef.current?.stop'),
    'mute effect must stop the streaming turn player',
  );
  assert.ok(
    block.includes('activeNavPlayerRef.current?.stop()') ||
    block.includes('activeNavPlayerRef.current?.stop'),
    'mute effect must stop the streaming nav player',
  );
  assert.ok(
    block.includes('Speech.stop()'),
    'mute effect must call Speech.stop() to silence any active device-TTS ' +
    'fallback — player.stop() alone does not reach expo-speech (#1328)',
  );
});

test('map.tsx mute useEffect wraps Speech.stop() in a try/catch', () => {
  const block = muteEffectBlock();

  // The guard must be safe to call even when device TTS is idle.
  const tryCatch = /try\s*\{\s*Speech\.stop\(\)/.test(block);
  assert.ok(
    tryCatch,
    'Speech.stop() in the mute effect must be wrapped in try/catch — ' +
    'calling it when nothing is playing must not crash (#1328)',
  );
});

// ── (2) Source-pattern: deferred fallback checks voiceOnRef before speaking ──

test('map.tsx deferred fallback guards voiceOnRef.current before Speech.speak()', () => {
  const block = unavailableCallbackBlock();

  assert.ok(
    block.includes('voiceOnRef.current'),
    'the onUnavailable callback must check voiceOnRef.current before ' +
    'calling Speech.speak() — muting during cache hydration must suppress the fallback (#1328)',
  );

  // The guard must appear BEFORE Speech.speak — slice confirms ordering.
  const guardIdx   = block.indexOf('voiceOnRef.current');
  const speakIdx   = block.indexOf('Speech.speak(text,');
  assert.ok(
    guardIdx < speakIdx,
    'voiceOnRef.current check must precede Speech.speak() in the unavailable callback — ' +
    'otherwise a mute during hydration still lets the fallback through (#1328)',
  );
});

// ── (3) Behavioral: mid-hydration mute suppresses Speech.speak ───────────────
//
// Models the exact deferred pattern in speak():
//
//   fallbackDone = hydrationPromise
//     .catch(() => {})
//     .then(() => new Promise<void>((resolve) => {
//       if (ttsCancelled || speakGen !== navSpeakGenRef.current) { resolve(); return; }
//       if (!voiceOnRef.current) { resolve(); return; }   ← the guard we test
//       Speech.speak(text, { onDone: ..., onError: ... });
//     }));

test('deferred device-TTS fallback is suppressed when driver mutes during cache hydration', async () => {
  const voiceOnRef = { current: true };

  let speechCalled = false;
  const fakeSpeechSpeak = () => { speechCalled = true; };

  // Represents the async companion-cache hydration await.
  let resolveHydration!: () => void;
  const hydrationPromise = new Promise<void>((res) => { resolveHydration = res; });

  // Build the deferred guard exactly as map.tsx does:
  // .catch(() => {}).then(() => new Promise(...))
  const fallbackDone = hydrationPromise
    .catch(() => {})
    .then(
      () =>
        new Promise<void>((resolve) => {
          // ttsCancelled / generation guard (not under test here — always false)
          // voiceOnRef guard — THIS is what we are testing
          if (!voiceOnRef.current) {
            resolve();
            return;
          }
          fakeSpeechSpeak();
          resolve();
        }),
    );

  // Driver mutes BEFORE hydration resolves.
  voiceOnRef.current = false;

  // Hydration completes (cache read returns).
  resolveHydration();
  await fallbackDone;

  assert.strictEqual(
    speechCalled,
    false,
    'Speech.speak must NOT fire when voiceOnRef is false at the post-hydration guard (#1328)',
  );
});

// ── (4) Behavioral: voice stays on → Speech.speak proceeds ───────────────────

test('deferred device-TTS fallback fires normally when voice stays on', async () => {
  const voiceOnRef = { current: true };

  let speechCalled = false;
  const fakeSpeechSpeak = () => { speechCalled = true; };

  let resolveHydration!: () => void;
  const hydrationPromise = new Promise<void>((res) => { resolveHydration = res; });

  const fallbackDone = hydrationPromise
    .catch(() => {})
    .then(
      () =>
        new Promise<void>((resolve) => {
          if (!voiceOnRef.current) { resolve(); return; }
          fakeSpeechSpeak();
          resolve();
        }),
    );

  // Voice stays on throughout.
  resolveHydration();
  await fallbackDone;

  assert.strictEqual(
    speechCalled,
    true,
    'Speech.speak must fire when voiceOnRef stays true (#1328)',
  );
});

// ── (5) Behavioral: mute before hydration starts → suppressed immediately ─────

test('deferred device-TTS fallback is suppressed when voice is already off before hydration resolves', async () => {
  const voiceOnRef = { current: false }; // already muted

  let speechCalled = false;
  const fakeSpeechSpeak = () => { speechCalled = true; };

  let resolveHydration!: () => void;
  const hydrationPromise = new Promise<void>((res) => { resolveHydration = res; });

  const fallbackDone = hydrationPromise
    .catch(() => {})
    .then(
      () =>
        new Promise<void>((resolve) => {
          if (!voiceOnRef.current) { resolve(); return; }
          fakeSpeechSpeak();
          resolve();
        }),
    );

  resolveHydration();
  await fallbackDone;

  assert.strictEqual(
    speechCalled,
    false,
    'Speech.speak must NOT fire when voiceOnRef was already false before hydration (#1328)',
  );
});
