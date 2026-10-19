/**
 * Tests confirming the "Find My Car" parking chip distance stays live as the
 * driver moves — not frozen at the GPS fix from when the app opened (#928).
 *
 * Two layers tested:
 *   1. Source-level wiring — reads map.tsx and asserts:
 *        • the chip label computes distance from `origin` at render time
 *          (haversineMeters against parkingSpot inside the label expression)
 *        • an idle location watcher exists that refreshes `origin` while a
 *          parking spot is saved and no drive is active — without it, origin
 *          is only ever set once on mount and the chip freezes.
 *   2. Pure-logic mirror — simulates the watcher's movement gate: origin
 *      state updates on meaningful movement (≥25 m) and the recomputed chip
 *      distance reflects the new position, while GPS jitter (<25 m) does not
 *      trigger a state update.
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

// ── source-level wiring assertions ───────────────────────────────────────────

test('chip label derives distance from live origin state at render time', () => {
  // The Find My Car label must compute haversineMeters(origin, parkingSpot)
  // inline — i.e. from React state, so any origin update re-renders the label.
  const labelIdx = mapSrc.indexOf('`Find My Car${origin');
  assert.ok(labelIdx !== -1, 'Find My Car chip label must exist in map.tsx');
  const window = mapSrc.slice(labelIdx, labelIdx + 400);
  assert.ok(
    window.includes('haversineMeters') &&
      window.includes('origin.latitude') &&
      window.includes('parkingSpot.latitude'),
    'Chip label must compute haversineMeters from origin & parkingSpot state — a cached value would freeze the distance',
  );
});

test('parked-car details show an updating status instead of a stale distance', () => {
  const markerIdx = mapSrc.indexOf("title: 'Your parked car'");
  assert.ok(markerIdx !== -1, 'parked-car marker callout must exist');
  const markerWindow = mapSrc.slice(markerIdx, markerIdx + 700);
  assert.ok(
    markerWindow.includes('parkingDistanceStale') &&
      markerWindow.includes("'Location updating…'"),
    'Marker callout must replace a stale distance with an updating status',
  );

  const infoSheetIdx = mapSrc.indexOf('{/* ── "Your parked car" info sheet');
  assert.ok(infoSheetIdx !== -1, 'parked-car photo info sheet section must exist');
  const sheetIdx = mapSrc.indexOf('style={styles.parkingNoteSubtitle}', infoSheetIdx);
  assert.ok(sheetIdx !== -1, 'parked-car photo info sheet must exist');
  const sheetWindow = mapSrc.slice(sheetIdx, sheetIdx + 700);
  assert.ok(
    sheetWindow.includes('parkingDistanceStale') &&
      sheetWindow.includes('Location updating…'),
    'Photo info sheet must replace a stale distance with an updating status',
  );

  const alertIdx = mapSrc.indexOf('const distLabel = parkingDistanceStale');
  assert.ok(alertIdx !== -1, 'parked-car text alert must derive its distance label from stale state');
  const alertWindow = mapSrc.slice(alertIdx, alertIdx + 350);
  assert.ok(
    alertWindow.includes("' · Location updating…'") &&
      alertWindow.includes('parkingDistanceLabel'),
    'Text alert must show updating while stale and use the distance only after it is fresh',
  );
});

test('Android remounts the parked-car marker when distance freshness changes', () => {
  assert.ok(
    mapSrc.includes("`parked-${parkingDistanceStale ? 'updating' : parkingDistanceLabel ?? 'unknown'}`"),
    'Android marker key must include the updating state so an open native callout cannot keep showing its old distance',
  );
});

test('an idle watcher keeps origin fresh while a parking spot is saved (no drive active)', () => {
  // Without this effect, setOrigin only runs once on mount and the chip
  // distance never updates as the driver walks.
  const guard = "if (!parkingSpot || driveMode !== 'none') return;";
  const guardIdx = mapSrc.indexOf(guard);
  assert.ok(
    guardIdx !== -1,
    `Expected idle-origin watcher guard "${guard}" in map.tsx — missing means origin (and the chip distance) freezes at app open`,
  );
  const effectBody = mapSrc.slice(guardIdx, guardIdx + 4500);
  assert.ok(
    effectBody.includes('watchPositionAsync'),
    'Idle watcher must subscribe via Location.watchPositionAsync',
  );
  assert.ok(
    effectBody.includes('setOrigin(pos)'),
    'Idle watcher must push new positions into origin state via setOrigin',
  );
  assert.ok(
    effectBody.includes('sub?.remove()'),
    'Idle watcher must clean up its subscription on unmount / drive start',
  );
});

test('web branch uses a continuous watchPosition (not a one-shot fix) and clears it on cleanup', () => {
  const guardIdx = mapSrc.indexOf("if (!parkingSpot || driveMode !== 'none') return;");
  const effectBody = mapSrc.slice(guardIdx, guardIdx + 7000);
  assert.ok(
    effectBody.includes('navigator.geolocation?.watchPosition'),
    'Web branch must subscribe with navigator.geolocation.watchPosition so the chip distance stays live as the user moves',
  );
  assert.ok(
    !effectBody.includes('geolocation?.getCurrentPosition') &&
      !effectBody.includes('geolocation.getCurrentPosition'),
    'Web branch must not rely on a one-shot getCurrentPosition — that freezes the distance after the first fix',
  );
  assert.ok(
    effectBody.includes('clearWatch(webWatchId)'),
    'Web watch must be cleared in the effect cleanup',
  );
  assert.ok(
    effectBody.includes('maybeUpdateOrigin'),
    'Web branch must feed positions through the shared 25 m movement gate',
  );
});

test('idle watcher pauses on background and resumes with a prompt refresh on foreground (#960)', () => {
  const guardIdx = mapSrc.indexOf("if (!parkingSpot || driveMode !== 'none') return;");
  assert.ok(guardIdx !== -1, 'idle-origin watcher guard must exist');
  const effectBody = mapSrc.slice(guardIdx, guardIdx + 7000);
  assert.ok(
    effectBody.includes("AppState.addEventListener('change'"),
    'Idle watcher must subscribe to AppState changes so it can pause in the background',
  );
  assert.ok(
    effectBody.includes('stopWatch()'),
    'Non-active AppState must unsubscribe the GPS watch (stopWatch) to stop battery drain',
  );
  assert.ok(
    /if \(state === 'active'\)/.test(effectBody),
    'Foreground resume must be keyed off AppState becoming active',
  );
  assert.ok(
    effectBody.includes('getCurrentPositionAsync'),
    'Foreground resume must take an immediate fix so the chip distance refreshes promptly',
  );
  assert.ok(
    effectBody.includes('appStateSub.remove()'),
    'Effect cleanup must remove the AppState listener',
  );
});

test('fresh GPS readings clear the updating indicator before the 25 m movement gate', () => {
  const updaterIdx = mapSrc.indexOf('const maybeUpdateOrigin = (pos:');
  assert.ok(updaterIdx !== -1, 'shared idle-origin update callback must exist');
  const updaterBody = mapSrc.slice(updaterIdx, updaterIdx + 350);
  const freshIdx = updaterBody.indexOf('markFresh();');
  const movementGateIdx = updaterBody.indexOf('haversineMeters(prev, pos) >= 25');

  assert.ok(freshIdx !== -1, 'every fresh GPS reading must call markFresh');
  assert.ok(movementGateIdx !== -1, 'idle-origin updates must retain the 25 m movement gate');
  assert.ok(
    freshIdx < movementGateIdx,
    'markFresh must run before the 25 m movement gate so filtered GPS jitter clears "updating…" too',
  );
});

// ── behavioral mirror of the pause/resume wiring ─────────────────────────────

test('pause/resume mirror: background stops the watch, foreground refreshes and re-subscribes', () => {
  // Fake native location watch.
  let watchCb: ((pos: Pt) => void) | null = null;
  let subscribes = 0;
  let removes = 0;
  const fakeLocation = {
    watch(cb: (pos: Pt) => void) {
      subscribes += 1;
      watchCb = cb;
      return { remove() { removes += 1; watchCb = null; } };
    },
  };

  // Mirror of the effect's start/stop + AppState handler.
  let origin: Pt = { latitude: 40.7544, longitude: -73.9851 };
  let sub: { remove(): void } | null = null;
  const startWatch = () => { sub = fakeLocation.watch((pos) => { origin = pos; }); };
  const stopWatch = () => { sub?.remove(); sub = null; };
  const onAppStateChange = (state: string, freshFix: Pt | null) => {
    if (state === 'active') {
      if (freshFix) origin = freshFix; // immediate getCurrentPositionAsync fix
      startWatch();
    } else {
      stopWatch();
    }
  };

  startWatch();
  assert.equal(subscribes, 1);

  // Backgrounding unsubscribes — no GPS callbacks while pocketed.
  onAppStateChange('background', null);
  assert.equal(removes, 1, 'background must remove the GPS subscription');
  assert.equal(watchCb, null, 'no location callbacks while backgrounded');

  // Foreground resume: prompt fix updates the chip immediately, watch resumes.
  const before = haversineMeters(origin, SPOT);
  onAppStateChange('active', { latitude: 40.75665, longitude: -73.9851 });
  const after = haversineMeters(origin, SPOT);
  assert.ok(after < before - 200, `foreground fix must refresh chip promptly: ${before} → ${after}`);
  assert.equal(subscribes, 2, 'foreground must re-subscribe the watch');
  assert.ok(watchCb !== null, 'watch callbacks flow again after resume');
});

test('async race: backgrounding while the native subscription is still resolving discards the late sub', async () => {
  // Mirror of the effect's generation-token guard: startWatch awaits the
  // subscription; stopWatch bumps the generation. A sub that resolves after
  // stopWatch must be removed immediately — never left running in background.
  let liveSubs = 0;
  let resolveWatch: ((sub: { remove(): void }) => void) | null = null;
  const watchPositionAsync = () =>
    new Promise<{ remove(): void }>((res) => {
      resolveWatch = (s) => { liveSubs += 1; res(s); };
    });

  let sub: { remove(): void } | null = null;
  let watchGeneration = 0;
  const startWatch = async () => {
    const gen = ++watchGeneration;
    const newSub = await watchPositionAsync();
    if (gen !== watchGeneration) { newSub.remove(); return; }
    sub = newSub;
  };
  const stopWatch = () => {
    watchGeneration += 1;
    sub?.remove();
    sub = null;
  };

  // Foreground start begins, then the app backgrounds BEFORE the sub resolves.
  const starting = startWatch();
  stopWatch(); // AppState → background
  // OS finally delivers the subscription — too late; it must be torn down.
  resolveWatch!({ remove() { liveSubs -= 1; } });
  await starting;
  assert.equal(liveSubs, 0, 'late-resolving subscription must be removed immediately after backgrounding');
  assert.equal(sub, null, 'no subscription may be retained after backgrounding');

  // Sanity: a start that completes while still current does keep its sub.
  const starting2 = startWatch();
  resolveWatch!({ remove() { liveSubs -= 1; } });
  await starting2;
  assert.equal(liveSubs, 1, 'an uninterrupted start keeps exactly one live subscription');
  stopWatch();
  assert.equal(liveSubs, 0);
});

test('effect mounted while backgrounded does not start a native watch (#960)', () => {
  const guardIdx = mapSrc.indexOf("if (!parkingSpot || driveMode !== 'none') return;");
  const effectBody = mapSrc.slice(guardIdx, guardIdx + 7000);
  assert.ok(
    /if \(Platform\.OS === 'web' \|\| AppState\.currentState === 'active'\)\s*\{\s*startWatch\(\);/.test(effectBody),
    'Initial startWatch must be gated on AppState.currentState === "active" (except web) — an effect re-run while backgrounded must not open a GPS watch',
  );
});

test('backgrounded-mount mirror: no watch starts, and a later foreground resume starts it', () => {
  let subscribes = 0;
  const startWatch = () => { subscribes += 1; };
  // Mirror of the effect body's initial-start gate.
  const runEffect = (platform: string, currentState: string) => {
    if (platform === 'web' || currentState === 'active') startWatch();
  };

  runEffect('ios', 'background');
  assert.equal(subscribes, 0, 'mounting while backgrounded must not create a GPS watch');

  // Foreground transition (the AppState "active" handler) resumes it.
  runEffect('ios', 'active');
  assert.equal(subscribes, 1, 'foreground resume starts the watch');

  // Web always starts — no meaningful AppState there.
  runEffect('web', 'background');
  assert.equal(subscribes, 2);
});

test('stale foreground fix mirror: a one-shot fix resolving after a new background transition is discarded', async () => {
  let origin: Pt = { latitude: 40.7544, longitude: -73.9851 };
  let watchGeneration = 0;
  const stopWatch = () => { watchGeneration += 1; };

  let resolveFix: ((p: Pt) => void) | null = null;
  const getCurrentPositionAsync = () => new Promise<Pt>((res) => { resolveFix = res; });

  // Foreground handler: fix is tied to the generation the resume will claim.
  const onActive = () => {
    const fixGen = watchGeneration + 1;
    const p = getCurrentPositionAsync().then((pos) => {
      if (fixGen === watchGeneration) origin = pos;
    });
    watchGeneration = fixGen; // startWatch claims the generation
    return p;
  };

  const pending = onActive();
  stopWatch(); // app backgrounds again before the fix resolves
  resolveFix!({ latitude: 40.75665, longitude: -73.9851 });
  await pending;
  assert.equal(origin.latitude, 40.7544, 'stale fix must not update origin after backgrounding');

  // An uninterrupted resume does apply the fix.
  const pending2 = onActive();
  resolveFix!({ latitude: 40.75665, longitude: -73.9851 });
  await pending2;
  assert.equal(origin.latitude, 40.75665, 'current-generation fix updates origin');
});

test('source guards the late native subscription with a generation token', () => {
  const guardIdx = mapSrc.indexOf("if (!parkingSpot || driveMode !== 'none') return;");
  const effectBody = mapSrc.slice(guardIdx, guardIdx + 6000);
  assert.ok(
    effectBody.includes('watchGeneration'),
    'Effect must track a generation token to invalidate in-flight starts',
  );
  assert.ok(
    /gen !== watchGeneration/.test(effectBody),
    'startWatch must re-check the generation after each await',
  );
  assert.ok(
    effectBody.includes('newSub.remove()'),
    'A subscription resolving after stopWatch must be removed immediately',
  );
});

// ── behavioral mirror of the web watcher lifecycle ───────────────────────────

test('web watcher: post-initial updates refresh the chip distance, and cleanup clears the watch', () => {
  // Fake browser geolocation with a controllable watch.
  let watchCb: ((pos: { coords: { latitude: number; longitude: number } }) => void) | null = null;
  let nextId = 7;
  let clearedId: number | null = null;
  const geo = {
    watchPosition(cb: typeof watchCb) { watchCb = cb; return nextId; },
    clearWatch(id: number) { clearedId = id; watchCb = null; },
  };

  // Mirror the effect: subscribe, gate updates through 25 m, cleanup clears.
  let origin: Pt = { latitude: 40.7544, longitude: -73.9851 }; // stale app-open fix
  const maybeUpdateOrigin = (pos: Pt) => {
    if (haversineMeters(origin, pos) >= 25) origin = pos;
  };
  const webWatchId = geo.watchPosition((pos) =>
    maybeUpdateOrigin({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }),
  );

  const before = haversineMeters(origin, SPOT);
  // Simulate the user walking ~250 m toward the car after the initial fix.
  watchCb!({ coords: { latitude: 40.75665, longitude: -73.9851 } });
  const after = haversineMeters(origin, SPOT);
  assert.ok(after < before - 200, `web chip distance must update on later ticks: ${before} → ${after}`);

  // Cleanup mirrors the effect return: clearWatch with the stored id.
  geo.clearWatch(webWatchId);
  assert.equal(clearedId, webWatchId, 'cleanup must clear the exact web watch id');
  assert.equal(watchCb, null, 'no further updates after cleanup');
});

// ── behavioral mirror of the foreground stale-indicator lifecycle ─────────────

test('foreground stale indicator clears on any fresh fix, including a sub-25 m reading', () => {
  // Mirrors the idle watcher's resume timer, markStale paths, and
  // maybeUpdateOrigin ordering. The stale indicator tracks GPS freshness, not
  // whether a reading was far enough away to justify an origin state update.
  let origin: Pt = { latitude: 40.7544, longitude: -73.9851 };
  let stale = false;
  let staleTimerArmed = false;
  let originUpdates = 0;

  const resume = () => { staleTimerArmed = true; };
  const markStale = () => {
    staleTimerArmed = false;
    stale = true;
  };
  const markFresh = () => {
    staleTimerArmed = false;
    stale = false;
  };
  const maybeUpdateOrigin = (pos: Pt) => {
    markFresh();
    if (haversineMeters(origin, pos) >= 25) {
      origin = pos;
      originUpdates += 1;
    }
  };

  // A failed immediate foreground fix sets the chip to "updating…".
  resume();
  assert.equal(staleTimerArmed, true, 'foreground resume arms the stale timer');
  markStale(); // getCurrentPositionAsync rejection
  assert.equal(stale, true, 'a failed foreground fix marks the displayed distance stale');

  // The next healthy watch reading is only ~10 m away, so origin must remain
  // filtered — but it still proves GPS recovered and clears the indicator.
  maybeUpdateOrigin({ latitude: 40.75449, longitude: -73.9851 });
  assert.equal(originUpdates, 0, 'sub-25 m GPS jitter stays behind the movement gate');
  assert.equal(stale, false, 'a healthy filtered reading clears "updating…"');
  assert.equal(staleTimerArmed, false, 'a healthy reading also cancels the resume timer');

  // The timeout path has the same recovery requirement.
  resume();
  markStale(); // five-second stale timer firing
  assert.equal(stale, true, 'a resume timeout marks the displayed distance stale');
  maybeUpdateOrigin({ latitude: 40.75448, longitude: -73.9851 });
  assert.equal(originUpdates, 0, 'another sub-25 m reading remains filtered');
  assert.equal(stale, false, 'a later healthy reading clears timeout-driven "updating…"');
});

// ── pure-logic mirror of the watcher's movement gate ─────────────────────────

type Pt = { latitude: number; longitude: number };

function haversineMeters(a: Pt, b: Pt): number {
  const R = 6371000;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.latitude * Math.PI) / 180) *
      Math.cos((b.latitude * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/** Mirrors the watcher callback: update origin only on ≥25 m movement. */
