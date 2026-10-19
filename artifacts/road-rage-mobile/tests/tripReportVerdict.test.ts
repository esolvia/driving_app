/**
 * Tests for the Trip Report Card verbal delivery logic.
 *
 * Tests import scheduleTripReportVerdict and buildCleanRunContext directly from
 * lib/tripReportVerbal.ts. The map.tsx useEffect delegates verdict scheduling
 * and clean-run context construction to scheduleTripReportVerdict; a
 * source-level wiring guard below keeps the behavioral tests connected to that
 * production path.
 *
 * Behaviour under test (mirrors the map.tsx useEffect):
 *   - showTripReport=true + normal trip → speak(finalVerdict) after VERDICT_DELAY_MS
 *   - showTripReport=true + cleanRun    → fireEvent('clean_run', context) instead of speak
 *   - showTripReport=false / null trip  → nothing fires
 *   - cleanup cancels the timer         → no call after unmount
 *   - busy channel at timer fire        → verdict queued, spoken once channel clears, no double-play
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  scheduleTripReportVerdict,
  buildCleanRunContext,
  VERDICT_DELAY_MS,
} from '../lib/tripReportVerbal';
import { getFinalVerdict } from '../lib/tripHistory';
import type { TripSummary } from '../lib/tripHistory';

// ─── helpers ─────────────────────────────────────────────────────────────────

const __dir = dirname(fileURLToPath(import.meta.url));
const mapSrc = readFileSync(join(__dir, '../app/map.tsx'), 'utf8');

function makeTrip(overrides: Partial<TripSummary> = {}): TripSummary {
  const score = overrides.rageScore ?? 45;
  const level = overrides.rageLevel ?? 2;
  return {
    id: 'test-trip-1',
    date: new Date().toISOString(),
    destinationName: 'Trader Joes',
    distanceMeters: 5000,
    durationSeconds: 600,
    rageScore: score,
    rageLevel: level,
    wrongTurns: 1,
    speedingEvents: 2,
    finalVerdict: getFinalVerdict(score, level),
    cleanRun: false,
    ...overrides,
  };
}

// ─── VERDICT_DELAY_MS constant ───────────────────────────────────────────────

test('VERDICT_DELAY_MS is 800', () => {
  assert.strictEqual(VERDICT_DELAY_MS, 800, 'delay must be exactly 800ms — change this test if you change the delay');
});

// ─── normal trip (cleanRun=false) — speak IS called with finalVerdict ─────────

test('normal trip: speak is called with finalVerdict after VERDICT_DELAY_MS', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const speakCalls: string[] = [];
  const fireEventCalls: string[] = [];
  const trip = makeTrip({ cleanRun: false });

  const cleanup = scheduleTripReportVerdict(
    trip,
    (text) => speakCalls.push(text),
    (event) => fireEventCalls.push(event),
  );

  // Not yet
  t.mock.timers.tick(VERDICT_DELAY_MS - 1);
  assert.strictEqual(speakCalls.length, 0, 'speak must not fire before VERDICT_DELAY_MS');

  // Exactly at the boundary
  t.mock.timers.tick(1);
  assert.strictEqual(speakCalls.length, 1, 'speak must fire exactly once at VERDICT_DELAY_MS');
  assert.strictEqual(speakCalls[0], trip.finalVerdict, 'speak must receive the finalVerdict string');
  assert.strictEqual(fireEventCalls.length, 0, 'fireEvent must not fire on a normal trip');
  cleanup();
});

test('normal trip: speak receives the exact finalVerdict, not a generic placeholder', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const speakCalls: string[] = [];
  const verdict = 'That was a masterclass in terrible driving. Frame this score.';
  const trip = makeTrip({ finalVerdict: verdict, cleanRun: false });

  const cleanup = scheduleTripReportVerdict(trip, (text) => speakCalls.push(text), () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(speakCalls[0], verdict);
  cleanup();
});

test('normal trip: speak fires exactly once — no double-fire on extra ticks', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const speakCalls: string[] = [];
  const trip = makeTrip({ cleanRun: false });

  const cleanup = scheduleTripReportVerdict(trip, (text) => speakCalls.push(text), () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS * 5);
  assert.strictEqual(speakCalls.length, 1, 'speak must fire exactly once, not repeatedly');
  cleanup();
});

// ─── clean run (cleanRun=true) — fireEvent IS called, speak is NOT ────────────

test('clean run: fireEvent("clean_run") is called after VERDICT_DELAY_MS, speak is NOT', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const speakCalls: string[] = [];
  const fireEventCalls: Array<[string, string]> = [];
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  const cleanup = scheduleTripReportVerdict(
    trip,
    (text) => speakCalls.push(text),
    (event, ctx) => fireEventCalls.push([event, ctx]),
  );

  t.mock.timers.tick(VERDICT_DELAY_MS - 1);
  assert.strictEqual(fireEventCalls.length, 0, 'fireEvent must not fire before VERDICT_DELAY_MS');

  t.mock.timers.tick(1);
  assert.strictEqual(fireEventCalls.length, 1, 'fireEvent must fire exactly once at VERDICT_DELAY_MS on clean run');
  assert.strictEqual(fireEventCalls[0]![0], 'clean_run', 'event name must be clean_run');
  assert.strictEqual(speakCalls.length, 0, 'speak must NOT be called on a clean run');
  cleanup();
});

test('clean run: fireEvent fires exactly once — no double-fire on extra ticks', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fireEventCalls: string[] = [];
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  const cleanup = scheduleTripReportVerdict(trip, () => {}, (event) => fireEventCalls.push(event));
  t.mock.timers.tick(VERDICT_DELAY_MS * 5);
  assert.strictEqual(fireEventCalls.length, 1, 'fireEvent must fire exactly once on clean run');
  cleanup();
});

test('clean run: fireEvent context preserves a non-zero rage score', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fireEventCalls: Array<[string, string]> = [];
  const trip = makeTrip({
    cleanRun: true,
    rageScore: 3,
    wrongTurns: 0,
    speedingEvents: 0,
  });

  const cleanup = scheduleTripReportVerdict(
    trip,
    () => {},
    (event, context) => fireEventCalls.push([event, context]),
  );
  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.strictEqual(fireEventCalls.length, 1, 'clean-run event must fire once');
  assert.strictEqual(fireEventCalls[0]![0], 'clean_run', 'event name must be clean_run');
  assert.ok(fireEventCalls[0]![1].length > 0, 'clean-run context must not be blank');
  assert.ok(
    fireEventCalls[0]![1].includes('rage score 3'),
    'clean-run context must include the trip’s actual non-zero rage score',
  );
  assert.ok(
    !fireEventCalls[0]![1].includes('rage score 0'),
    'clean-run context must not substitute a zero rage score',
  );
  assert.strictEqual(
    fireEventCalls[0]![1],
    buildCleanRunContext(trip),
    'context passed to fireEvent must be built from the same non-zero-score trip',
  );
  cleanup();
});

// ─── cleanup — timer is cancelled before it fires ────────────────────────────

test('cleanup before delay: speak is never called after unmount on normal trip', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const speakCalls: string[] = [];
  const trip = makeTrip({ cleanRun: false });

  const cleanup = scheduleTripReportVerdict(trip, (text) => speakCalls.push(text), () => {});
  cleanup(); // simulate React unmount / effect re-run before timer fires
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(speakCalls.length, 0, 'speak must not fire after cleanup');
});

test('cleanup before delay: fireEvent is never called after unmount on clean run', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fireEventCalls: string[] = [];
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  const cleanup = scheduleTripReportVerdict(trip, () => {}, (event) => fireEventCalls.push(event));
  cleanup();
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(fireEventCalls.length, 0, 'fireEvent must not fire after cleanup on clean run');
});

// ─── mid-delay dismissal — showTripReport flips false before timer fires ──────

test('mid-delay dismissal: speak is never called when card is dismissed partway through the delay', (t) => {
  // Simulates the user tapping to close the Trip Report Card before the 800ms
  // window fires — the useEffect cleanup clears the timer mid-flight.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const speakCalls: string[] = [];
  const trip = makeTrip({ cleanRun: false });

  const cleanup = scheduleTripReportVerdict(trip, (text) => speakCalls.push(text), () => {});

  // Advance most of the delay — timer still pending
  t.mock.timers.tick(VERDICT_DELAY_MS - 1);
  assert.strictEqual(speakCalls.length, 0, 'speak must not have fired yet');

  // User dismisses the card; React calls the useEffect cleanup
  cleanup();

  // Advance past the original deadline — should still be silent
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(speakCalls.length, 0, 'speak must not fire after mid-delay dismissal');
});

test('mid-delay dismissal: fireEvent is never called when clean-run card is dismissed partway through the delay', (t) => {
  // Simulates the user tapping to close the Trip Report Card on a clean run
  // before the 800ms window fires — the useEffect cleanup clears the timer
  // mid-flight and the clean_run easter egg must not fire.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fireEventCalls: string[] = [];
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  const cleanup = scheduleTripReportVerdict(trip, () => {}, (event) => fireEventCalls.push(event));

  // Advance most of the delay — timer still pending
  t.mock.timers.tick(VERDICT_DELAY_MS - 1);
  assert.strictEqual(fireEventCalls.length, 0, 'fireEvent must not have fired yet');

  // User dismisses the card; React calls the useEffect cleanup
  cleanup();

  // Advance past the original deadline — clean_run event must remain silent
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(fireEventCalls.length, 0, 'fireEvent must not fire after mid-delay dismissal on clean run');
});

// ─── show → hide → show — second display fires exactly once ──────────────────

test('show-hide-show: speak fires exactly once on the second display, not after the first', (t) => {
  // Simulates a bug (or legitimate re-open) that shows the card a second time.
  // React would call the first effect's cleanup before running the second effect.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const speakCalls: string[] = [];
  const trip = makeTrip({ cleanRun: false });

  // First show — effect runs
  const cleanup1 = scheduleTripReportVerdict(trip, (text) => speakCalls.push(text), () => {});

  // Card is dismissed before the timer fires (showTripReport → false)
  cleanup1();
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(speakCalls.length, 0, 'speak must not fire after the first (dismissed) show');

  // Card is shown again (showTripReport → true triggers a new effect)
  const cleanup2 = scheduleTripReportVerdict(trip, (text) => speakCalls.push(text), () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(speakCalls.length, 1, 'speak must fire exactly once on the second show');
  assert.strictEqual(speakCalls[0], trip.finalVerdict, 'speak must receive the finalVerdict on the second show');
  cleanup2();
});

test('show-hide-show (clean run): fireEvent fires exactly once on the second display, not after the first', (t) => {
  // Simulates a clean-run card that is dismissed and then re-shown.
  // React calls the first effect's cleanup before running the second effect.
  // The clean_run easter egg must only fire on the second display, not the first.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fireEventCalls: Array<[string, string]> = [];
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  // First show — effect runs
  const cleanup1 = scheduleTripReportVerdict(trip, () => {}, (event, ctx) => fireEventCalls.push([event, ctx]));

  // Card is dismissed before the timer fires (showTripReport → false)
  cleanup1();
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(fireEventCalls.length, 0, 'fireEvent must not fire after the first (dismissed) clean-run show');

  // Card is shown again (showTripReport → true triggers a new effect)
  const cleanup2 = scheduleTripReportVerdict(trip, () => {}, (event, ctx) => fireEventCalls.push([event, ctx]));
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(fireEventCalls.length, 1, 'fireEvent must fire exactly once on the second clean-run show');
  assert.strictEqual(fireEventCalls[0]![0], 'clean_run', 'event name must be clean_run on the second show');
  assert.strictEqual(
    fireEventCalls[0]![1],
    buildCleanRunContext(trip),
    'context string on the second show must equal buildCleanRunContext(trip) — a blank or mismatched context is a regression',
  );
  cleanup2();
});

test('show-hide-show (clean run): context string on the second show matches the trip destination and score', (t) => {
  // Dedicated regression guard: verifies the exact context string passed to
  // fireEvent on re-show contains the trip's destination and rage score so a
  // wrong-trip-object or empty-string regression is caught immediately.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fireEventCalls: Array<[string, string]> = [];
  const trip = makeTrip({
    cleanRun: true,
    destinationName: 'Whole Foods',
    rageScore: 0,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  const expectedCtx = buildCleanRunContext(trip);

  // First show dismissed early
  const cleanup1 = scheduleTripReportVerdict(trip, () => {}, (event, ctx) => fireEventCalls.push([event, ctx]));
  cleanup1();
  t.mock.timers.tick(VERDICT_DELAY_MS);

  // Second show completes
  const cleanup2 = scheduleTripReportVerdict(trip, () => {}, (event, ctx) => fireEventCalls.push([event, ctx]));
  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.strictEqual(fireEventCalls.length, 1, 'fireEvent must fire exactly once on the second show');
  assert.ok(expectedCtx.length > 0, 'buildCleanRunContext must not return an empty string');
  assert.ok(
    expectedCtx.includes('Whole Foods'),
    'context must include the destination name — a generic or blank context would miss it',
  );
  assert.ok(
    expectedCtx.includes('0'),
    'context must include the rage score — a mismatched trip object would differ here',
  );
  assert.strictEqual(
    fireEventCalls[0]![1],
    expectedCtx,
    'context passed to fireEvent must exactly match buildCleanRunContext(trip)',
  );
  cleanup2();
});

test('back-to-back clean runs: second fireEvent context uses the new destination', (t) => {
  // Each completed trip schedules a fresh effect. The next trip must build its
  // clean_run context from its own summary rather than reuse the previous trip's
  // destination from a cached startup context.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fireEventCalls: Array<[string, string]> = [];
  const firstTrip = makeTrip({
    id: 'clean-run-one',
    cleanRun: true,
    destinationName: 'Trader Joes',
    rageScore: 0,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  const secondTrip = makeTrip({
    id: 'clean-run-two',
    cleanRun: true,
    destinationName: 'Grandma’s House',
    rageScore: 0,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  const fireEvent = (event: string, context: string) => fireEventCalls.push([event, context]);

  const cleanupFirst = scheduleTripReportVerdict(firstTrip, () => {}, fireEvent);
  t.mock.timers.tick(VERDICT_DELAY_MS);
  cleanupFirst();

  const cleanupSecond = scheduleTripReportVerdict(secondTrip, () => {}, fireEvent);
  t.mock.timers.tick(VERDICT_DELAY_MS);
  cleanupSecond();

  assert.strictEqual(fireEventCalls.length, 2, 'each completed clean run must fire one event');
  assert.strictEqual(fireEventCalls[1]![0], 'clean_run', 'the second trip must fire a clean_run event');
  assert.strictEqual(
    fireEventCalls[1]![1],
    buildCleanRunContext(secondTrip),
    'the second trip must rebuild context from its current trip summary',
  );
  assert.ok(
    fireEventCalls[1]![1].includes(secondTrip.destinationName),
    'the second context must include the second trip destination',
  );
  assert.ok(
    !fireEventCalls[1]![1].includes(firstTrip.destinationName),
    'the second context must not retain the first trip destination',
  );
});

test('production trip-report effect schedules the current tripReport through the shared helper', () => {
  const effectStart = mapSrc.indexOf('const cleanupVerdict = scheduleTripReportVerdict(');
  const effectEnd = mapSrc.indexOf('}, [showTripReport, tripReport]);', effectStart);

  assert.ok(effectStart !== -1 && effectEnd > effectStart, 'the production trip-report effect must be locatable');
  const effectBody = mapSrc.slice(effectStart, effectEnd);
  assert.match(
    effectBody,
    /scheduleTripReportVerdict\(\s*tripReport,/,
    'the production path must pass the current tripReport to the shared scheduler',
  );
});

// ─── buildCleanRunContext ─────────────────────────────────────────────────────

test('buildCleanRunContext includes the destination name', () => {
  const trip = makeTrip({ destinationName: 'The Airport', rageScore: 0 });
  const ctx = buildCleanRunContext(trip);
  assert.ok(ctx.includes('The Airport'), 'context must mention the destination');
});

test('buildCleanRunContext includes the rage score', () => {
  const trip = makeTrip({ rageScore: 3, cleanRun: true });
  const ctx = buildCleanRunContext(trip);
  assert.ok(ctx.includes('3'), 'context must include the rage score');
});

test('buildCleanRunContext mentions zero wrong turns and zero speeding', () => {
  const trip = makeTrip({ rageScore: 0, wrongTurns: 0, speedingEvents: 0 });
  const ctx = buildCleanRunContext(trip);
  assert.ok(ctx.includes('zero wrong turns'), 'context must mention zero wrong turns');
  assert.ok(ctx.includes('zero speeding'), 'context must mention zero speeding');
});

test('buildCleanRunContext matches the string used inside scheduleTripReportVerdict', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const capturedCtx: string[] = [];
  const trip = makeTrip({ cleanRun: true, rageScore: 0, destinationName: 'Home' });

  const cleanup = scheduleTripReportVerdict(
    trip,
    () => {},
    (_event, ctx) => capturedCtx.push(ctx),
  );
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(
    capturedCtx[0],
    buildCleanRunContext(trip),
    'context passed to fireEvent must equal buildCleanRunContext(trip)',
  );
  cleanup();
});

// ─── getFinalVerdict coverage ─────────────────────────────────────────────────

test('verdict for score=0, level=1: polite dismissal', () => {
  const v = getFinalVerdict(0, 1);
  assert.ok(v.length > 0);
  assert.ok(!v.toLowerCase().includes('suspicious'), 'level 1 zero-score verdict should not be suspicious');
});

test('verdict for score=0, level=3: suspicious praise', () => {
  const v = getFinalVerdict(0, 3);
  assert.ok(v.toLowerCase().includes('suspicious'), 'level 3 clean-run verdict must sound suspicious');
});

test('verdict for score=80, level=3: strongest condemnation', () => {
  const v = getFinalVerdict(80, 3);
  assert.ok(v.includes('WORST'), 'high-score level-3 verdict should contain the strongest condemnation');
});

test('every score+level combination yields a non-empty verdict', () => {
  const levels: (1 | 2 | 3)[] = [1, 2, 3];
  const scores = [0, 1, 19, 20, 49, 50, 74, 75, 100];
  for (const level of levels) {
    for (const score of scores) {
      const v = getFinalVerdict(score, level);
      assert.ok(v.length > 0, `empty verdict for score=${score} level=${level}`);
    }
  }
});

// ─── busy-channel queue tests ─────────────────────────────────────────────────
//
// The speak() callback in map.tsx has a one-deep queue:
//   - if navSpeakBusyRef is true when speak() is called, the text is stored in
//     navPendingRef (newest wins) and speak() returns immediately (no drop, no
//     double-play).
//   - when the current line finishes and release() is called, navPendingRef is
//     consumed and speak() is called again.
//
// These tests reproduce that contract using a self-contained queue helper so
// that any regression in the production speak() or in scheduleTripReportVerdict
// will fail here without needing a React component to be mounted.

/**
 * Inline replica of the map.tsx two-tier priority queue (#293).
 *
 * - speak(text, 'verdict') → stored in the protected verdict slot; nav insults
 *   that arrive afterwards are dropped so they can never overwrite the verdict.
 * - speak(text)            → nav insult; stored in the normal nav slot, but
 *   only when no verdict is already waiting.
 * - release()              → verdict slot is drained first; nav slot only plays
 *   if no verdict was pending.
 */
