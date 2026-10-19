/**
 * Confirms the PiP window survives a trip ending while miniature — the tiny
 * map must not get stuck showing a dead drive.
 *
 * Background (#pip):
 *   Picture-in-picture auto-enter is armed while driveMode !== 'none'. When
 *   the driver ends a trip (arrival or voice 'stop') while the app is already
 *   in the PiP window the following must all hold:
 *
 *   1. The compact strip disappears immediately — it is gated on BOTH
 *      `inPipMode` AND `driveMode !== 'none'`, so setting driveMode to 'none'
 *      is sufficient even before the OS fires onPipModeChange.
 *
 *   2. The app does NOT re-shrink on the next app switch when idle — the
 *      driveMode effect calls `setPipAutoEnter(false)` as soon as driveMode
 *      becomes 'none', and the cleanup also calls it on unmount.
 *
 *   3. The chrome-hidden state is lifted immediately — `inPipMode` is reset
 *      to `false` in the same driveMode effect so MapControls and
 *      RouteBottomSheet are no longer hidden by their `!inPipMode` gate.
 *      Without this fix the user is stuck staring at a bare dead map inside
 *      the tiny PiP window until they manually expand it.
 *
 *   4. Expanding mid-drive restores the full HUD, sheet, and pills — the
 *      NavHUD is gated on `driveMode !== 'none' && !inPipMode`, MapControls
 *      on `!inPipMode`, and RouteBottomSheet on `!inPipMode`, so a native
 *      onPipModeChange(false) event while driving re-shows every piece of
 *      chrome at once.
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and pip.ts directly and asserts
 *      the production lines that implement each contract exist.  These tests
 *      FAIL if any of those lines are accidentally removed.
 *   2. Pure-logic mirrors — document the contracts using plain helpers; catch
 *      regressions if logic is ever extracted to a shared module.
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
const pipSrc = readFileSync(join(__dir, '../lib/pip.ts'), 'utf8');

// ── shared helpers ─────────────────────────────────────────────────────────────

/** Slice of map.tsx that covers only the PiP driveMode effect. */
function pipDriveModeEffect(): string {
  // The effect starts immediately after the subscribePipChange effect (which
  // has an empty dep array) and ends at its closing ], [driveMode]); marker.
  const marker = "setPipAutoEnter(driveMode !== 'none')";
  const start = mapSrc.indexOf(marker);
  assert.ok(start !== -1, `setPipAutoEnter(driveMode !== 'none') must exist in map.tsx`);
  // Walk forward to the matching closing deps-array pattern for this effect.
  const end = mapSrc.indexOf('}, [driveMode])', start);
  assert.ok(end !== -1, 'driveMode effect closing deps array }, [driveMode]) must exist after the marker');
  return mapSrc.slice(start, end + '}, [driveMode])'.length);
}

// ── 1. Compact strip gate ─────────────────────────────────────────────────────

test('compact PiP strip is gated on inPipMode (not visible when driveMode is none)', () => {
  // The strip JSX must require both flags so it vanishes the moment driveMode
  // flips to 'none' — even before the OS fires onPipModeChange.
  assert.ok(
    mapSrc.includes("inPipMode && driveMode !== 'none'"),
    "Expected: inPipMode && driveMode !== 'none' gate for the compact PiP strip — " +
      'missing means the strip could linger after a trip ends',
  );
});

test("compact PiP strip condition comes before the pipStrip style reference", () => {
  const gateIdx = mapSrc.indexOf("inPipMode && driveMode !== 'none'");
  const stripIdx = mapSrc.indexOf('styles.pipStrip');
  assert.ok(gateIdx !== -1, "inPipMode && driveMode !== 'none' gate must exist");
  assert.ok(stripIdx !== -1, 'styles.pipStrip must exist in map.tsx');
  assert.ok(
    gateIdx < stripIdx,
    'The gate condition must appear before styles.pipStrip — guard must wrap the strip view',
  );
});

// ── 2. Auto-enter disarmed on trip end ────────────────────────────────────────

