/**
 * Source-level wiring tests for the active-trip resume/clear lifecycle.
 *
 * These confirm three production contracts in map.tsx without rendering the
 * React component (which is impossible in this Node test environment):
 *
 *   1. stopDrive always calls clearActiveTrip so a normal trip-end never
 *      leaves a stale snapshot that could surface as a ghost resume prompt.
 *
 *   2. The GPS arrival path calls stopDrive(destName), which transitively
 *      clears the snapshot — arrival is never an orphaned code path.
 *
 *   3. The resume-prompt effect guards on driveModeRef.current !== 'none'
 *      (and on destinationRef.current being falsy) before showing the Alert,
 *      so a driver who already started a new trip never sees the old prompt.
 *
 * Pattern mirrors jerkClusterReset.test.ts — read map.tsx source, assert the
 * critical identifiers are present, and fail loudly if they are removed.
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

// ── 1. stopDrive clears the active-trip snapshot ─────────────────────────────

test('stopDrive calls clearActiveTrip so the snapshot never outlives the trip', () => {
  // The clearActiveTrip() call must appear inside the stopDrive useCallback
  // body, before any early return, so EVERY trip-end path clears it.
  // We locate the stopDrive declaration and assert clearActiveTrip is the
  // first substantial call after it.
  const stopDriveIdx = mapSrc.indexOf('const stopDrive = useCallback(');
  assert.ok(stopDriveIdx !== -1, 'stopDrive useCallback declaration not found in map.tsx');

  // Find the clearActiveTrip call that follows it (within 500 chars)
  const window = mapSrc.slice(stopDriveIdx, stopDriveIdx + 500);
  assert.ok(
    window.includes('clearActiveTrip()'),
    'clearActiveTrip() must be called inside stopDrive to prevent stale resume prompts',
  );
});

test('stopDrive comment documents the bulletproofing intent for clearActiveTrip', () => {
  // The comment anchors the call so future developers understand why it is
  // there and do not accidentally move it below an early-return guard.
  assert.ok(
    mapSrc.includes('resume snapshot must never outlive the trip'),
    'Expected the clearActiveTrip intent comment in stopDrive body',
  );
});

// ── 2. GPS arrival path reaches stopDrive (transitively clears snapshot) ─────

test('GPS arrival calls stopDrive(destName) when ARRIVE_CONSECUTIVE threshold is met', () => {
  // The arrival block delegates to the production debounce and calls stopDrive
  // with the destination's shortName once that helper reports arrival.
  // Both sides of the pattern must be present.
  assert.ok(
    mapSrc.includes("if (arrivalState === 'arrived')"),
    'Production arrival-state guard not found',
  );
  assert.ok(
    mapSrc.includes('stopDrive(destName)'),
    'stopDrive(destName) call at arrival not found — arrival would not clear the active-trip snapshot',
  );
});

// ── 3. Resume prompt is suppressed when a drive is already active ─────────────

test('resume-prompt effect bails out when driveModeRef.current is not "none"', () => {
  // The guard must use the ref (not the state) so a drive started during the
  // 2.5s startup delay is also caught.
  assert.ok(
    mapSrc.includes("driveModeRef.current !== 'none'"),
    "driveModeRef.current !== 'none' guard not found in map.tsx",
  );
});

test('resume-prompt effect also bails out when destinationRef is already set', () => {
  // Combined guard: an active destination (even without driveMode) means the
  // driver has already picked something new — suppress the stale prompt.
  const resumeWindow = (() => {
    const idx = mapSrc.indexOf('Resume your trip?');
    assert.ok(idx !== -1, '"Resume your trip?" alert text not found in map.tsx');
    // Look backward up to 400 chars for the guard
    return mapSrc.slice(Math.max(0, idx - 400), idx);
  })();
  assert.ok(
    resumeWindow.includes('destinationRef.current'),
    'destinationRef.current check not found near the Resume your trip? alert',
  );
});

test('resume-prompt effect uses the ref form (driveModeRef) not the state (driveMode)', () => {
  // Using the state value would race: a drive started during the 2.5s delay
  // would not yet be reflected in the closure's captured driveMode value.
  // The guard that sits just before the Alert must reference the ref.
  const alertIdx = mapSrc.indexOf("'Resume your trip?'");
  assert.ok(alertIdx !== -1, '"Resume your trip?" alert not found');
  const guardWindow = mapSrc.slice(Math.max(0, alertIdx - 300), alertIdx);
  assert.ok(
    guardWindow.includes('driveModeRef.current'),
    'Guard before Resume alert must read driveModeRef.current (ref), not driveMode (state)',
  );
  // Sanity: the plain-state variable "driveMode !== 'none'" must NOT be the
  // guard in that same window (that would be the stale-closure form).
  const stateGuardCount = (guardWindow.match(/driveMode\s*!==\s*['"]none['"]/g) ?? []).length;
  assert.equal(
    stateGuardCount,
    0,
    'Guard window must not use driveMode (state) — ref form required to avoid stale closure',
  );
});

// ── 4. saveActiveTrip useEffect only runs during a live GPS drive ─────────────

test('saveActiveTrip useEffect has an early return when driveMode is not "gps"', () => {
  // The useEffect that refreshes the active-trip snapshot must bail out
  // immediately when driveMode !== 'gps'.  Without this guard a simulated
  // drive would write a snapshot that loadActiveTrip would later surface as a
  // ghost resume prompt — even though no real GPS trip was ever in progress.
  //
  // Strategy: locate the useEffect whose dep array includes both driveMode and
  // nextStepIdx (the snapshot-refresh effect), then confirm the early-return
  // guard appears before the saveActiveTrip() call inside that window.
  const saveCallIdx = mapSrc.indexOf('saveActiveTrip({');
  assert.ok(saveCallIdx !== -1, 'saveActiveTrip({ call not found in map.tsx');

  const preamble = mapSrc.slice(0, saveCallIdx);
  const useEffectIdx = preamble.lastIndexOf('useEffect(');
  assert.ok(useEffectIdx !== -1, 'No enclosing useEffect found before saveActiveTrip call');

  const effectBody = mapSrc.slice(useEffectIdx, saveCallIdx);

  // The guard must be present in the window between the useEffect open and
  // the saveActiveTrip call.
  assert.ok(
    effectBody.includes("driveMode !== 'gps'"),
    "saveActiveTrip useEffect must early-return when driveMode !== 'gps' to prevent simulated drives from writing a resumable snapshot",
  );
});

test('saveActiveTrip useEffect guard uses the state variable (driveMode), not a ref', () => {
  // The snapshot-refresh effect lists driveMode in its dependency array, so
  // React will re-run it on every mode change — the state variable is always
  // current here (no stale-closure risk unlike the async resume-prompt path).
  // Using the ref inside this effect would be needlessly indirect and harder
  // to read; confirm the state form is what gates the early return.
  const saveCallIdx = mapSrc.indexOf('saveActiveTrip({');
  assert.ok(saveCallIdx !== -1, 'saveActiveTrip({ call not found in map.tsx');

  const preamble = mapSrc.slice(0, saveCallIdx);
  const useEffectIdx = preamble.lastIndexOf('useEffect(');
  assert.ok(useEffectIdx !== -1, 'No enclosing useEffect found before saveActiveTrip call');

  const effectBody = mapSrc.slice(useEffectIdx, saveCallIdx);

  // The guard must use the plain state variable, not the ref.
  assert.ok(
    effectBody.includes("driveMode !== 'gps'"),
    "Guard must use driveMode state variable (not driveModeRef.current) inside the dep-tracked useEffect",
  );
});

// ── 5. Dismiss / "No, start fresh" path clears the snapshot ──────────────────

test('resume-prompt cancel button (No, start fresh) calls clearActiveTrip so dismissal clears the snapshot', () => {
  // If clearActiveTrip() is removed from the cancel handler the snapshot
  // survives the dismissal and will reappear on the next cold start within
  // the 30-minute window. The call must be inside the onPress of the
  // "No, start fresh" button, which sits inside the Resume your trip? Alert.
  const alertIdx = mapSrc.indexOf("'Resume your trip?'");
  assert.ok(alertIdx !== -1, '"Resume your trip?" alert not found in map.tsx');

  // Find the "No, start fresh" button within the Alert's forward body.
  const alertForwardWindow = mapSrc.slice(alertIdx, alertIdx + 500);
  const noFreshRelIdx = alertForwardWindow.indexOf('No, start fresh');
  assert.ok(
    noFreshRelIdx !== -1,
    '"No, start fresh" button not found near the Resume your trip? alert',
  );

  // Scope clearActiveTrip() to the onPress arrow function of that specific
  // button. We extract a 200-char window starting at "No, start fresh" —
  // wide enough to contain `onPress: () => { clearActiveTrip()... }` but
  // narrow enough to exclude unrelated handlers in adjacent buttons.
  const buttonWindow = alertForwardWindow.slice(noFreshRelIdx, noFreshRelIdx + 200);
  assert.ok(
    buttonWindow.includes('onPress'),
    '"No, start fresh" button must have an onPress handler',
  );
  assert.ok(
    buttonWindow.includes('clearActiveTrip()'),
    'clearActiveTrip() must be called inside the "No, start fresh" onPress handler — not elsewhere in the Alert — to prevent the snapshot reappearing on the next cold start',
  );
});