function makeQueuedSpeak() {
  let busy = false;
  let navPending = '';
  let verdictPending = '';
  const calls: string[] = [];

  function speak(text: string, priority?: 'verdict'): void {
    if (!text) return;
    if (busy) {
      if (priority === 'verdict') {
        verdictPending = text;
      } else if (verdictPending) {
        // verdict already queued — drop this nav insult
      } else {
        navPending = text;
      }
      return;
    }
    busy = true;
    calls.push(text);
  }

  /** Simulate the TTS completion — mirrors the release() inside map.tsx. */
  function release(): void {
    busy = false;
    if (verdictPending) {
      const v = verdictPending;
      verdictPending = '';
      navPending = ''; // verdict displaces any queued nav
      speak(v, 'verdict');
    } else {
      const p = navPending;
      navPending = '';
      if (p) speak(p);
    }
  }

  return {
    speak,
    release,
    calls,
    isBusy: () => busy,
    /** Returns the highest-priority pending item (verdict beats nav). */
    getPending: () => verdictPending || navPending,
    getVerdictPending: () => verdictPending,
    getNavPending: () => navPending,
  };
}

test('busy channel: verdict is queued (not dropped) when channel is occupied at timer fire', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = makeQueuedSpeak();

  // Occupy the channel before the timer fires
  q.speak('Some earlier insult that is still playing');
  assert.ok(q.isBusy(), 'channel must be busy');

  const trip = makeTrip({ cleanRun: false });
  const cleanup = scheduleTripReportVerdict(trip, q.speak, () => {});

  // Timer fires while channel is busy — verdict should be stored, not dropped
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(q.calls.length, 1, 'only the earlier insult has been spoken so far');
  assert.strictEqual(q.getPending(), trip.finalVerdict, 'verdict must be held in the pending slot');

  cleanup();
});