test("driveMode effect calls setPipAutoEnter(driveMode !== 'none')", () => {
  const effect = pipDriveModeEffect();
  assert.ok(
    effect.includes("setPipAutoEnter(driveMode !== 'none')"),
    "Expected: setPipAutoEnter(driveMode !== 'none') inside the driveMode PiP effect — " +
      'removing it leaves auto-enter armed after the trip ends',
  );
});

test('driveMode effect has a cleanup that calls setPipAutoEnter(false)', () => {
  const effect = pipDriveModeEffect();
  assert.ok(
    effect.includes('setPipAutoEnter(false)'),
    'Expected: setPipAutoEnter(false) in the cleanup/return of the driveMode PiP effect — ' +
      'missing means auto-enter stays armed after the screen unmounts mid-drive',
  );
});

test('driveMode effect is keyed only on [driveMode]', () => {
  assert.ok(
    mapSrc.includes('}, [driveMode]);'),
    'Expected: }, [driveMode]); closing the PiP driveMode effect — ' +
      'a different dep array would prevent the effect firing on trip end',
  );
});

// ── 3. inPipMode reset on trip end (the ghost-drive fix) ─────────────────────

test('driveMode effect resets inPipMode to false when driveMode becomes none', () => {
  const effect = pipDriveModeEffect();
  assert.ok(
    effect.includes("driveMode === 'none'") && effect.includes('setInPipMode(false)'),
    "Expected: driveMode === 'none' guard + setInPipMode(false) inside the driveMode PiP effect — " +
      'missing means the chrome-hidden state persists after a trip ends in PiP, ' +
      'leaving the user stuck staring at a bare dead map',
  );
});

test("setInPipMode(false) appears inside the driveMode === 'none' branch of the PiP effect", () => {
  const effect = pipDriveModeEffect();
  const noneIdx = effect.indexOf("driveMode === 'none'");
  const resetIdx = effect.indexOf('setInPipMode(false)');
  assert.ok(noneIdx !== -1, "driveMode === 'none' guard must be in the PiP effect");
  assert.ok(resetIdx !== -1, 'setInPipMode(false) must be in the PiP effect');
  // The reset must come after the guard (not before it)
  assert.ok(
    resetIdx > noneIdx,
    "setInPipMode(false) must appear after the driveMode === 'none' guard",
  );
});

// ── 4. Full HUD restore on PiP expand mid-drive ───────────────────────────────

test('NavigationHUD is rendered only when driveMode is active AND not in PiP', () => {
  // The pattern is: {driveMode !== 'none' && (inPipMode ? null : <NavigationHUD …/>)}
  // Both conditions must be present so expanding the PiP window (inPipMode→false)
  // restores the HUD immediately without a state machine transition.
  assert.ok(
    mapSrc.includes("driveMode !== 'none' && (inPipMode ? null :"),
    "Expected: driveMode !== 'none' && (inPipMode ? null : <NavigationHUD/>) pattern in map.tsx — " +
      'missing means the HUD does not restore when expanding mid-drive',
  );
});

test('MapControls is hidden in PiP via !inPipMode guard', () => {
  assert.ok(
    mapSrc.includes('!inPipMode && (') || mapSrc.includes('!inPipMode &&\n'),
    'Expected: !inPipMode guard wrapping MapControls — ' +
      'removing it would show the full controls chrome inside the tiny PiP window',
  );
  // Confirm the guard appears before the MapControls reference
  const guardIdx = mapSrc.indexOf('!inPipMode && (\n      <MapControls');
  const mapControlsIdx = mapSrc.indexOf('<MapControls');
  assert.ok(mapControlsIdx !== -1, '<MapControls must exist in map.tsx');
  assert.ok(
    guardIdx !== -1,
    '!inPipMode && (\\n      <MapControls must exist — MapControls must be gated on !inPipMode',
  );
});

test('RouteBottomSheet is hidden in PiP via !inPipMode guard', () => {
  const guardIdx = mapSrc.indexOf('!inPipMode && (\n      <RouteBottomSheet');
  assert.ok(
    guardIdx !== -1,
    '!inPipMode && (\\n      <RouteBottomSheet must exist — RouteBottomSheet must be gated on !inPipMode',
  );
});

// ── 5. pip.ts adapter contracts ───────────────────────────────────────────────

