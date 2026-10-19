/**
 * End-Navigation silence contract (#endtrip).
 *
 * Two layers:
 *  1. Wrapper that runs the module-mocked playback-epoch unit tests
 *     (tests/playbackEpoch.mocked.ts) in a child node process — they exercise
 *     the REAL lib/audio.ts serial queue: a play() job enqueued before
 *     bumpPlaybackEpoch() resolves 'interrupted' without playing, one created
 *     after the bump plays normally.
 *  2. Source-level guard tests on map.tsx that lock in the wiring a future
 *     speech path could silently regress: every quipMutation speak callback
 *     inside fireEvent must go through speakGuarded (gen-stamped), and
 *     stopDrive must contain bumpPlaybackEpoch() + the pending/verdict/
 *     interrupted ref clears.
 *
 * Why a child process for (1): the mocked tests use node:test's mock.module(),
 * which requires --experimental-test-module-mocks. That flag is rejected in
 * NODE_OPTIONS and the suite's standard runner is plain `tsx --test`, so we
 * spawn one flagged process here instead.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── (1) real lib/audio.ts epoch behavior, in a flagged child process ─────────

test('queued playback is cancelled by bumpPlaybackEpoch (mocked expo-av, real lib/audio.ts)', () => {
  const target = join(__dir, 'playbackEpoch.mocked.ts');
  const res = spawnSync(
    process.execPath,
    // --test-force-exit: lib/audio.ts arms a 45s playback watchdog timer per
    // job; without force-exit the child lingers until those timers fire.
    ['--experimental-test-module-mocks', '--import', 'tsx', '--test', '--test-force-exit', target],
    {
      cwd: join(__dir, '..'),
      encoding: 'utf8',
      timeout: 120_000,
      // Strip the parent test-runner's context vars, otherwise the child
      // detects a recursive node:test run and skips the files entirely.
      env: Object.fromEntries(
        Object.entries(process.env).filter(([k]) => !k.startsWith('NODE_TEST')),
      ) as NodeJS.ProcessEnv,
    },
  );
  const output = `${res.stdout}\n${res.stderr}`;
  assert.strictEqual(
    res.status,
    0,
    `mocked playback-epoch tests failed (exit ${res.status}):\n${output}`,
  );
  assert.match(output, /# fail 0|fail 0/, `expected zero failures:\n${output}`);
  assert.doesNotMatch(output, /# pass 0\b/, `expected at least one passing test:\n${output}`);
});

// ── (2) source-level wiring guards on map.tsx ─────────────────────────────────

/** Extract the full fireEvent useCallback block. */
function fireEventBlock(): string {
  const start = mapSrc.indexOf('const fireEvent = useCallback(');
  assert.ok(start !== -1, 'fireEvent useCallback must exist in map.tsx');
  // The callback ends at its deps array — the next `, [` at column-4 closing.
  const end = mapSrc.indexOf('[rageLevel, speak, addRageEvent', start);
  assert.ok(end !== -1, 'fireEvent deps array must exist (anchor for block extraction)');
  return mapSrc.slice(start, end);
}

/** Extract the full stopDrive useCallback block. */
function stopDriveBlock(): string {
  const start = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(start !== -1, 'stopDrive useCallback must exist in map.tsx');
  const end = mapSrc.indexOf('[deactivateBadDayMode]', start);
  assert.ok(end !== -1, 'stopDrive deps array must exist (anchor for block extraction)');
  return mapSrc.slice(start, end);
}

test('fireEvent captures a generation stamp and defines speakGuarded with a gen check', () => {
  const src = fireEventBlock();
  assert.ok(
    src.includes('const genAtFire = navSpeakGenRef.current;'),
    'fireEvent must capture genAtFire from navSpeakGenRef at fire time',
  );
  assert.ok(
    src.includes('const speakGuarded = (text: string) => {') &&
      src.includes('if (genAtFire !== navSpeakGenRef.current) return;'),
    'speakGuarded must drop speech when the generation has moved on (End Trip)',
  );
});