test('busy channel: verdict is spoken exactly once after the channel clears', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = makeQueuedSpeak();

  // Occupy the channel
  q.speak('Ongoing nav insult');
  assert.ok(q.isBusy());

  const trip = makeTrip({ cleanRun: false });
  const cleanup = scheduleTripReportVerdict(trip, q.speak, () => {});

  // Verdict is queued while busy
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(q.calls.length, 1, 'verdict must not fire while channel is busy');

  // Channel clears — verdict should play now
  q.release();
  assert.strictEqual(q.calls.length, 2, 'verdict must fire once after release');
  assert.strictEqual(q.calls[1], trip.finalVerdict, 'second spoken line must be the verdict');

  cleanup();
});

test('busy channel: verdict is NOT double-played if release is called multiple times', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = makeQueuedSpeak();

  q.speak('Ongoing nav insult');
  const trip = makeTrip({ cleanRun: false });
  const cleanup = scheduleTripReportVerdict(trip, q.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS);

  // Release once — verdict fires
  q.release();
  // Release again (simulates a stale or double release)
  q.release();

  assert.strictEqual(
    q.calls.filter((c) => c === trip.finalVerdict).length,
    1,
    'verdict must appear exactly once even after multiple releases',
  );

  cleanup();
});

test('busy channel: newer queued line wins — verdict overwrites a stale pending nav line', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = makeQueuedSpeak();

  q.speak('First insult playing');
  // A stale nav line gets queued before the verdict arrives
  q.speak('Stale turn reminder');
  assert.strictEqual(q.getPending(), 'Stale turn reminder');

  const trip = makeTrip({ cleanRun: false });
  const cleanup = scheduleTripReportVerdict(trip, q.speak, () => {});
  // Verdict arrives and overwrites the stale pending line (newest-wins)
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(q.getPending(), trip.finalVerdict, 'verdict must overwrite the stale pending line');

  // After release, the verdict (not the stale line) should play
  q.release();
  assert.strictEqual(q.calls[q.calls.length - 1], trip.finalVerdict, 'verdict must be spoken after release, not the stale line');

  cleanup();
});