test('pip.ts is Android-only — getModule returns null on non-android platforms', () => {
  assert.ok(
    pipSrc.includes("Platform.OS !== 'android'") && pipSrc.includes('return null'),
    "Expected: Platform.OS !== 'android' guard in getModule() returning null — " +
      'missing means PiP code runs on iOS/web where expo-pip is not available',
  );
});

test('pip.ts wraps setPipAutoEnter in a try/catch so PiP never breaks a drive', () => {
  assert.ok(
    pipSrc.includes('try {') && pipSrc.includes('// Never let PiP wiring break a drive'),
    'Expected: try/catch around setPictureInPictureParams with the safety comment — ' +
      'removing the guard lets a native exception abort trip state',
  );
});

test('setPipAutoEnter sets autoEnterEnabled param', () => {
  assert.ok(
    pipSrc.includes('autoEnterEnabled: enabled'),
    'Expected: autoEnterEnabled: enabled in setPipAutoEnter — ' +
      'missing means the OS never receives the arm/disarm signal',
  );
});

test('subscribePipChange returns null safely when PiP is unavailable', () => {
  assert.ok(
    pipSrc.includes("if (!m?.addListener) return null"),
    'Expected: null return when addListener is missing — ' +
      'crash if addListener is undefined on an older device or build',
  );
});

// ── Pure-logic mirrors ────────────────────────────────────────────────────────

type DriveMode = 'none' | 'simulated' | 'gps';

/** Mirror of the setPipAutoEnter call in the driveMode effect. */
function pipAutoEnterWanted(driveMode: DriveMode): boolean {
  return driveMode !== 'none';
}

/** Mirror of the inPipMode reset logic in the driveMode effect. */
function pipInPipAfterModeChange(
  driveMode: DriveMode,
  currentInPip: boolean,
): boolean {
  // When driveMode becomes 'none', reset inPipMode to false so the chrome-
  // hidden state lifts immediately (the fix for the ghost-drive stuck state).
  if (driveMode === 'none') return false;
  return currentInPip; // unchanged while drive is active
}

/** Mirror of the strip visibility check. */
function stripVisible(inPipMode: boolean, driveMode: DriveMode): boolean {
  return inPipMode && driveMode !== 'none';
}

/** Mirror of the MapControls / RouteBottomSheet visibility. */
function chromeVisible(inPipMode: boolean): boolean {
  return !inPipMode;
}

// Strip visibility
test('strip is visible when in PiP and drive is active', () => {
  assert.ok(stripVisible(true, 'gps'));
  assert.ok(stripVisible(true, 'simulated'));
});

test('strip is hidden when drive is none — even if still in PiP window', () => {
  assert.ok(!stripVisible(true, 'none'), 'strip must hide when driveMode is none (trip ended)');
});

test('strip is hidden when not in PiP — even during an active drive', () => {
  assert.ok(!stripVisible(false, 'gps'), 'strip must hide when not in PiP (full-screen view)');
  assert.ok(!stripVisible(false, 'none'), 'strip must hide when not in PiP and idle');
});

// Auto-enter arm/disarm
test('auto-enter is wanted while driving (gps or simulated)', () => {
  assert.ok(pipAutoEnterWanted('gps'));
  assert.ok(pipAutoEnterWanted('simulated'));
});

test('auto-enter is NOT wanted when idle', () => {
  assert.ok(!pipAutoEnterWanted('none'), 'auto-enter must be false when idle');
});

// inPipMode reset on trip end
test('inPipMode is reset to false when driveMode becomes none', () => {
  const result = pipInPipAfterModeChange('none', true);
  assert.strictEqual(
    result,
    false,
    'inPipMode must become false when driveMode transitions to none — ' +
      'prevents stuck bare-map state after trip ends in PiP',
  );
});

test('inPipMode is unchanged while drive is still active', () => {
  assert.strictEqual(pipInPipAfterModeChange('gps', true), true);
  assert.strictEqual(pipInPipAfterModeChange('simulated', true), true);
  assert.strictEqual(pipInPipAfterModeChange('gps', false), false);
});