test('every quipMutation speak callback inside fireEvent goes through speakGuarded', () => {
  const src = fireEventBlock();

  // speakResult (the onSuccess handler) must route through speakGuarded.
  const speakResultIdx = src.indexOf('const speakResult =');
  assert.ok(speakResultIdx !== -1, 'speakResult handler must exist in fireEvent');
  const speakResultBody = src.slice(speakResultIdx, src.indexOf('};', speakResultIdx));
  assert.ok(
    speakResultBody.includes('speakGuarded(text)'),
    'speakResult must call speakGuarded, never speak() directly',
  );

  // Every success/error path of quipMutation must use speakResult or speakGuarded.
  const onSuccessHandlers = [...src.matchAll(/onSuccess:\s*([\w.]+)/g)].map((m) => m[1]);
  assert.ok(onSuccessHandlers.length >= 2, 'fireEvent must wire onSuccess for the first try AND the retry');
  for (const h of onSuccessHandlers) {
    assert.strictEqual(h, 'speakResult', 'every quipMutation onSuccess in fireEvent must be speakResult (gen-guarded)');
  }
  assert.ok(
    src.includes('onError: speakFallback') &&
      src.includes('speakGuarded(interpolateName(fallback, driverNameRef.current))'),
    'the final quipMutation onError fallback must interpolate the live name and go through speakGuarded',
  );
  // mutateAsync (guaranteed path) — resolved quips and final fallback guarded,
  // and the delayed retry re-checks the generation before re-firing.
  assert.ok(
    /mutateAsync\(\{ data: quipBody \}\)\.then\(speakResult\)/.test(src),
    'guaranteed-path mutateAsync .then must use speakResult',
  );
  assert.ok(
    src.includes('if (genAtFire !== navSpeakGenRef.current) return; // trip ended — drop the retry'),
    'the delayed guaranteed retry must re-check the generation before re-firing',
  );

  // No UNGUARDED speak() calls may remain in fireEvent's async quip paths.
  // Allowed direct calls: the one inside speakGuarded's own body, and the
  // deterministic opening line (fires synchronously at fire time, before any
  // End Trip could intervene).
  const stripped = src
    .replace(/const speakGuarded = \(text: string\) => \{[\s\S]*?\};/, '')
    .replace(/speak\(opts\.openingLine, 'nav'\);/, '');
  assert.ok(
    !/(?<![\w.])speak\(/.test(stripped),
    'fireEvent must contain no direct speak() calls outside speakGuarded / the sync opening line — a new speech path here must be gen-guarded',
  );
});

test('stopDrive bumps the nav speech generation and the playback epoch', () => {
  const src = stopDriveBlock();
  assert.ok(
    src.includes('navSpeakGenRef.current += 1;'),
    'stopDrive must bump navSpeakGenRef to invalidate in-flight quips and deferred fallbacks',
  );
  assert.ok(
    src.includes('bumpPlaybackEpoch();'),
    'stopDrive must call bumpPlaybackEpoch() to cancel audio still WAITING in the serial queue',
  );
  assert.ok(
    src.includes('activeNavPlayerRef.current?.stop();'),
    'stopDrive must hard-stop the currently playing nav line',
  );
});

test('stopDrive clears the pending / verdict / interrupted line refs', () => {
  const src = stopDriveBlock();
  for (const line of [
    "navPendingRef.current = '';",
    "navVerdictPendingRef.current = '';",
    "interruptedLineRef.current = '';",
  ]) {
    assert.ok(src.includes(line), `stopDrive must contain: ${line}`);
  }
});

// ── (3) device-TTS fallback silence contract (#1163) ─────────────────────────
// When server TTS is unavailable, speak() falls back to expo-speech via a
// DEFERRED continuation (after the companion-cache read). Speech.stop() cannot
// stop speech that hasn't started yet, so the fallback must check
// navSpeakGenRef at every deferred step — otherwise the robot voice keeps
// talking after End Navigation.

/** Extract the full speak useCallback block. */
function speakBlock(): string {
  const start = mapSrc.indexOf('const speak = useCallback(');
  assert.ok(start !== -1, 'speak useCallback must exist in map.tsx');
  const end = mapSrc.indexOf('[voiceOn]', start);
  assert.ok(end !== -1, 'speak deps array must exist (anchor for block extraction)');
  return mapSrc.slice(start, end);
}

test('speak() captures a generation stamp from navSpeakGenRef', () => {
  const src = speakBlock();
  assert.ok(
    src.includes('const speakGen = navSpeakGenRef.current;'),
    'speak must capture speakGen at call time so End Trip can invalidate deferred fallbacks',
  );
});

test('speak() unavailability callback gen-checks before arming the device-TTS fallback', () => {
  const src = speakBlock();
  const armIdx = src.indexOf('usedFallback = true;');
  assert.ok(armIdx !== -1, 'the unavailability fallback must set usedFallback');
  // The gen check must appear BEFORE the fallback is armed.
  const preArm = src.slice(0, armIdx);
  assert.ok(
    preArm.includes('if (speakGen !== navSpeakGenRef.current) return;'),
    'the unavailability callback must drop the fallback when the generation moved on (End Trip)',
  );
});

test('the deferred continuation re-checks the generation immediately before Speech.speak', () => {
  const src = speakBlock();
  const speechIdx = src.indexOf('Speech.speak(text,');
  assert.ok(speechIdx !== -1, 'the deferred fallback must call Speech.speak');
  const recheckIdx = src.indexOf('if (ttsCancelled || speakGen !== navSpeakGenRef.current) {');
  assert.ok(
    recheckIdx !== -1,
    'the deferred continuation must re-check ttsCancelled + the generation (End Trip can land while the cache read is in flight)',
  );
  assert.ok(
    recheckIdx < speechIdx,
    'the ttsCancelled/generation re-check must run BEFORE Speech.speak, not after',
  );
  // There must be exactly one Speech.speak call in speak() — a second,
  // unguarded device-TTS path here would bypass the contract.
  assert.strictEqual(
    (src.match(/Speech\.speak\(/g) ?? []).length,
    1,
    'speak() must contain exactly one Speech.speak call (the gen-guarded deferred fallback)',
  );
});

test('speak() release path drops queued lines when the generation moved on', () => {
  const src = speakBlock();
  const releaseIdx = src.indexOf('const release = () => {');
  assert.ok(releaseIdx !== -1, 'release() must exist in speak()');
  const releaseBody = src.slice(releaseIdx, src.indexOf('streamSpeak(', releaseIdx));
  assert.ok(
    releaseBody.includes('if (speakGen !== navSpeakGenRef.current) {'),
    'release() must gen-check so replay/verdict/pending lines never speak after End Trip',
  );
});

test('stopDrive stops device TTS and invalidates deferred fallbacks', () => {
  const src = stopDriveBlock();
  assert.ok(
    src.includes('Speech.stop();'),
    'stopDrive must call Speech.stop() to silence device TTS already speaking',
  );
  // Ordering: the gen bump must come before Speech.stop() so a fallback that
  // fires between the two calls is still invalidated by the gen check.
  const genIdx = src.indexOf('navSpeakGenRef.current += 1;');
  const stopIdx = src.indexOf('Speech.stop();');
  assert.ok(
    genIdx !== -1 && genIdx < stopIdx,
    'stopDrive must bump navSpeakGenRef BEFORE Speech.stop() — the bump invalidates fallbacks Speech.stop() cannot reach',
  );
});

test('map.tsx imports bumpPlaybackEpoch from lib/audio', () => {
  assert.match(
    mapSrc,
    /import \{[^}]*bumpPlaybackEpoch[^}]*\} from '@\/lib\/audio'/,
    'bumpPlaybackEpoch must be imported from @/lib/audio in map.tsx',
  );
});