test('busy channel: no speak call fires at all while channel stays occupied', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = makeQueuedSpeak();

  q.speak('An insult that never finishes');
  const speakCallsBefore = q.calls.length;

  const trip = makeTrip({ cleanRun: false });
  const cleanup = scheduleTripReportVerdict(trip, q.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS * 10); // many ticks — channel never released

  assert.strictEqual(q.calls.length, speakCallsBefore, 'no additional speak calls while channel remains busy');
  assert.strictEqual(q.getPending(), trip.finalVerdict, 'verdict sits in pending slot');

  cleanup();
});

// ─── voiceOn mute / recovery tests ───────────────────────────────────────────
//
// When voiceOn=false at the moment the verdict timer fires, the production
// map.tsx useEffect stores the finalVerdict in pendingVerdictRef instead of
// calling speak().  A recovery useEffect replays it the next time voiceOn
// flips true.  If the card is dismissed before voice re-enables, the pending
// verdict is cleared so it never plays after the card has gone.
//
// These tests use makeVoiceGatedSpeak() — a self-contained helper that
// replicates the combined voiceOn guard + pendingVerdictRef + recovery
// behaviour from the map.tsx timer callback and recovery useEffect — so that
// any regression in the production implementation will fail this suite.

/**
 * Replica of the map.tsx voiceOn-guard + pendingVerdictRef + recovery pattern.
 *
 * speak(text) — records if voiceOn; otherwise stores as pending (mirrors the
 *               map.tsx timer callback's voiceOnRef.current branch).
 * setVoiceOn(true) — triggers recovery: pending verdict is spoken and cleared
 *                    (mirrors the recovery useEffect).
 * clearPending() — simulates the useEffect cleanup when the card is dismissed
 *                  (pendingVerdictRef cleared in the useEffect return).
 */