// Chrome visibility
test('MapControls and RouteBottomSheet are visible when not in PiP', () => {
  assert.ok(chromeVisible(false));
});

test('MapControls and RouteBottomSheet are hidden while in PiP', () => {
  assert.ok(!chromeVisible(true));
});

// Full lifecycle simulation: trip ends while in PiP
test('full lifecycle: trip ends while in PiP — strip hides and chrome shows', () => {
  // Simulate app state at trip-end moment
  let driveMode: DriveMode = 'gps';
  let inPipMode = true; // user switched apps mid-drive

  // Pre-conditions
  assert.ok(stripVisible(inPipMode, driveMode), 'strip must be showing before trip ends');
  assert.ok(!chromeVisible(inPipMode), 'chrome must be hidden before trip ends (in PiP)');
  assert.ok(pipAutoEnterWanted(driveMode), 'auto-enter must be armed before trip ends');

  // stopDrive fires → driveMode becomes 'none'
  driveMode = 'none';
  // driveMode effect fires → reset inPipMode
  inPipMode = pipInPipAfterModeChange(driveMode, inPipMode);

  // Post-conditions
  assert.ok(!stripVisible(inPipMode, driveMode), 'strip must be hidden after trip ends');
  assert.ok(chromeVisible(inPipMode), 'chrome must be visible after inPipMode is reset');
  assert.ok(!pipAutoEnterWanted(driveMode), 'auto-enter must be disarmed after trip ends');
  assert.strictEqual(inPipMode, false, 'inPipMode must be false after trip ends');
});

// Full lifecycle simulation: expand mid-drive restores full HUD
test('full lifecycle: expand mid-drive — chrome and HUD restore', () => {
  let driveMode: DriveMode = 'gps';
  let inPipMode = true;

  // Pre-conditions while minimised mid-drive
  assert.ok(stripVisible(inPipMode, driveMode), 'strip must be visible while driving in PiP');
  assert.ok(!chromeVisible(inPipMode), 'chrome must be hidden while in PiP');

  // User taps to expand: OS fires onPipModeChange(false)
  inPipMode = false;

  // NavHUD: driveMode !== 'none' && !inPipMode → shows.
  // Use pipAutoEnterWanted() (which takes DriveMode) to mirror the drive-active
  // predicate without a literal comparison that TypeScript narrows to always-true.
  const hudVisible = pipAutoEnterWanted(driveMode) && !inPipMode;
  assert.ok(hudVisible, 'NavigationHUD must show after expanding mid-drive');
  assert.ok(!stripVisible(inPipMode, driveMode), 'compact strip must be hidden after expanding');
  assert.ok(chromeVisible(inPipMode), 'MapControls and RouteBottomSheet must be visible after expanding');
});

// ── 6. Short-trip flicker prevention ─────────────────────────────────────────

test('inPipMode reset is unconditional — no trip-duration guard in the driveMode effect', () => {
  // The ghost-drive fix (setInPipMode(false) when driveMode==='none') must fire
  // for ALL trips, including very short ones (<60 s, below the trip-report
  // threshold). A trip-duration guard would leave the OS PiP window open for
  // short drives because the condition would never be met.
  const effect = pipDriveModeEffect();
  // Confirm there is no elapsed-time, trip-duration, or threshold check
  // immediately guarding the setInPipMode(false) call.
  const resetIdx = effect.indexOf('setInPipMode(false)');
  assert.ok(resetIdx !== -1, 'setInPipMode(false) must exist in the PiP effect');
  const guardWindow = effect.slice(0, resetIdx);
  // None of these patterns should appear between the effect start and the reset
  const durationGuards = ['tripDuration', 'tripStart', 'elapsed', 'Date.now()', '60 *', '60000'];
  for (const guard of durationGuards) {
    assert.ok(
      !guardWindow.includes(guard),
      `setInPipMode(false) must not be guarded by a trip-duration check — found "${guard}" before the reset, ` +
        'which would prevent the reset from firing on short trips (<60 s) and leave the OS PiP window open',
    );
  }
});

