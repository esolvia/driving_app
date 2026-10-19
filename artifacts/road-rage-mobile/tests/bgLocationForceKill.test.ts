/**
 * Foreground-service force-kill safety.
 *
 * Problem: if the user force-kills the app from the Android recents tray while
 * a drive is active, the OS kills the entire app process. The concern is that
 * the "Navigation is running" notification could be orphaned — visible in the
 * status bar with no running service behind it.
 *
 * Why it doesn't happen here:
 *   expo-location's `startLocationUpdatesAsync` with a `foregroundService`
 *   option creates an Android foreground service that runs INSIDE the app's
 *   own process (it is NOT a separately declared <service> with a different
 *   process attribute). When Android kills the app process via force-stop,
 *   it also kills every thread and service living in that process, and the OS
 *   automatically cancels all notifications owned by those services.
 *
 *   There is no START_STICKY / restart-on-kill flag, no TaskManager hook that
 *   survives process death, and no standalone service declaration that could
 *   be restarted by the OS after the force-kill.
 *
 * What is tested here:
 *   1. Source assertions — confirm the implementation never adds a restart
 *      hook (START_STICKY pattern, second defineTask, independent startService)
 *      and that the foregroundService config lives inside
 *      startLocationUpdatesAsync options, not as a standalone service call.
 *   2. Teardown wiring — stopBackgroundLocation() is called from both
 *      stopDrive() and the map component's unmount cleanup, so every normal
 *      exit path also clears the notification before the OS needs to.
 *   3. Post-kill restart safety — the generation counter (_gen) ensures
 *      that if the OS or Expo runtime somehow re-delivers a stale task event
 *      after a restart, startBackgroundLocation cannot leave tracking alive
 *      without a matching new trip.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dir = dirname(fileURLToPath(import.meta.url));

const bgSrc  = readFileSync(join(__dir, '../lib/backgroundLocation.ts'), 'utf8');
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

// ── 1. In-process service: no standalone restart hooks ────────────────────────

test('foregroundService config lives inside startLocationUpdatesAsync options — not a standalone service call', () => {
  // The foregroundService block must appear as an option object passed to
  // startLocationUpdatesAsync, never as a bare startService() call.
  const startIdx = bgSrc.indexOf('startLocationUpdatesAsync');
  assert.ok(startIdx !== -1, 'startLocationUpdatesAsync must be present');

  // foregroundService: { ... } must appear after startLocationUpdatesAsync
  const fsIdx = bgSrc.indexOf('foregroundService:', startIdx);
  assert.ok(
    fsIdx !== -1,
    'foregroundService config must be an option passed to startLocationUpdatesAsync — ' +
    'a standalone startService() call could survive process restarts and orphan the notification',
  );

  // The foregroundService block must NOT appear before startLocationUpdatesAsync
  const fsBefore = bgSrc.indexOf('foregroundService:');
  assert.ok(
    fsBefore >= startIdx,
    'foregroundService: must only appear inside startLocationUpdatesAsync options, not before it',
  );
});

test('backgroundLocation.ts has no START_STICKY or startService pattern that could survive force-kill', () => {
  assert.ok(
    !bgSrc.includes('START_STICKY'),
    'START_STICKY must not appear in backgroundLocation.ts — a sticky service restarts after force-kill and re-shows the notification',
  );
  assert.ok(
    !bgSrc.includes('startService('),
    'startService() must not appear in backgroundLocation.ts — only expo-location\'s managed service is permitted',
  );
  assert.ok(
    !bgSrc.includes('startForegroundService('),
    'startForegroundService() must not appear — the foreground service must be managed by expo-location, not invoked directly',
  );
});

test('backgroundLocation.ts has exactly one TaskManager.defineTask call — no restart hook', () => {
  // A second defineTask for the same task name would act as a restart guard
  // that could re-arm background tracking after a process restart.
  const occurrences = (bgSrc.match(/defineTask\s*\(/g) ?? []).length;
  assert.strictEqual(
    occurrences,
    1,
    `Expected exactly 1 TaskManager.defineTask call in backgroundLocation.ts, found ${occurrences}. ` +
    'A second call could register a service-restart hook that survives force-kill.',
  );
});

test('backgroundLocation.ts registers the GPS-fix handler task, not a service-restart task', () => {
  // The single defineTask call must be for BG_LOCATION_TASK (GPS fixes), not
  // for any "restart" or "boot" receiver name.
  // Use the call-site form (with opening paren) to skip any comment mentions.
  const defineTaskIdx = bgSrc.indexOf('defineTask(');
  assert.ok(defineTaskIdx !== -1, 'defineTask( call must be present');

  // The task name must appear in the first argument — scan 150 chars after the call site.
  const afterDefine = bgSrc.slice(defineTaskIdx, defineTaskIdx + 150);
  assert.ok(
    afterDefine.includes('BG_LOCATION_TASK'),
    'The single defineTask call must reference BG_LOCATION_TASK, not a separate restart task — ' +
    'a boot-receiver task would survive process death',
  );
});

// ── 2. Teardown wiring: normal paths clear the notification before force-kill ──

test('stopBackgroundLocation is called inside stopDrive in map.tsx', () => {
  // The drive-end path must call stopBackgroundLocation so the notification
  // clears on normal trip completion — the user should never need to force-kill.
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback');
  assert.ok(stopDriveIdx !== -1, 'stopDrive must be defined as a useCallback in map.tsx');

  // Find the next occurrence of the function body's end — search for
  // stopBackgroundLocation between stopDrive and the next top-level declaration.
  const stopBgIdx = mapSrc.indexOf('stopBackgroundLocation()', stopDriveIdx);
  assert.ok(
    stopBgIdx !== -1,
    'stopBackgroundLocation() must be called somewhere after stopDrive is defined in map.tsx',
  );

  // Confirm it appears within ~350 lines of stopDrive (i.e. inside the callback)
  const linesBetween = mapSrc.slice(stopDriveIdx, stopBgIdx).split('\n').length;
  assert.ok(
    linesBetween <= 350,
    `stopBackgroundLocation() must be inside stopDrive (≤350 lines after it), ` +
    `but it appears ${linesBetween} lines later — it may have been moved outside the callback`,
  );
});

test('stopDrive is called in a useEffect cleanup so unmounting the map also stops the service', () => {
  // If the component unmounts (e.g. deep link navigates away mid-drive),
  // the cleanup must still call stopDrive → stopBackgroundLocation.
  assert.ok(
    mapSrc.includes('stopDriveOnUnmountRef.current()'),
    'map.tsx must call stopDriveOnUnmountRef.current() in a useEffect cleanup — ' +
    'this ensures stopBackgroundLocation fires on unmount, not only on explicit drive end',
  );
  assert.ok(
    mapSrc.includes('useEffect(() => () => stopDriveOnUnmountRef.current(), [])'),
    'The unmount cleanup must be a useEffect with an empty dep array calling stopDriveOnUnmountRef.current() — ' +
    'missing means a component remount or navigation-away could leave the foreground service running',
  );
});

test('setBackgroundLocationHandler(null) is called before stopBackgroundLocation in stopDrive', () => {
  // Detaching the handler first ensures no in-flight GPS fix is dispatched
  // into a dead drive context after the service teardown begins.
  const handlerNullIdx = mapSrc.indexOf('setBackgroundLocationHandler(null)');
  const stopBgIdx      = mapSrc.indexOf('stopBackgroundLocation()');

  assert.ok(handlerNullIdx !== -1, 'setBackgroundLocationHandler(null) must appear in map.tsx');
  assert.ok(stopBgIdx !== -1,      'stopBackgroundLocation() must appear in map.tsx');
  assert.ok(
    handlerNullIdx < stopBgIdx,
    'setBackgroundLocationHandler(null) must come before stopBackgroundLocation() in the source — ' +
    'otherwise a GPS fix delivered between the two calls dispatches into a null drive context',
  );
});

// ── 3. Post-restart safety: stale task events can't re-arm tracking ───────────

test('stopBackgroundLocation bumps _gen synchronously before any async work', () => {
  // If the app is restarted by the OS after a force-kill (e.g. via a
  // notification tap), the JS module reloads with _gen = 0. Any in-flight
  // startBackgroundLocation from before the kill is gone. But if somehow a
  // stale task event arrives, the gen mismatch prevents it from keeping the
  // service alive.
  //
  // The synchronous _gen++ in stopBackgroundLocation is the critical line:
  // it must fire before any await so that concurrent start calls see it.
  const stopFnIdx   = bgSrc.indexOf('export async function stopBackgroundLocation');
  const genBumpIdx  = bgSrc.indexOf('_gen++', stopFnIdx);
  const firstAwait  = bgSrc.indexOf('await', stopFnIdx);

  assert.ok(stopFnIdx  !== -1, 'stopBackgroundLocation must be exported');
  assert.ok(genBumpIdx !== -1, '_gen++ must be in stopBackgroundLocation');
  assert.ok(firstAwait !== -1, 'stopBackgroundLocation must have at least one await');
  assert.ok(
    genBumpIdx < firstAwait,
    '_gen++ must appear BEFORE the first await in stopBackgroundLocation — ' +
    'only a synchronous bump guarantees in-flight startBackgroundLocation calls are cancelled',
  );
});

test('module-scope _gen resets to 0 on fresh process start — no ghost gen from previous session', () => {
  // After a force-kill, the JS engine reloads and _gen starts at 0.
  // This means there is no risk of a prior session's gen value persisting
  // and accidentally blocking a valid new trip.
  assert.ok(
    bgSrc.includes('let _gen = 0'),
    'Expected: let _gen = 0 at module scope — _gen must initialise at 0 on every fresh process start, ' +
    'never persisted to AsyncStorage or a file that could carry over from a force-killed session',
  );

  // Confirm _gen is NOT read from or written to AsyncStorage / localStorage
  assert.ok(
    !bgSrc.includes('AsyncStorage') && !bgSrc.includes('localStorage'),
    '_gen must live only in module memory, never in AsyncStorage or localStorage — ' +
    'a persisted gen value could ghost-block a new trip after the app restarts from force-kill',
  );
});

// ── 4. Notification body wording — surface for manual verification ─────────────

test('foreground-service notification body is present and references the app name', () => {
  // Smoke-check that the notification title and body are still wired in.
  // If a refactor accidentally removed the foregroundService block the
  // Android service would launch without a notification title, which Android
  // 12+ rejects by ANR-ing the app.
  assert.ok(
    bgSrc.includes('notificationTitle'),
    'foregroundService options must include a notificationTitle',
  );
  assert.ok(
    bgSrc.includes('notificationBody'),
    'foregroundService options must include a notificationBody',
  );
  assert.ok(
    bgSrc.includes('Shotgun Navigator'),
    'notificationTitle must reference the app name "Shotgun Navigator" — ' +
    'an empty or wrong title causes Android 12+ to reject the foreground service start',
  );
});