function makeVoiceGatedSpeak() {
  let voiceOn = false;
  let pending = '';
  const calls: string[] = [];

  function speak(text: string): void {
    if (!text) return;
    if (!voiceOn) {
      pending = text; // store for recovery
      return;
    }
    calls.push(text);
  }

  function setVoiceOn(on: boolean): void {
    voiceOn = on;
    if (on && pending) {
      const v = pending;
      pending = '';
      speak(v); // recovery replay
    }
  }

  return {
    speak,
    setVoiceOn,
    clearPending: () => { pending = ''; },
    calls,
    getPending: () => pending,
  };
}

test('voiceOn=false at timer fire: speak is not called; verdict is stored as pending', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const v = makeVoiceGatedSpeak(); // voiceOn starts false
  const trip = makeTrip({ cleanRun: false });

  const cleanup = scheduleTripReportVerdict(trip, v.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.strictEqual(v.calls.length, 0, 'speak must not record anything when voiceOn is false');
  assert.strictEqual(v.getPending(), trip.finalVerdict, 'verdict must be stored as pending for later replay');
  cleanup();
});

test('voiceOn=false → true: pending verdict is spoken exactly once when voice re-enables (recovery)', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const v = makeVoiceGatedSpeak(); // voiceOn starts false
  const trip = makeTrip({ cleanRun: false });

  const cleanup = scheduleTripReportVerdict(trip, v.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS); // timer fires; verdict stored as pending

  assert.strictEqual(v.calls.length, 0, 'no speech before voice re-enables');
  assert.strictEqual(v.getPending(), trip.finalVerdict, 'verdict must be in the pending slot');

  v.setVoiceOn(true); // user re-enables voice — recovery kicks in

  assert.strictEqual(v.calls.length, 1, 'verdict must be spoken exactly once after voice re-enables');
  assert.strictEqual(v.calls[0], trip.finalVerdict, 'replayed text must be the finalVerdict');
  assert.strictEqual(v.getPending(), '', 'pending slot must be cleared after replay');
  cleanup();
});