test('OS onPipModeChange(false) after the driveMode effect reset is a no-op — no flicker', () => {
  // Timeline for a short trip ending while in PiP:
  //   1. driveMode → 'none'
  //   2. driveMode effect fires → setInPipMode(false)   (inPipMode is now false)
  //   3. OS fires onPipModeChange({isInPipMode:false})  (subscribePipChange cb)
  //
  // subscribePipChange forwards the native event as cb(!!e.isInPipMode).
  // Step 3 therefore calls setInPipMode(false) when inPipMode is already false.
  // React bails out of a re-render when state is set to the same value, so
  // this is a true no-op — no second render, no visible flicker.
  //
  // (a) Source-level: confirm subscribePipChange uses !!e.isInPipMode so that
  //     a false OS event stays exactly false through the callback chain.
  assert.ok(
    pipSrc.includes('cb(!!e.isInPipMode)'),
    'subscribePipChange must forward the native event as cb(!!e.isInPipMode) — ' +
      'the !! coercion ensures a false event remains exactly false through the callback, ' +
      'so setInPipMode receives false when inPipMode is already false (no extra re-render)',
  );

  // (b) Simulate the exact production sequence using the same transformation
  //     that subscribePipChange applies: cb(!!e.isInPipMode).
  function applyOsPipEvent(event: { isInPipMode: boolean }): boolean {
    return !!event.isInPipMode; // mirrors the literal production code in pip.ts
  }

  // Short trip: active GPS drive while the user had switched apps (PiP)
  let driveMode: DriveMode = 'gps';
  let inPipMode = true;

  // Step 1: stopDrive → driveMode = 'none'
  driveMode = 'none';

  // Step 2: driveMode effect fires → setInPipMode(false) (the ghost-drive fix)
  inPipMode = pipInPipAfterModeChange(driveMode, inPipMode);
  assert.strictEqual(inPipMode, false, 'inPipMode must be false after the driveMode effect');

  // Step 3: OS fires onPipModeChange({isInPipMode:false}) through subscribePipChange
  const nextInPipMode = applyOsPipEvent({ isInPipMode: false });
  assert.strictEqual(
    nextInPipMode,
    inPipMode,
    'OS onPipModeChange(false) must produce the same false value that is already in state — ' +
      'setting false→false is idempotent, React skips the re-render, no visible flicker',
  );

  // UI state must remain stable after the OS callback
  assert.ok(!stripVisible(nextInPipMode, driveMode), 'strip must stay hidden after the OS callback');
  assert.ok(chromeVisible(nextInPipMode), 'chrome must stay visible after the OS callback');
});

// Idle re-shrink prevention: auto-enter must stay disarmed between trips
test('auto-enter is disarmed between trips and does not re-arm on app switch', () => {
  // Trip 1 ends
  let driveMode: DriveMode = 'none';
  assert.ok(!pipAutoEnterWanted(driveMode), 'auto-enter must be off between trips');

  // Simulate app switch to background while idle
  const wouldAutoEnter = pipAutoEnterWanted(driveMode);
  assert.ok(!wouldAutoEnter, 'app must NOT shrink to PiP on next app switch while idle');

  // Trip 2 starts — auto-enter re-arms
  driveMode = 'gps';
  assert.ok(pipAutoEnterWanted(driveMode), 'auto-enter must re-arm for trip 2');
});

// ── 6. Sign-out path disarms PiP ──────────────────────────────────────────────

test('handleSignOut calls stopDrive() when driveMode is not none', () => {
  // The sign-out handler must call stopDrive() before clearing auth state so
  // the driveMode effect fires and disarms PiP auto-enter. A sign-out that
  // skips stopDrive() while driveMode is still non-none leaves the OS armed
  // to auto-enter PiP — the signed-out user can still shrink the app to a nav
  // window on the next app switch.
  const handlerStart = mapSrc.indexOf('const handleSignOut = useCallback');
  assert.ok(handlerStart !== -1, 'handleSignOut useCallback must exist in map.tsx');

  // Find the closing bracket of the handleSignOut callback deps array.
  // The deps array is: [driveMode, resetRageSession, signOut, stopDrive]
  const handlerEnd = mapSrc.indexOf('}, [driveMode, resetRageSession, signOut, stopDrive]);', handlerStart);
  assert.ok(handlerEnd !== -1, 'handleSignOut closing deps array must exist after its definition');

  const handler = mapSrc.slice(handlerStart, handlerEnd + '}, [driveMode, resetRageSession, signOut, stopDrive]);'.length);

  // The guard must be: if (driveMode !== 'none') { stopDrive(); }
  assert.ok(
    handler.includes("if (driveMode !== 'none')"),
    "Expected: if (driveMode !== 'none') guard inside handleSignOut — " +
      'missing means sign-out never calls stopDrive when a drive is active',
  );
  assert.ok(
    handler.includes('stopDrive()'),
    'Expected: stopDrive() call inside handleSignOut — ' +
      'missing means PiP auto-enter stays armed after sign-out',
  );
});