function makeOriginTracker(initial: Pt | null) {
  let origin = initial;
  let renders = 0;
  return {
    onGpsTick(pos: Pt) {
      if (!origin || haversineMeters(origin, pos) >= 25) {
        origin = pos;
        renders += 1; // a state update triggers a re-render
      }
    },
    chipDistanceMeters(spot: Pt): number | null {
      return origin ? haversineMeters(origin, spot) : null;
    },
    get renders() {
      return renders;
    },
  };
}

const SPOT: Pt = { latitude: 40.7589, longitude: -73.9851 };

test('chip distance shrinks as the driver walks toward the car', () => {
  // Start ~500 m south of the spot.
  const tracker = makeOriginTracker({ latitude: 40.7544, longitude: -73.9851 });
  const before = tracker.chipDistanceMeters(SPOT)!;
  assert.ok(before > 400, `expected ~500 m start, got ${before}`);

  // Walk ~250 m north (well past the 25 m gate).
  tracker.onGpsTick({ latitude: 40.75665, longitude: -73.9851 });
  const after = tracker.chipDistanceMeters(SPOT)!;
  assert.ok(after < before - 200, `distance must drop as driver moves: ${before} → ${after}`);
  assert.equal(tracker.renders, 1, 'meaningful movement must trigger a re-render');
});

test('GPS jitter below 25 m does not spam origin state updates', () => {
  const start: Pt = { latitude: 40.7544, longitude: -73.9851 };
  const tracker = makeOriginTracker(start);
  // ~10 m wobble — should be ignored.
  tracker.onGpsTick({ latitude: 40.75449, longitude: -73.9851 });
  tracker.onGpsTick({ latitude: 40.75440, longitude: -73.98512 });
  assert.equal(tracker.renders, 0, 'sub-25m jitter must not trigger state updates');
  // Chip still shows the original (correct within GPS noise) distance.
  assert.ok(Math.abs(tracker.chipDistanceMeters(SPOT)! - haversineMeters(start, SPOT)) < 1);
});

test('first fix after a null origin always populates the chip', () => {
  const tracker = makeOriginTracker(null);
  assert.equal(tracker.chipDistanceMeters(SPOT), null, 'no origin → no distance label');
  tracker.onGpsTick({ latitude: 40.7544, longitude: -73.9851 });
  assert.ok(tracker.chipDistanceMeters(SPOT)! > 0, 'first GPS fix must populate the distance');
  assert.equal(tracker.renders, 1);
});