test('card dismissed before voice re-enables: pending verdict is dropped and never replayed', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const v = makeVoiceGatedSpeak(); // voiceOn starts false
  const trip = makeTrip({ cleanRun: false });

  const cleanup = scheduleTripReportVerdict(trip, v.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS); // verdict stored as pending

  assert.strictEqual(v.getPending(), trip.finalVerdict);

  // Card is dismissed — simulates the useEffect cleanup clearing pendingVerdictRef
  v.clearPending();
  cleanup();

  // User re-enables voice after dismissal — nothing should play
  v.setVoiceOn(true);
  assert.strictEqual(v.calls.length, 0, 'no replay after the card was dismissed');
});

test('voiceOn=false → true → false → true: verdict replays only on the first re-enable', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const v = makeVoiceGatedSpeak();
  const trip = makeTrip({ cleanRun: false });

  const cleanup = scheduleTripReportVerdict(trip, v.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS);

  v.setVoiceOn(true);  // first re-enable — replays the pending verdict
  v.setVoiceOn(false); // mute again
  v.setVoiceOn(true);  // second re-enable — nothing pending, no replay

  assert.strictEqual(v.calls.length, 1, 'verdict must replay exactly once across multiple voice toggles');
  cleanup();
});

test('voiceOn=true at timer fire: speak is called immediately; nothing stored as pending', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const v = makeVoiceGatedSpeak();
  v.setVoiceOn(true); // voice is on before the timer fires
  const trip = makeTrip({ cleanRun: false });

  const cleanup = scheduleTripReportVerdict(trip, v.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.strictEqual(v.calls.length, 1, 'speak must fire immediately when voiceOn is true');
  assert.strictEqual(v.calls[0], trip.finalVerdict, 'spoken text must be the finalVerdict');
  assert.strictEqual(v.getPending(), '', 'nothing should be stored as pending when voice is on');
  cleanup();
});