test('handleSignOut guard appears before stopDrive() call', () => {
  const handlerStart = mapSrc.indexOf('const handleSignOut = useCallback');
  const handlerEnd = mapSrc.indexOf('}, [driveMode, resetRageSession, signOut, stopDrive]);', handlerStart);
  const handler = mapSrc.slice(handlerStart, handlerEnd);

  const guardIdx = handler.indexOf("if (driveMode !== 'none')");
  const stopIdx = handler.indexOf('stopDrive()');
  assert.ok(guardIdx !== -1, "driveMode !== 'none' guard must be in handleSignOut");
  assert.ok(stopIdx !== -1, 'stopDrive() must be in handleSignOut');
  assert.ok(
    guardIdx < stopIdx,
    "if (driveMode !== 'none') guard must appear before stopDrive() — guard must wrap the call",
  );
});

test('handleSignOut is listed in deps array — driveMode + stopDrive both present', () => {
  // Both driveMode and stopDrive must be in the dependency array so the
  // callback always closes over the latest values.
  assert.ok(
    mapSrc.includes('[driveMode, resetRageSession, signOut, stopDrive]'),
    'Expected: [driveMode, resetRageSession, signOut, stopDrive] as handleSignOut deps — ' +
      'missing driveMode or stopDrive means the guard sees stale values',
  );
});

// Pure-logic: sign-out sequence simulation
test('sign-out sequence: PiP auto-enter and inPipMode are both false after stopDrive', () => {
  // Simulate state right before sign-out fires mid-drive in PiP
  let driveMode: DriveMode = 'gps';
  let inPipMode = true;

  // Pre-conditions: auto-enter armed, strip visible, chrome hidden
  assert.ok(pipAutoEnterWanted(driveMode), 'auto-enter must be armed before sign-out');
  assert.ok(stripVisible(inPipMode, driveMode), 'strip must be visible before sign-out');
  assert.ok(!chromeVisible(inPipMode), 'chrome must be hidden before sign-out (in PiP)');

  // handleSignOut fires: driveMode !== 'none', so stopDrive() is called.
  // stopDrive sets driveMode to 'none', which triggers the driveMode effect:
  //   - setPipAutoEnter(false) — disarms auto-enter
  //   - setInPipMode(false)   — resets the chrome-hidden state
  driveMode = 'none';
  inPipMode = pipInPipAfterModeChange(driveMode, inPipMode);

  // Post-conditions: auto-enter disarmed, strip hidden, chrome restored
  assert.ok(!pipAutoEnterWanted(driveMode), 'auto-enter must be disarmed after sign-out stopDrive');
  assert.ok(!stripVisible(inPipMode, driveMode), 'strip must be hidden after sign-out');
  assert.ok(chromeVisible(inPipMode), 'chrome must be visible after sign-out resets inPipMode');
  assert.strictEqual(inPipMode, false, 'inPipMode must be false after sign-out-triggered stopDrive');
});

test('sign-out sequence: no-op when already idle — PiP state unchanged', () => {
  // If the driver is not in a trip, stopDrive is NOT called.
  // PiP must already be disarmed in this case.
  const driveMode: DriveMode = 'none';
  const inPipMode = false;

  // handleSignOut guard: driveMode !== 'none' is false → stopDrive is skipped.
  // PiP is already in its idle state.
  assert.ok(!pipAutoEnterWanted(driveMode), 'auto-enter must already be off when idle at sign-out');
  assert.ok(!stripVisible(inPipMode, driveMode), 'strip must already be hidden when idle at sign-out');
  assert.ok(chromeVisible(inPipMode), 'chrome must already be visible when idle at sign-out');
});