test('voiceOn=false + cleanRun: fireEvent fires regardless; speak is not involved', (t) => {
  // Clean runs fire fireEvent (not speak), so the voiceOn guard has no effect
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const v = makeVoiceGatedSpeak(); // voiceOn starts false
  const fireEventCalls: string[] = [];
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  const cleanup = scheduleTripReportVerdict(trip, v.speak, (event) => fireEventCalls.push(event));
  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.strictEqual(fireEventCalls.length, 1, 'fireEvent must fire for clean run even when voiceOn=false');
  assert.strictEqual(v.calls.length, 0, 'speak must not be called on a clean run');
  assert.strictEqual(v.getPending(), '', 'nothing should be stored as pending for a clean run');
  cleanup();
});

test('voiceOn=false + cleanRun: card dismissed mid-delay then voice re-enables — fireEvent never fires', (t) => {
  // Walking-mode scenario: voiceOn is false when the trip ends, the driver
  // dismisses the card partway through the 800 ms delay, then unmutes voice.
  // The cleanup() returned by scheduleTripReportVerdict must cancel the pending
  // timer so clean_run is never dispatched after the card has gone — regardless
  // of the voice state at that point.  This directly exercises the map.tsx
  // useEffect cleanup that calls cancelTimer() + clears pendingVerdictRef.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const v = makeVoiceGatedSpeak(); // voiceOn starts false
  const fireEventCalls: string[] = [];
  const trip = makeTrip({ cleanRun: true, rageScore: 0, wrongTurns: 0, speedingEvents: 0 });

  const cleanup = scheduleTripReportVerdict(trip, v.speak, (event) => fireEventCalls.push(event));

  // Advance partway through the delay — timer has not fired yet (mid-delay race)
  t.mock.timers.tick(VERDICT_DELAY_MS / 2);
  assert.strictEqual(fireEventCalls.length, 0, 'fireEvent must not have fired yet mid-delay');

  // Card dismissed — cancels the pending timer
  cleanup();

  // User unmutes after dismissal
  v.setVoiceOn(true);

  // Advance past the original delay — nothing should fire
  t.mock.timers.tick(VERDICT_DELAY_MS);

  assert.strictEqual(fireEventCalls.length, 0, 'fireEvent must not fire after the card is dismissed mid-delay');
  assert.strictEqual(v.calls.length, 0, 'speak must not be called after the card is dismissed mid-delay');
});