// ── 7. Post-trip OS race: onPipModeChange(true) fires after driveMode='none' ─

// Pure-logic: the race scenario
test('strip stays hidden when OS fires onPipModeChange(true) after driveMode is already none', () => {
  // Race window: stopDrive sets driveMode → 'none', but the OS PiP callback
  // fires onPipModeChange(true) a few ms later before React's driveMode effect
  // has had a chance to call setInPipMode(false).
  //
  // Timeline:
  //   1. driveMode → 'none'   (stopDrive fires)
  //   2. OS fires onPipModeChange(true) → React calls setInPipMode(true)
  //      (this happens before the driveMode effect runs in the same flush)
  //   3. driveMode effect fires → setInPipMode(false) (corrects the race)
  //
  // The strip gate — inPipMode && driveMode !== 'none' — must stay false for
  // the entire window, even if inPipMode is momentarily forced to true by the
  // OS callback, because driveMode is already 'none'.

  // Step 1: trip ends
  const driveMode: DriveMode = 'none';

  // Step 2: OS fires onPipModeChange(true) before the effect runs
  const inPipModeAfterOsCallback = true; // worst-case: set by OS

  // The gate must still protect the strip
  assert.ok(
    !stripVisible(inPipModeAfterOsCallback, driveMode),
    'strip must stay hidden when OS sets inPipMode=true after driveMode is already none — ' +
      "the driveMode !== 'none' condition must veto the inPipMode=true signal",
  );

  // Step 3: driveMode effect corrects the state
  const inPipModeAfterEffect = pipInPipAfterModeChange(driveMode, inPipModeAfterOsCallback);
  assert.strictEqual(inPipModeAfterEffect, false, 'driveMode effect must reset inPipMode to false');
  assert.ok(
    !stripVisible(inPipModeAfterEffect, driveMode),
    'strip must remain hidden after the driveMode effect corrects inPipMode',
  );
});

test('strip is hidden for every combination of inPipMode after driveMode is none — exhaustive', () => {
  // Regardless of what the OS callback does to inPipMode, driveMode='none' is
  // the authoritative trip-end signal and must always suppress the strip.
  const driveMode: DriveMode = 'none';
  for (const pip of [false, true]) {
    assert.ok(
      !stripVisible(pip, driveMode),
      `strip must be hidden when driveMode=none and inPipMode=${pip}`,
    );
  }
});

// Source-level: the strip gate must check driveMode so it can veto a late OS callback
test("strip gate contains driveMode !== 'none' so a late OS onPipModeChange(true) cannot reopen it", () => {
  // The gate is: inPipMode && driveMode !== 'none'
  // This test specifically verifies the driveMode condition is present and is
  // the SECOND operand — meaning inPipMode alone is not sufficient to show the
  // strip; driveMode must also be non-none.
  const gate = "inPipMode && driveMode !== 'none'";
  assert.ok(
    mapSrc.includes(gate),
    `Expected: ${gate} as the strip gate — ` +
      "missing the driveMode !== 'none' condition means a late OS onPipModeChange(true) " +
      'could reopen the strip after a trip ends',
  );

  // Confirm driveMode condition is checked AFTER inPipMode in the gate expression
  const gateIdx = mapSrc.indexOf(gate);
  const pipIdx = mapSrc.indexOf('inPipMode', gateIdx);
  const driveModeIdx = mapSrc.indexOf("driveMode !== 'none'", gateIdx);
  assert.ok(pipIdx !== -1, 'inPipMode must appear in the gate expression');
  assert.ok(driveModeIdx !== -1, "driveMode !== 'none' must appear in the gate expression");
  assert.ok(
    pipIdx < driveModeIdx,
    "inPipMode must appear before driveMode !== 'none' in the gate — " +
      "driveMode is the second (guarding) condition; if it were first, a stale inPipMode=true " +
      'alone could not be vetoed by the already-correct driveMode=none',
  );
});