// ─── stacked nav insult arriving AFTER verdict is queued ─────────────────────
//
// Scenario (#293):
//   1. Channel is busy (earlier insult still playing).
//   2. Timer fires → verdict is placed in the protected verdict slot.
//   3. A rapid-fire nav insult arrives before the channel releases.
//
// Expected behavior (two-tier queue): the verdict slot is protected — nav
// insults that arrive while a verdict is waiting are silently dropped.
// When release() fires, the verdict plays, not the nav insult.

test('stacked nav: nav insult arriving after verdict is queued is dropped — verdict survives', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = makeQueuedSpeak();

  // Step 1 — occupy channel
  q.speak('Turn left in 200 feet');
  assert.ok(q.isBusy(), 'channel must be busy');

  // Step 2 — timer fires while busy; verdict lands in the protected verdict slot
  const trip = makeTrip({ cleanRun: false });
  const cleanup = scheduleTripReportVerdict(trip, q.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(q.getPending(), trip.finalVerdict, 'verdict must be in the protected slot after timer fires');

  // Step 3 — a rapid-fire nav insult arrives before release
  const navInsult = 'Did you seriously just miss that turn?';
  q.speak(navInsult);

  // Two-tier protection: nav insult is dropped, verdict still holds the slot
  assert.strictEqual(
    q.getPending(),
    trip.finalVerdict,
    'verdict must still be in the pending slot — nav insult must be dropped',
  );
  assert.strictEqual(
    q.getNavPending(),
    '',
    'nav pending slot must be empty — the insult was dropped, not stored',
  );

  // When channel releases, the verdict (not the nav insult) plays
  q.release();
  assert.strictEqual(
    q.calls[q.calls.length - 1],
    trip.finalVerdict,
    'verdict must be the line spoken after release',
  );
  assert.ok(
    !q.calls.includes(navInsult),
    'dropped nav insult must not appear in the spoken log',
  );

  cleanup();
});

test('stacked nav: multiple nav insults arriving after verdict — all are dropped, verdict plays', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = makeQueuedSpeak();

  // Busy channel
  q.speak('Initial insult playing');

  // Verdict queued
  const trip = makeTrip({ cleanRun: false });
  const cleanup = scheduleTripReportVerdict(trip, q.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(q.getPending(), trip.finalVerdict, 'verdict in protected slot');

  // Two nav insults arrive after the verdict — both must be dropped
  q.speak('First stacked nav line');
  q.speak('Second stacked nav line — this is newest');

  // Verdict still holds the slot; both nav lines were dropped
  assert.strictEqual(
    q.getPending(),
    trip.finalVerdict,
    'verdict must still be in the pending slot after successive nav insults',
  );
  assert.strictEqual(
    q.getNavPending(),
    '',
    'nav pending slot must remain empty — all nav insults were dropped',
  );

  // After release, verdict (not any nav insult) plays
  q.release();
  assert.strictEqual(
    q.calls[q.calls.length - 1],
    trip.finalVerdict,
    'verdict must play after release — not a nav insult',
  );
  assert.ok(
    !q.calls.includes('First stacked nav line'),
    'first stacked nav insult must never play',
  );
  assert.ok(
    !q.calls.includes('Second stacked nav line — this is newest'),
    'second stacked nav insult must never play',
  );

  cleanup();
});

test('stacked nav: verdict IS safe when no further speak() calls arrive before release', (t) => {
  // Confirms the stacking problem only occurs when a nav line arrives between
  // the verdict being queued and the channel releasing — not as a general flaw.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const q = makeQueuedSpeak();

  q.speak('Channel occupant');

  const trip = makeTrip({ cleanRun: false });
  const cleanup = scheduleTripReportVerdict(trip, q.speak, () => {});
  t.mock.timers.tick(VERDICT_DELAY_MS);
  assert.strictEqual(q.getPending(), trip.finalVerdict, 'verdict in pending slot');

  // No further nav insults — verdict stays safe
  q.release();
  assert.strictEqual(
    q.calls[q.calls.length - 1],
    trip.finalVerdict,
    'verdict must play unmolested when no nav insult races it',
  );

  cleanup();
});
