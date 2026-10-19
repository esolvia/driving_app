/**
 * Tests for the Trip Report Card gate logic inside stopDrive.
 *
 * stopDrive decides:
 *   - Show report: arrivedAt is set + destination is known + elapsed >= 60s
 *   - Show cancel toast: no arrivedAt + elapsed > 0
 *   - Show nothing: trip never properly started (elapsed === 0)
 *
 * Because stopDrive lives inside a React component, we extract and test
 * the pure gate logic here so regressions are caught before they ship.
 *
 * Run: pnpm --filter @workspace/road-rage-mobile run test
 */
import { test } from "node:test";

import assert from "node:assert/strict";

import * as fs from "node:fs";

import * as path from "node:path";

import {
  getFinalVerdict,
  isCleanRun,
  CLEAN_RUN_MAX_SCORE,
  saveTripSummary,
  loadTripHistory,
  _setStorageForTesting,
} from "../lib/tripHistory";

import type { TripSummary } from "../lib/tripHistory";

import { laneIgnorePoints } from "../lib/rageEventHelpers";
import {
  ARRIVE_CONSECUTIVE,
  ARRIVE_METERS,
} from "../lib/arrivalDebounce";

// ─── source-level guard: map.tsx must use elapsed >= 60 ──────────────────────
//
// The trip-report gate in stopDrive must require at least 60 seconds before
// showing the Trip Report Card. Any value below 60 would let zero-second or
// tap-and-stop trips generate a confusing report. This test reads the actual
// source so a future edit to the threshold is caught immediately.

const MAP_SRC = fs.readFileSync(path.join(__dirname, "../app/map.tsx"), "utf8");
const ARRIVAL_DEBOUNCE_SRC = fs.readFileSync(
  path.join(__dirname, "../lib/arrivalDebounce.ts"),
  "utf8",
);

test("stopDrive guard in map.tsx uses elapsed >= 60, not a smaller value", () => {
  // The guard line must contain `elapsed >= 60` (or higher).
  // Match the pattern and extract the RHS number so the failure message is informative.
  const match = MAP_SRC.match(/elapsed\s*>=\s*(\d+)/);

  assert.ok(
    match !== null,
    "map.tsx must contain an `elapsed >= <n>` trip-duration guard inside stopDrive",
  );

  const threshold = parseInt(match![1], 10);

  assert.ok(
    threshold >= 60,
    `trip-duration guard must be >= 60s, found elapsed >= ${threshold}`,
  );
});

test("stopDrive guard line in map.tsx is inside the arrivedAt branch (not a stray comparison)", () => {
  // The guard must appear in the context of the arrivedAt && dest check,
  // confirming it's the real trip-report gate and not an unrelated elapsed comparison.
  const hasFullGuard =
    MAP_SRC.includes("arrivedAt && dest") && /elapsed\s*>=\s*6\d/.test(MAP_SRC);
  assert.ok(
    hasFullGuard,
    "map.tsx must have both `arrivedAt && dest` and `elapsed >= 6x` in stopDrive",
  );
});

test("stopDrive guard is a single conjunction — arrivedAt && dest && elapsed >= 60 in one expression", () => {
  // The three conditions must appear as one &&-joined expression, not split across
  // separate if-statements or early-returns.  A refactor that writes:
  //
  //   if (arrivedAt && dest) {
  //     if (elapsed >= 60) { … }
  //   }
  //
  // would still pass the individual pattern checks above but would fail here,
  // because the full three-part conjunction no longer exists on a single expression.
  const conjunctionRe = /arrivedAt\s*&&\s*dest\s*&&\s*elapsed\s*>=\s*(\d+)/;
  const match = MAP_SRC.match(conjunctionRe);
  assert.ok(
    match !== null,
    "map.tsx stopDrive must check `arrivedAt && dest && elapsed >= <n>` as a single " +
      "conjunction; splitting it into nested ifs or reordering the operands breaks this guard",
  );
  const threshold = parseInt(match![1], 10);
  assert.ok(
    threshold >= 60,
    `elapsed threshold in the conjunction must be >= 60, found ${threshold}`,
  );
});

test("stopDrive conjunction order: arrivedAt && dest precedes elapsed check (short-circuit is intact)", () => {
  // The short-circuit order matters: arrivedAt is the cheapest, most-selective
  // predicate and must appear before elapsed so the 60-second arithmetic is
  // never evaluated on a non-arrival.  If a future edit swaps the order —
  // e.g. `elapsed >= 60 && arrivedAt && dest` — this test catches it.
  const arrivedIdx = MAP_SRC.indexOf("arrivedAt && dest && elapsed");
  const elapsedIdx = MAP_SRC.indexOf("elapsed >= 60");
  assert.ok(
    arrivedIdx !== -1,
    "map.tsx must contain the full `arrivedAt && dest && elapsed` conjunction",
  );
  assert.ok(elapsedIdx !== -1, "map.tsx must contain `elapsed >= 60`");
  assert.ok(
    arrivedIdx < elapsedIdx,
    "`arrivedAt && dest` must appear before `elapsed >= 60` in the conjunction — arrival is checked first to short-circuit",
  );
});

// ─── source-level guard: simulated drive arrival stays counter-safe (#571) ──
//
// The simulated drive ends the trip when the coordinate index runs off the end
// of the route array (`i >= coords.length`) — deterministic and inherently
// immune to GPS noise, so it doesn't need the 3-consecutive-fix arrival
// debounce that guards the real GPS path. But if a future edit changes the sim
// path to a distance check (`distToDest < ARRIVE_METERS`) WITHOUT also applying
// the consecutive-arrival counter, false early arrivals could silently return
// in demo/test mode. These tests read the sim setInterval block from source and
// enforce: either keep the coord-index approach, or bring the counter with you.

/** Extract the simulated-drive setInterval callback body from map.tsx. */
function extractSimIntervalBlock(): string {
  const start = MAP_SRC.indexOf("simTimerRef.current = setInterval(");

  assert.ok(
    start !== -1,
    "map.tsx must assign simTimerRef.current = setInterval(...)",
  );

  // The sim tick runs every 500 ms; the callback closes with `}, 500);`.
  const end = MAP_SRC.indexOf("}, 500);", start);

  assert.ok(
    end !== -1,
    "sim setInterval callback must close with `}, 500);` — if the tick rate changed, update this test",
  );

  return MAP_SRC.slice(start, end);
}

test("simulated arrival still uses the coord-index check (i >= coords.length) that triggers stopDrive", () => {
  const block = extractSimIntervalBlock();

  assert.ok(
    /i\s*>=\s*coords\.length/.test(block),
    "sim drive must detect arrival via `i >= coords.length` (deterministic end-of-route), or be rewritten with the arrival counter — see companion test",
  );

  // The index check must actually be the arrival path: stopDrive fires inside the block.
  const idxCheck = block.search(/i\s*>=\s*coords\.length/);

  const stopIdx = block.indexOf("stopDrive(", idxCheck);

  assert.ok(
    stopIdx !== -1,
    "stopDrive( must be called after the `i >= coords.length` check inside the sim tick — the coord-index check must remain the arrival trigger",
  );
});

test("sim path never uses a bare distance-based arrival without the consecutive-arrival counter", () => {
  const block = extractSimIntervalBlock();

  const usesDistanceArrival =
    /distToDest\s*<=?\s*ARRIVE_METERS/.test(block) ||
    /ARRIVE_METERS/.test(block);

  if (usesDistanceArrival) {
    // Distance-based arrival is only acceptable WITH the debounce counter.
    assert.ok(
      block.includes("arriveCountRef") && block.includes("ARRIVE_CONSECUTIVE"),
      "sim drive switched to a distance-based arrival check (ARRIVE_METERS) but is missing the " +
        "arriveCountRef / ARRIVE_CONSECUTIVE debounce — a single noisy tick could end the trip early. " +
        "Apply the same 3-consecutive-reading counter the GPS path uses, or revert to `i >= coords.length`.",
    );
  }

  // Sanity: the GPS path's debounced pattern still exists elsewhere in the file,
  // so the counter guard referenced above remains available to copy.
  assert.ok(
    MAP_SRC.includes("advanceArrivalDebounce") &&
      ARRIVE_CONSECUTIVE === 3,
    "map.tsx must retain the production 3-reading arrival debounce used by the GPS path",
  );
});

// ─── pure gate logic mirrored from stopDrive ─────────────────────────────────

const MIN_TRIP_SECONDS = 60;

interface StopDriveDecision {
  showReport: boolean;
  showCancelToast: boolean;
  report: TripSummary | null;
}

function evaluateStopDrive(opts: {
  arrivedAt: string | undefined;
  destination: { shortName: string } | null;
  elapsed: number;
  rageScore: number;
  rageLevel: 1 | 2 | 3;
  distanceMeters: number;
  wrongTurns: number;
  speedingEvents: number;
}): StopDriveDecision {
  const {
    arrivedAt,
    destination,
    elapsed,
    rageScore,
    rageLevel,
    distanceMeters,
    wrongTurns,
    speedingEvents,
  } = opts;

  const shouldReport =
    !!arrivedAt && !!destination && elapsed >= MIN_TRIP_SECONDS;
  const shouldToast = !arrivedAt && elapsed > 0;

  const report: TripSummary | null = shouldReport
    ? {
        id: "test-id",
        date: new Date().toISOString(),
        destinationName: arrivedAt!,
        distanceMeters,
        durationSeconds: elapsed,
        rageScore,
        rageLevel,
        wrongTurns,
        speedingEvents,
        finalVerdict: getFinalVerdict(rageScore, rageLevel),
        cleanRun: isCleanRun(rageScore, wrongTurns, speedingEvents),
      }
    : null;

  return { showReport: shouldReport, showCancelToast: shouldToast, report };
}

// ─── helpers ─────────────────────────────────────────────────────────────────

const dest = { shortName: "Trader Joes" };

// ─── cancel before arrival ────────────────────────────────────────────────────

test("manual stop mid-trip: no report, shows cancel toast", () => {
  const r = evaluateStopDrive({
    arrivedAt: undefined,
    destination: dest,
    elapsed: 120,
    rageScore: 30,
    rageLevel: 2,
    distanceMeters: 3000,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.showReport,
    false,
    "report must NOT show on manual stop",
  );
  assert.strictEqual(
    r.showCancelToast,
    true,
    "cancel toast MUST show on manual stop",
  );
  assert.strictEqual(r.report, null);
});

test("manual stop with zero elapsed: no report, no toast (trip never started)", () => {
  const r = evaluateStopDrive({
    arrivedAt: undefined,
    destination: dest,
    elapsed: 0,
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 0,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(r.showReport, false);
  assert.strictEqual(
    r.showCancelToast,
    false,
    "no toast when trip never started",
  );
});

// ─── arrival below 60-second minimum ─────────────────────────────────────────

test("arrival at 0s: no report (zero-second trip guard)", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Starbucks",
    destination: dest,
    elapsed: 0,
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 0,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.showReport,
    false,
    "zero-second trip must not produce a report",
  );
  assert.strictEqual(r.showCancelToast, false);
});

test("arrival at 59s: no report (below 60s threshold)", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Home",
    destination: dest,
    elapsed: 59,
    rageScore: 10,
    rageLevel: 1,
    distanceMeters: 500,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.showReport,
    false,
    "sub-60s trip must not produce a report",
  );
});

// ─── valid arrival ────────────────────────────────────────────────────────────

test("arrival at exactly 60s: report shown", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Work",
    destination: dest,
    elapsed: 60,
    rageScore: 20,
    rageLevel: 2,
    distanceMeters: 2000,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.showReport,
    true,
    "exactly 60s arrival should show report",
  );
  assert.strictEqual(r.showCancelToast, false);
  assert.ok(r.report !== null);
});

test("arrival at 600s: report has correct destination name", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Costco",
    destination: dest,
    elapsed: 600,
    rageScore: 45,
    rageLevel: 3,
    distanceMeters: 8000,
    wrongTurns: 2,
    speedingEvents: 1,
  });
  assert.strictEqual(r.showReport, true);
  assert.strictEqual(r.report?.destinationName, "Costco");
});

test("report duration is the actual elapsed seconds, not zero", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Airport",
    destination: dest,
    elapsed: 1800,
    rageScore: 60,
    rageLevel: 3,
    distanceMeters: 20000,
    wrongTurns: 1,
    speedingEvents: 4,
  });
  assert.ok(r.report !== null);
  assert.ok(r.report!.durationSeconds > 0, "trip duration must be positive");
  assert.strictEqual(r.report!.durationSeconds, 1800);
});

// ─── destination ref safety ───────────────────────────────────────────────────

test("arrival with null destination ref: no report (guards stale-closure regression)", () => {
  // This mirrors the pre-fix stale-closure bug where destination could be null
  // inside the empty-dep stopDrive callback.
  const r = evaluateStopDrive({
    arrivedAt: "Somewhere",
    destination: null, // simulates the stale ref returning null
    elapsed: 300,
    rageScore: 50,
    rageLevel: 2,
    distanceMeters: 5000,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.showReport,
    false,
    "null destination must suppress the report",
  );
});

// ─── rage score in report ─────────────────────────────────────────────────────

test("rage score from report matches the live score passed in", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Mall",
    destination: dest,
    elapsed: 300,
    rageScore: 77,
    rageLevel: 3,
    distanceMeters: 6000,
    wrongTurns: 3,
    speedingEvents: 2,
  });
  assert.strictEqual(r.report?.rageScore, 77);
});

test("final verdict is non-empty for every valid arrival", () => {
  const levels: (1 | 2 | 3)[] = [1, 2, 3];
  const scores = [0, 20, 50, 80, 100];
  for (const rageLevel of levels) {
    for (const rageScore of scores) {
      const r = evaluateStopDrive({
        arrivedAt: "Test",
        destination: dest,
        elapsed: 120,
        rageScore,
        rageLevel,
        distanceMeters: 1000,
        wrongTurns: 0,
        speedingEvents: 0,
      });
      assert.ok(
        r.report?.finalVerdict?.length,
        `empty verdict for score=${rageScore} level=${rageLevel}`,
      );
    }
  }
});

// ─── score-before-reset ordering (Task #134) ─────────────────────────────────
//
// In stopDrive, the trip report is built inside a nested setState updater:
//
//   setRageScore((currentScore) => {
//     // snapshot uses currentScore here  ← must happen FIRST
//     trip = { rageScore: currentScore, ... };
//     setTripReport(trip);
//     return 0;                           ← reset happens AFTER
//   });
//
// These tests model both orderings so a future refactor that accidentally
// captures the post-reset value (0) is caught immediately.

/**
 * Simulate the CORRECT ordering: snapshot is taken with the live score BEFORE
 * the updater returns 0 (i.e., currentScore is the real accumulated value).
 */
function snapshotThenReset(liveScore: number): {
  reportScore: number;
  resetScore: number;
} {
  let reportScore = -1;
  // Mirrors: setRageScore((currentScore) => { trip.rageScore = currentScore; return 0; })
  const nextState = (currentScore: number): number => {
    reportScore = currentScore; // snapshot first
    return 0; // then reset
  };
  const resetScore = nextState(liveScore);
  return { reportScore, resetScore };
}

/**
 * Simulate the BROKEN ordering: score is reset to 0 before the snapshot
 * is taken, so the report would always show 0.
 */
function resetThenSnapshot(liveScore: number): {
  reportScore: number;
  resetScore: number;
} {
  let resetScore = 0; // reset happens first
  const reportScore = resetScore; // snapshot reads the already-reset value
  void liveScore;
  return { reportScore, resetScore };
}

test("correct ordering: report captures pre-reset score, state becomes 0", () => {
  const liveScore = 42;
  const { reportScore, resetScore } = snapshotThenReset(liveScore);
  assert.strictEqual(
    reportScore,
    liveScore,
    "report must capture the live score before reset",
  );
  assert.strictEqual(resetScore, 0, "state must be reset to 0 after snapshot");
});

test("broken ordering would silently show 0 — confirms why ordering matters", () => {
  const liveScore = 42;
  const { reportScore } = resetThenSnapshot(liveScore);
  // This documents what the bug looks like: report gets 0 instead of 42.
  assert.strictEqual(
    reportScore,
    0,
    "broken ordering always produces 0 (this is the bug we guard against)",
  );
});

test("report rageScore is never 0 when driver accumulated rage (score > 0)", () => {
  const raggyScores = [1, 10, 25, 50, 75, 100];
  for (const liveScore of raggyScores) {
    const { reportScore } = snapshotThenReset(liveScore);
    assert.ok(
      reportScore > 0,
      `report score must be > 0 when driver had rage=${liveScore}, got ${reportScore}`,
    );
    assert.strictEqual(
      reportScore,
      liveScore,
      `report must equal the pre-reset score (${liveScore}), not the post-reset 0`,
    );
  }
});

test("report rageScore equals pre-reset value across several realistic trips", () => {
  const trips: Array<{ score: number; label: string }> = [
    { score: 5, label: "chill commute" },
    { score: 33, label: "mild road rage" },
    { score: 67, label: "heated drive" },
    { score: 99, label: "nuclear meltdown" },
  ];
  for (const { score, label } of trips) {
    const r = evaluateStopDrive({
      arrivedAt: "Destination",
      destination: dest,
      elapsed: 300,
      rageScore: score,
      rageLevel: score > 66 ? 3 : score > 33 ? 2 : 1,
      distanceMeters: 5000,
      wrongTurns: 0,
      speedingEvents: 0,
    });
    assert.strictEqual(
      r.report?.rageScore,
      score,
      `${label}: report.rageScore must be ${score}, not 0`,
    );
  }
});

test("reset is independent of snapshot — both sides work correctly together", () => {
  // End-to-end model of the full setState updater pattern:
  // the report gets the live value AND the state resets to 0 in the same call.
  const liveScore = 58;
  const { reportScore, resetScore } = snapshotThenReset(liveScore);

  // Report shows the real trip score
  assert.strictEqual(reportScore, liveScore);
  // State is cleared for the next trip
  assert.strictEqual(resetScore, 0);
  // The two values are distinct — snapshot ≠ post-reset
  assert.notStrictEqual(reportScore, resetScore);
});

// ─── cleanRun flag on TripSummary ────────────────────────────────────────────
//
// isCleanRun() gates the Easter egg badge and the clean-run verbal celebration.
// These tests confirm that evaluateStopDrive wires cleanRun correctly so the
// flag always matches what isCleanRun() would compute for the same inputs.

test("cleanRun is true when score ≤ CLEAN_RUN_MAX_SCORE, no wrong turns, no speeding", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Work",
    destination: dest,
    elapsed: 300,
    rageScore: CLEAN_RUN_MAX_SCORE,
    rageLevel: 1,
    distanceMeters: 5000,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.ok(r.report !== null);
  assert.strictEqual(
    r.report!.cleanRun,
    true,
    "perfect trip must set cleanRun=true",
  );
});

test("cleanRun is true at score 0 with no incidents", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Home",
    destination: dest,
    elapsed: 120,
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 1000,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.ok(r.report !== null);
  assert.strictEqual(
    r.report!.cleanRun,
    true,
    "zero-score no-incident trip must be a clean run",
  );
});

test("cleanRun is false when speedingEvents > 0 even if score is 0", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Gym",
    destination: dest,
    elapsed: 300,
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 3000,
    wrongTurns: 0,
    speedingEvents: 1,
  });
  assert.ok(r.report !== null);
  assert.strictEqual(
    r.report!.cleanRun,
    false,
    "single speeding event must disqualify clean run",
  );
});

test("cleanRun is false when wrongTurns > 0 even if score is 0", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Park",
    destination: dest,
    elapsed: 300,
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 2000,
    wrongTurns: 1,
    speedingEvents: 0,
  });
  assert.ok(r.report !== null);
  assert.strictEqual(
    r.report!.cleanRun,
    false,
    "single wrong turn must disqualify clean run",
  );
});

test("cleanRun is false when score exceeds CLEAN_RUN_MAX_SCORE even with no incidents", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Airport",
    destination: dest,
    elapsed: 1800,
    rageScore: CLEAN_RUN_MAX_SCORE + 1,
    rageLevel: 1,
    distanceMeters: 20000,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.ok(r.report !== null);
  assert.strictEqual(
    r.report!.cleanRun,
    false,
    `score ${CLEAN_RUN_MAX_SCORE + 1} must disqualify clean run`,
  );
});

test("cleanRun is false when both wrongTurns and speedingEvents are set", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Mall",
    destination: dest,
    elapsed: 600,
    rageScore: 45,
    rageLevel: 2,
    distanceMeters: 8000,
    wrongTurns: 2,
    speedingEvents: 3,
  });
  assert.ok(r.report !== null);
  assert.strictEqual(
    r.report!.cleanRun,
    false,
    "wrong turns + speeding must disqualify clean run",
  );
});

// ─── cleanRun never set on cancelled or short trips ──────────────────────────
//
// These tests guard against a future refactor that initialises cleanRun before
// the shouldReport check, which would silently set the Easter-egg flag on
// non-trips (cancelled mid-drive, sub-60s arrivals, zero-elapsed trips).
//
// The contract: if report === null, there is no cleanRun field at all.

test("cleanRun is absent: manual stop mid-trip (no arrivedAt, elapsed > 0)", () => {
  const r = evaluateStopDrive({
    arrivedAt: undefined,
    destination: dest,
    elapsed: 300,
    rageScore: 0, // perfect score — but it was cancelled
    rageLevel: 1,
    distanceMeters: 5000,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(r.report, null, "cancelled trip must produce no report");
  // No cleanRun field can exist when report is null
  assert.ok(!r.report, "cleanRun cannot be set when there is no report");
});

test("cleanRun is absent: manual stop mid-trip with rage accumulated", () => {
  const r = evaluateStopDrive({
    arrivedAt: undefined,
    destination: dest,
    elapsed: 120,
    rageScore: 85,
    rageLevel: 3,
    distanceMeters: 2000,
    wrongTurns: 2,
    speedingEvents: 5,
  });
  assert.strictEqual(r.report, null, "cancelled trip must produce no report");
});

test("cleanRun is absent: zero-elapsed trip (trip never properly started)", () => {
  const r = evaluateStopDrive({
    arrivedAt: undefined,
    destination: dest,
    elapsed: 0,
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 0,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.report,
    null,
    "zero-elapsed trip must produce no report",
  );
  assert.strictEqual(
    r.showCancelToast,
    false,
    "no toast when trip never started",
  );
});

test("cleanRun is absent: arrival at 0s (zero-second trip guard)", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Home",
    destination: dest,
    elapsed: 0, // arrived immediately — not a real trip
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 0,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.report,
    null,
    "zero-second arrival must produce no report",
  );
});

test("cleanRun is absent: sub-60s arrival (below minimum trip duration)", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Coffee Shop",
    destination: dest,
    elapsed: 59, // one second below the 60s gate
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 400,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(r.report, null, "sub-60s arrival must produce no report");
});

test("cleanRun is absent: sub-60s arrival even when score is perfect (Easter egg must not fire)", () => {
  // Worst case: a "perfect" short trip — score 0, no incidents — but elapsed < 60s.
  // Without an explicit guard, a refactor that initialises cleanRun eagerly
  // could mark this as a clean run and trigger the Easter egg badge.
  const r = evaluateStopDrive({
    arrivedAt: "School",
    destination: dest,
    elapsed: 30,
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 200,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.report,
    null,
    "short perfect trip must still produce no report",
  );
  // Explicitly confirm the cleanRun flag cannot be read off a null report
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  assert.strictEqual(
    (r.report as any)?.cleanRun,
    undefined,
    "cleanRun must be undefined when report is null",
  );
});

test("cleanRun is absent: no destination set at trip end (stale-closure edge case)", () => {
  const r = evaluateStopDrive({
    arrivedAt: "Somewhere",
    destination: null, // dest ref was null — mirrors the stale-closure scenario
    elapsed: 300,
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 5000,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.report,
    null,
    "null destination must suppress the report and cleanRun",
  );
});

test("cleanRun flag matches isCleanRun() for a broad matrix of inputs", () => {
  const cases: Array<{
    rageScore: number;
    wrongTurns: number;
    speedingEvents: number;
  }> = [
    { rageScore: 0, wrongTurns: 0, speedingEvents: 0 },
    { rageScore: 5, wrongTurns: 0, speedingEvents: 0 },
    { rageScore: 6, wrongTurns: 0, speedingEvents: 0 },
    { rageScore: 0, wrongTurns: 1, speedingEvents: 0 },
    { rageScore: 0, wrongTurns: 0, speedingEvents: 1 },
    { rageScore: 0, wrongTurns: 3, speedingEvents: 5 },
    { rageScore: 50, wrongTurns: 0, speedingEvents: 0 },
    { rageScore: 50, wrongTurns: 2, speedingEvents: 2 },
    { rageScore: 5, wrongTurns: 1, speedingEvents: 0 },
    { rageScore: 5, wrongTurns: 0, speedingEvents: 1 },
  ];
  for (const { rageScore, wrongTurns, speedingEvents } of cases) {
    const r = evaluateStopDrive({
      arrivedAt: "Destination",
      destination: dest,
      elapsed: 300,
      rageScore,
      rageLevel: rageScore > 66 ? 3 : rageScore > 33 ? 2 : 1,
      distanceMeters: 5000,
      wrongTurns,
      speedingEvents,
    });
    assert.ok(r.report !== null);
    const expected = isCleanRun(rageScore, wrongTurns, speedingEvents);
    assert.strictEqual(
      r.report!.cleanRun,
      expected,
      `cleanRun mismatch for score=${rageScore} wrongTurns=${wrongTurns} speedingEvents=${speedingEvents}: expected ${expected}`,
    );
  }
});

// ─── speedingLastFiredRef reset on stopDrive ──────────────────────────────────
//
// stopDrive must zero speedingLastFiredRef.current so the 60-second cooldown
// timestamp from trip 1 cannot silently suppress the first speeding shame on
// trip 2. These tests confirm the reset is present in the source and that the
// cooldown gate behaves correctly when reset vs. not reset.

test("stopDrive source resets speedingLastFiredRef to 0", () => {
  // The line `speedingLastFiredRef.current = 0;` must appear after the
  // speeding timer is cleared inside stopDrive. We scan for it so a future
  // refactor that accidentally removes it is caught immediately.
  const hasReset = MAP_SRC.includes("speedingLastFiredRef.current = 0");
  assert.ok(
    hasReset,
    "stopDrive must set speedingLastFiredRef.current = 0 to clear the cooldown between trips",
  );
});

test("speedingLastFiredRef reset appears in the same stopDrive block as speedingFiredRef reset", () => {
  // Both resets must co-locate — if speedingFiredRef is cleared but
  // speedingLastFiredRef is not (or vice-versa), the cooldown state is
  // inconsistent. Confirm both strings appear in the source.
  const hasFiredReset = MAP_SRC.includes("speedingFiredRef.current = false");
  const hasLastFiredReset = MAP_SRC.includes(
    "speedingLastFiredRef.current = 0",
  );
  assert.ok(
    hasFiredReset,
    "stopDrive must reset speedingFiredRef.current to false",
  );
  assert.ok(
    hasLastFiredReset,
    "stopDrive must reset speedingLastFiredRef.current to 0",
  );
});

// ─── pure cooldown-gate model ─────────────────────────────────────────────────
//
// The speeding shame check in map.tsx is:
//
//   if (now - speedingLastFiredRef.current >= 60_000) { fire shame }
//
// These tests model that gate directly to prove:
//   - After reset (lastFired = 0), shame fires immediately on trip 2.
//   - Without reset (lastFired = recent timestamp), shame is blocked for ~60 s.

const COOLDOWN_MS = 60_000;

/** Returns true if the shame quip is allowed to fire given the last-fired timestamp. */
function cooldownAllows(lastFiredMs: number, nowMs: number): boolean {
  return nowMs - lastFiredMs >= COOLDOWN_MS;
}

test("cooldown allows shame immediately when lastFired is 0 (fresh trip)", () => {
  const now = Date.now();
  // lastFired = 0 means the ref was just reset by stopDrive
  assert.strictEqual(
    cooldownAllows(0, now),
    true,
    "cooldown must not block the first shame when speedingLastFiredRef is 0",
  );
});

test("cooldown blocks shame when lastFired was set less than 60 s ago (trip 1 leaked)", () => {
  const now = Date.now();
  // Simulate trip 1 firing a shame 30 s before trip 2 starts speeding
  const lastFiredMs = now - 30_000;
  assert.strictEqual(
    cooldownAllows(lastFiredMs, now),
    false,
    "cooldown must block shame when only 30 s have elapsed since last fire",
  );
});

test("cooldown allows shame after exactly 60 s have elapsed since last fire", () => {
  const now = Date.now();
  const lastFiredMs = now - COOLDOWN_MS;
  assert.strictEqual(
    cooldownAllows(lastFiredMs, now),
    true,
    "cooldown must allow shame after exactly 60 s",
  );
});

test("cooldown blocks shame after 59 s — one second short", () => {
  const now = Date.now();
  const lastFiredMs = now - (COOLDOWN_MS - 1_000);
  assert.strictEqual(
    cooldownAllows(lastFiredMs, now),
    false,
    "cooldown must still block shame at 59 s elapsed",
  );
});

test("trip 2 can fire shame immediately when stopDrive reset the cooldown", () => {
  // Model the full two-trip sequence:
  //   Trip 1: shame fires, sets lastFired = T1
  //   stopDrive: resets lastFired = 0
  //   Trip 2: driver speeds immediately, check fires at T2 (T2 >> T1 but T2 - 0 >= 60000)
  const t1 = Date.now() - 5_000; // trip 1 shame fired 5 s ago
  let lastFired = t1; // trip 1 left this timestamp

  // stopDrive fires: reset the cooldown
  lastFired = 0;

  // Trip 2 starts and the driver is already speeding — 5-second sustain timer fires
  const t2 = Date.now();
  assert.strictEqual(
    cooldownAllows(lastFired, t2),
    true,
    "after stopDrive reset, trip 2 should be able to shame immediately even if trip 1 fired seconds ago",
  );
});

test("trip 2 shame is blocked if stopDrive forgot to reset the cooldown", () => {
  // Negative model: shows what happens WITHOUT the reset.
  // Trip 1 fires shame 10 s before trip 2 begins speeding — without the reset
  // the cooldown blocks the shame for another 50 s.
  const t1 = Date.now() - 10_000; // trip 1 shame fired 10 s ago
  const lastFired = t1; // stopDrive did NOT reset — bug scenario

  const t2 = Date.now();
  assert.strictEqual(
    cooldownAllows(lastFired, t2),
    false,
    "without the reset, trip 2 shame would be incorrectly suppressed for up to 60 s",
  );
});

// ─── laneIgnoreCountRef reset between trips ───────────────────────────────────
//
// stopDrive sets laneIgnoreCountRef.current = 0 before the next trip begins.
// If that reset is ever dropped, lane-ignore rage points from trip 1 will
// silently pre-charge the counter for trip 2 — the first ignored lane on a
// fresh drive would score +12 pts (3rd-offense tier) instead of +8 pts (1st).
//
// Because laneIgnoreCountRef lives inside the React component, these tests
// use two complementary strategies:
//
//   1. Source-level guard: grep map.tsx to confirm the reset statement exists.
//   2. Pure-logic model: simulate the counter across two trips and confirm
//      that a reset between them zeroes the carry-over so trip 2 scores
//      first-offense points only.

test("map.tsx resets laneIgnoreCountRef to 0 inside stopDrive", () => {
  // The reset must appear as a literal assignment so a refactor that renames
  // the ref or removes the reset is caught at test time.
  assert.ok(
    MAP_SRC.includes("laneIgnoreCountRef.current = 0"),
    "stopDrive in map.tsx must set laneIgnoreCountRef.current = 0 to prevent carry-over between trips",
  );
});

test("laneIgnoreCountRef reset zeroes the counter so trip 2 starts at 0", () => {
  // Simulate trip 1: driver ignores 3 lane warnings.
  let laneIgnoreCount = 0;
  laneIgnoreCount += 1; // ignore #1
  laneIgnoreCount += 1; // ignore #2
  laneIgnoreCount += 1; // ignore #3
  assert.strictEqual(
    laneIgnoreCount,
    3,
    "sanity: counter is 3 at end of trip 1",
  );

  // stopDrive fires — reset mirrors the actual line in map.tsx.
  laneIgnoreCount = 0;

  // Trip 2 begins fresh: first ignored lane should be treated as ignore #1.
  assert.strictEqual(
    laneIgnoreCount,
    0,
    "laneIgnoreCount must be 0 at start of trip 2",
  );
});

test("first lane-ignore on trip 2 scores +8 (first-offense tier), not +12 (third-offense tier)", () => {
  // Model: 3 ignores on trip 1, stopDrive resets, first ignore on trip 2.
  let laneIgnoreCount = 0;

  // Trip 1: accumulate 3 ignores.
  for (let i = 0; i < 3; i++) laneIgnoreCount += 1;

  // stopDrive reset.
  laneIgnoreCount = 0;

  // Trip 2, first lane-ignore event.
  laneIgnoreCount += 1;
  const pts = laneIgnorePoints(laneIgnoreCount);

  assert.strictEqual(
    pts,
    8,
    `after a reset, first ignore on trip 2 must score 8 pts (1st offense), got ${pts}`,
  );
});

test("without a reset, stale carry-over would pre-charge trip 2 at the wrong tier", () => {
  // This documents the bug that would occur if stopDrive skipped the reset.
  // It is NOT a case that should pass in production — it illustrates the failure mode.
  let laneIgnoreCount = 0;

  // Trip 1: 3 ignores accumulated.
  for (let i = 0; i < 3; i++) laneIgnoreCount += 1;

  // ← stopDrive reset intentionally omitted to model the broken path ←

  // Trip 2: first ignore event increments from 3 → 4.
  laneIgnoreCount += 1;
  const brokenPts = laneIgnorePoints(laneIgnoreCount); // would be 12 (3rd-offense tier)

  assert.strictEqual(
    brokenPts,
    12,
    "without a reset, stale counter reaches 4 and incorrectly scores at the max-offense tier",
  );
  // Confirm this is different from the correct first-offense score.
  assert.notStrictEqual(
    brokenPts,
    laneIgnorePoints(1),
    "stale carry-over score must differ from the correct first-offense score of 8",
  );
});

test("laneIgnorePoints scores are distinct across first, second, and third+ offenses", () => {
  // Regression guard: if the scoring table is flattened to a constant, the
  // carry-over tests above become meaningless. Confirm distinct values.
  assert.strictEqual(laneIgnorePoints(1), 8, "first offense must be 8 pts");
  assert.strictEqual(laneIgnorePoints(2), 10, "second offense must be 10 pts");
  assert.strictEqual(laneIgnorePoints(3), 12, "third+ offense must be 12 pts");
  assert.strictEqual(
    laneIgnorePoints(4),
    12,
    "fourth offense must still be 12 pts (capped)",
  );
});

test("reset between two trips: full two-trip simulation", () => {
  // End-to-end model covering both trips to confirm the counter stays independent.
  let laneIgnoreCount = 0;
  const trip1Events: number[] = [];
  const trip2Events: number[] = [];

  // Trip 1: 3 lane-ignore events.
  for (let i = 0; i < 3; i++) {
    laneIgnoreCount += 1;
    trip1Events.push(laneIgnorePoints(laneIgnoreCount));
  }
  assert.deepStrictEqual(
    trip1Events,
    [8, 10, 12],
    "trip 1 must score 8/10/12 for ignores 1/2/3",
  );

  // stopDrive fires.
  laneIgnoreCount = 0;

  // Trip 2: 2 lane-ignore events — must restart from first-offense tier.
  for (let i = 0; i < 2; i++) {
    laneIgnoreCount += 1;
    trip2Events.push(laneIgnorePoints(laneIgnoreCount));
  }
  assert.deepStrictEqual(
    trip2Events,
    [8, 10],
    "trip 2 must restart at 8/10 — not continue from trip 1",
  );
});

// ─── saveTripSummary cleanRun guard (storage round-trip) ─────────────────────
//
// saveTripSummary must strip cleanRun:true when durationSeconds < 60.
// A future caller that builds the TripSummary before the shouldReport gate
// and then calls saveTripSummary unconditionally must not cause a short or
// cancelled trip to earn the Easter-egg badge in the Trip History screen.
//
// Each test uses an in-memory storage stub (via _setStorageForTesting) so
// there is no AsyncStorage dependency and the tests run synchronously-ish
// in Node.

/** Build a minimal in-memory storage stub compatible with StorageLike. */
function makeMemoryStorage(): {
  getItem: (k: string) => Promise<string | null>;
  setItem: (k: string, v: string) => Promise<void>;
} {
  const store: Record<string, string> = {};
  return {
    getItem: async (k) => store[k] ?? null,
    setItem: async (k, v) => {
      store[k] = v;
    },
  };
}

/** Build a TripSummary with sensible defaults that can be overridden. */
function makeSummary(overrides: Partial<TripSummary>): TripSummary {
  return {
    id: "test-" + Math.random().toString(36).slice(2),
    date: new Date().toISOString(),
    destinationName: "Test Destination",
    distanceMeters: 500,
    durationSeconds: 30, // sub-60 by default
    rageScore: 0,
    rageLevel: 1,
    wrongTurns: 0,
    speedingEvents: 0,
    finalVerdict: "Adequate.",
    ...overrides,
  };
}

test("saveTripSummary: cleanRun:true is stripped when durationSeconds < 60", async () => {
  _setStorageForTesting(makeMemoryStorage());
  const trip = makeSummary({ durationSeconds: 30, cleanRun: true });
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  assert.strictEqual(history.length, 1, "trip must be persisted");
  assert.ok(
    !history[0]!.cleanRun,
    `cleanRun must be falsy on a ${trip.durationSeconds}s trip, got ${history[0]!.cleanRun}`,
  );
});

test("saveTripSummary: cleanRun:true is stripped at exactly 59s (one below threshold)", async () => {
  _setStorageForTesting(makeMemoryStorage());
  const trip = makeSummary({ durationSeconds: 59, cleanRun: true });
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  assert.ok(!history[0]!.cleanRun, "cleanRun must be stripped at 59s");
});

test("saveTripSummary: cleanRun:true is stripped at 0s (zero-duration trip)", async () => {
  _setStorageForTesting(makeMemoryStorage());
  const trip = makeSummary({ durationSeconds: 0, cleanRun: true });
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  assert.ok(!history[0]!.cleanRun, "cleanRun must be stripped at 0s");
});

test("saveTripSummary: cleanRun:true is preserved when durationSeconds >= 60", async () => {
  _setStorageForTesting(makeMemoryStorage());
  const trip = makeSummary({ durationSeconds: 60, cleanRun: true, hadBadDay: false });
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  assert.strictEqual(
    history[0]!.cleanRun,
    true,
    "cleanRun must be preserved for a 60s trip",
  );
});

test("saveTripSummary: cleanRun:true is preserved for a long trip", async () => {
  _setStorageForTesting(makeMemoryStorage());
  const trip = makeSummary({ durationSeconds: 600, cleanRun: true, hadBadDay: false });
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  assert.strictEqual(
    history[0]!.cleanRun,
    true,
    "cleanRun must be preserved for a 600s trip",
  );
});

test("saveTripSummary: cleanRun:false stays false regardless of duration", async () => {
  _setStorageForTesting(makeMemoryStorage());
  const trip = makeSummary({ durationSeconds: 600, cleanRun: false });
  await saveTripSummary(trip);
  const history = await loadTripHistory();
  assert.strictEqual(
    history[0]!.cleanRun,
    false,
    "cleanRun:false must not be changed",
  );
});

test("saveTripSummary: no cleanRun field on sub-60s trip — badge cannot appear", async () => {
  // This is the end-to-end regression guard: even if a future caller sets
  // cleanRun:true before checking shouldReport, the badge must never surface
  // in the Trip History screen for a non-trip.  We verify the persisted value
  // is strictly falsy so any badge renderer that checks `if (trip.cleanRun)`
  // will correctly skip it.
  _setStorageForTesting(makeMemoryStorage());
  const trip = makeSummary({
    durationSeconds: 45,
    cleanRun: true,
    rageScore: 0,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  await saveTripSummary(trip);
  const [saved] = await loadTripHistory();
  assert.ok(saved !== undefined, "trip must be persisted");
  // The history screen renders the badge with: trip.cleanRun === true
  // After the guard, this must be false (or undefined), so the badge is hidden.
  assert.ok(
    saved!.cleanRun !== true,
    `cleanRun must not be true for a ${trip.durationSeconds}s trip — badge would incorrectly appear`,
  );
});

// ─── consecutive-arrival debounce guard ──────────────────────────────────────
//
// The GPS arrival check requires ARRIVE_CONSECUTIVE (3) consecutive ticks
// within ARRIVE_METERS before calling stopDrive.  A single brief proximity
// reading (GPS glitch mid-trip) must not fire the Trip Report Card.
//
// These tests mirror the counter logic in the GPS location callback so a
// future change to that logic is caught before it ships.

/** Simulates the arrival counter logic from the GPS location callback.
 *  Returns how many ticks until stopDrive would fire, or null if it never fires
 *  within the supplied tick sequence. */
function simulateArrivalCounter(
  ticks: boolean[], // true = within ARRIVE_METERS, false = outside
  ARRIVE_CONSECUTIVE: number,
): number | null {
  let count = 0;
  for (let i = 0; i < ticks.length; i++) {
    if (ticks[i]) {
      count += 1;
      if (count >= ARRIVE_CONSECUTIVE) return i + 1; // 1-based tick number that fires
    } else {
      count = 0; // reset on any tick outside the zone
    }
  }
  return null; // never fired
}

test("source: ARRIVE_CONSECUTIVE is defined in map.tsx", () => {
  assert.ok(
    ARRIVAL_DEBOUNCE_SRC.includes("export const ARRIVE_CONSECUTIVE = 3"),
    "the production arrival debounce must define ARRIVE_CONSECUTIVE as 3",
  );
});

test("source: GPS arrival check gates on ARRIVE_CONSECUTIVE consecutive ticks", () => {
  // map.tsx must use the production helper, whose implementation increments
  // arriveCountRef and compares against ARRIVE_CONSECUTIVE.
  const hasCounter =
    MAP_SRC.includes("advanceArrivalDebounce") &&
    ARRIVAL_DEBOUNCE_SRC.includes("arriveCountRef.current += 1") &&
    ARRIVAL_DEBOUNCE_SRC.includes("arriveCountRef.current >= ARRIVE_CONSECUTIVE");
  assert.ok(
    hasCounter,
    "map.tsx must use the production arriveCountRef / ARRIVE_CONSECUTIVE debounce",
  );
});

test("source: arriveCountRef resets to 0 in stopDrive", () => {
  // The reset must appear after the reroute/off-route resets so it runs on every trip end.
  assert.ok(
    MAP_SRC.includes("arriveCountRef.current = 0"),
    "stopDrive must reset arriveCountRef.current to 0 so the counter starts clean on the next trip",
  );
});

test("single brief proximity tick: counter reaches 1, stopDrive does not fire", () => {
  // [near, far, far] — glitch on tick 1, then back to normal
  const fireTick = simulateArrivalCounter([true, false, false], 3);
  assert.strictEqual(
    fireTick,
    null,
    "a single glitch tick must not fire stopDrive",
  );
});

test("two consecutive ticks: counter reaches 2, stopDrive does not fire", () => {
  const fireTick = simulateArrivalCounter([true, true, false, false], 3);
  assert.strictEqual(
    fireTick,
    null,
    "two consecutive ticks must not fire stopDrive",
  );
});

test("three consecutive ticks: stopDrive fires on tick 3", () => {
  const fireTick = simulateArrivalCounter([true, true, true], 3);
  assert.strictEqual(
    fireTick,
    3,
    "stopDrive must fire exactly on the 3rd consecutive tick",
  );
});

test("four consecutive ticks: stopDrive fires on tick 3 (not delayed further)", () => {
  const fireTick = simulateArrivalCounter([true, true, true, true], 3);
  assert.strictEqual(
    fireTick,
    3,
    "stopDrive must fire at ARRIVE_CONSECUTIVE, not later",
  );
});

test("glitch then genuine arrival: counter resets after leaving zone", () => {
  // [near, far, near, near, near] — glitch on tick 1, then genuine arrival ticks 3-5
  const fireTick = simulateArrivalCounter([true, false, true, true, true], 3);
  assert.strictEqual(
    fireTick,
    5,
    "counter must reset on the far tick; genuine arrival fires on tick 5",
  );
});

test("two separate glitches separated by a far tick: neither fires", () => {
  // [near, near, far, near, near, far] — two 2-tick glitches, neither reaches 3
  const fireTick = simulateArrivalCounter(
    [true, true, false, true, true, false],
    3,
  );
  assert.strictEqual(
    fireTick,
    null,
    "two separate 2-tick glitches must not fire stopDrive",
  );
});

test("far ticks only: counter stays at 0 forever", () => {
  const fireTick = simulateArrivalCounter(
    [false, false, false, false, false],
    3,
  );
  assert.strictEqual(
    fireTick,
    null,
    "no proximity ticks means stopDrive never fires",
  );
});

test("counter fires exactly at ARRIVE_CONSECUTIVE regardless of preceding far ticks", () => {
  // [far, far, near, near, near] — three clean consecutive ticks at the end
  const fireTick = simulateArrivalCounter([false, false, true, true, true], 3);
  assert.strictEqual(
    fireTick,
    5,
    "three consecutive near ticks fire stopDrive at tick 5",
  );
});

// ─── GPS boundary oscillation at the arrival zone edge (#570) ─────────────────
//
// If GPS bounces alternately just inside / just outside ARRIVE_METERS, the
// counter resets on every outside tick and auto-arrival never fires. This is
// INTENTIONAL, documented behavior, not a bug:
//
//   1. The reset-on-exit is what makes ARRIVE_CONSECUTIVE a real debounce —
//      without it, three scattered proximity glitches over a whole trip
//      (drive-past, parallel street, GPS jump) would end the trip early.
//   2. Real GPS noise at rest is not a coin flip: a parked driver's fixes
//      settle (accuracy improves, speed drops), so three consecutive
//      within-zone ticks arrive within seconds of genuinely stopping.
//   3. The escape hatch is the manual END button: it uses the much wider
//      MANUAL_END_ARRIVE_METERS (150 m) gate with NO consecutive-fix
//      debounce, so a driver stuck "almost there" still gets their Trip
//      Report Card by tapping END (see #1307 tests below).
//
// These tests pin down both halves: oscillation never auto-fires, and the
// moment GPS settles the counter fires promptly.

test("perfect inside/outside oscillation never auto-fires — documented intentional behavior", () => {
  // [near, far, near, far, ...] — worst-case boundary bounce, 20 ticks
  const ticks = Array.from(
    {
      length: 20,
    },

    (_, i) => i % 2 === 0,
  );

  const fireTick = simulateArrivalCounter(ticks, 3);

  assert.strictEqual(
    fireTick,
    null,
    "alternating boundary ticks must never auto-fire; the manual END gate (150 m, no debounce) is the escape hatch",
  );
});

test("oscillation with 2-in-a-row bursts still never auto-fires", () => {
  // [near, near, far, near, near, far, ...] — bursts always broken before 3
  const ticks: boolean[] = [];

  for (let i = 0; i < 8; i++) ticks.push(true, true, false);

  const fireTick = simulateArrivalCounter(ticks, 3);

  assert.strictEqual(
    fireTick,
    null,
    "2-tick bursts broken by exits must never reach the threshold",
  );
});

test("oscillation followed by GPS settling fires on the 3rd settled tick", () => {
  // Bounce for 10 ticks, then the fix settles inside the zone.
  const ticks = [
    ...Array.from(
      {
        length: 10,
      },

      (_, i) => i % 2 === 0,
    ),
    true,
    true,
    true,
  ];

  const fireTick = simulateArrivalCounter(ticks, 3);

  assert.strictEqual(
    fireTick,
    13,
    "once GPS settles, arrival must fire on the 3rd consecutive inside tick — the driver is not stuck forever",
  );
});

test("source: manual END escape hatch exists — MANUAL_END_ARRIVE_METERS is wider than ARRIVE_METERS", () => {
  // The documented recovery path for boundary oscillation is the manual END
  // tap: it must use a wider radius than the auto gate and must not share the
  // consecutive-fix counter. Verify both constants exist and their relation.
  const manualM = MAP_SRC.match(/const\s+MANUAL_END_ARRIVE_METERS\s*=\s*(\d+)/);

  assert.ok(
    manualM,
    "map.tsx must define MANUAL_END_ARRIVE_METERS (manual END escape hatch)",
  );

  assert.ok(
    parseInt(manualM![1], 10) > ARRIVE_METERS,
    `manual END radius (${manualM![1]}m) must be wider than the auto-arrival radius (${ARRIVE_METERS}m) so an oscillating driver can always end with a report`,
  );
});

// ─── manual END near destination → Trip Report Card (#1307) ──────────────────
//
// When the driver taps END while within MANUAL_END_ARRIVE_METERS of the
// destination, the onStop handler passes arrivedAt to stopDrive so the Trip
// Report Card appears.  Far-away ENDs must still behave as cancellations.
//
// Because the distance gate lives in the onStop callback (inside the React
// component), we:
//   1. Source-check that MANUAL_END_ARRIVE_METERS is defined and used correctly.
//   2. Model the pure decision function as a standalone helper and test all
//      the relevant cases against it.

/** Mirrors the onStop distance gate added to map.tsx (#1307).
 *
 *  Given a driver position, a destination, and the radius constant, returns
 *  the arrivedAt string to pass to stopDrive (or undefined for a cancellation).
 *  Coordinate-only destinations use the same nonblank fallback as trip history.
 */
function endArrivalDecision(opts: {
  driverPos: {
    latitude: number;
    longitude: number;
  } | null;

  destPos: {
    lat: number;
    lon: number;
  } | null;

  destName: string;

  manualEndArriveMeters: number;
}): string | undefined {
  const { driverPos, destPos, destName, manualEndArriveMeters } = opts;

  if (!driverPos || !destPos) return undefined;

  // Haversine distance — mirrors the import in map.tsx.
  const R = 6_371_000;

  const dLat = ((destPos.lat - driverPos.latitude) * Math.PI) / 180;

  const dLon = ((destPos.lon - driverPos.longitude) * Math.PI) / 180;

  const la1 = (driverPos.latitude * Math.PI) / 180;

  const la2 = (destPos.lat * Math.PI) / 180;

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;

  const dist = 2 * R * Math.asin(Math.sqrt(h));

  return dist <= manualEndArriveMeters
    ? destName.trim() || 'Unknown destination'
    : undefined;
}

const MANUAL_END_ARRIVE_METERS = 150;
// must stay in sync with map.tsx constant

// ─── source-level guards ──────────────────────────────────────────────────────

test("MANUAL_END_ARRIVE_METERS is defined in map.tsx", () => {
  assert.ok(
    MAP_SRC.includes("MANUAL_END_ARRIVE_METERS"),
    "map.tsx must define MANUAL_END_ARRIVE_METERS for the manual-END arrival gate",
  );
});

test("MANUAL_END_ARRIVE_METERS value in map.tsx is at least 100 m (generous radius)", () => {
  const m = MAP_SRC.match(/MANUAL_END_ARRIVE_METERS\s*=\s*(\d+)/);

  assert.ok(
    m !== null,
    "MANUAL_END_ARRIVE_METERS must be assigned a numeric literal",
  );

  const val = parseInt(m![1], 10);

  assert.ok(
    val >= 100,
    `MANUAL_END_ARRIVE_METERS must be >= 100 m, found ${val}`,
  );
});

test("MANUAL_END_ARRIVE_METERS value in map.tsx is larger than ARRIVE_METERS (40 m)", () => {
  const m = MAP_SRC.match(/MANUAL_END_ARRIVE_METERS\s*=\s*(\d+)/);

  assert.ok(
    m !== null,
    "MANUAL_END_ARRIVE_METERS must be assigned a numeric literal",
  );

  const val = parseInt(m![1], 10);

  assert.ok(
    val > 40,
    `MANUAL_END_ARRIVE_METERS (${val}) must be larger than ARRIVE_METERS (40 m)`,
  );
});

test("onStop handler in map.tsx uses MANUAL_END_ARRIVE_METERS distance gate", () => {
  // The onStop callback must reference MANUAL_END_ARRIVE_METERS so a future
  // edit that strips the gate is caught immediately.
  assert.ok(
    MAP_SRC.includes("MANUAL_END_ARRIVE_METERS"),
    "onStop in map.tsx must reference MANUAL_END_ARRIVE_METERS for the distance check",
  );
});

test("unmount path calls stopDrive without arrivedAt — no report on unmount", () => {
  // stopDriveOnUnmountRef.current() is called with no argument on unmount,
  // which passes arrivedAt=undefined → no trip report is shown.
  // This source-check guards that the unmount call stays argument-free.
  const hasNoArgUnmount = MAP_SRC.includes("stopDriveOnUnmountRef.current()");

  assert.ok(
    hasNoArgUnmount,
    "unmount cleanup must call stopDrive with no argument — never route unmount through the arrivedAt path",
  );
});

// ─── pure gate logic ──────────────────────────────────────────────────────────

// New York City block is ~80 m — well within MANUAL_END_ARRIVE_METERS.
const NYC_DEST = {
  lat: 40.758,
  lon: -73.9855,
  shortName: "Times Square",
};

// One degree of latitude ≈ 111 km → 0.001° ≈ 111 m (just outside 150 m radius).
const FAR_POS = {
  latitude: NYC_DEST.lat + 0.0015,
  longitude: NYC_DEST.lon,
};
// ~167 m away
const NEAR_POS = {
  latitude: NYC_DEST.lat + 0.001,
  longitude: NYC_DEST.lon,
};
// ~111 m away
const CLOSE_POS = {
  latitude: NYC_DEST.lat + 0.0003,
  longitude: NYC_DEST.lon,
};
// ~33 m away (inside even auto-arrive)

test("END near destination (< 150 m): arrivedAt is set, report will show", () => {
  const arrivedAt = endArrivalDecision({
    driverPos: NEAR_POS,
    destPos: NYC_DEST,
    destName: NYC_DEST.shortName,
    manualEndArriveMeters: MANUAL_END_ARRIVE_METERS,
  });

  assert.ok(
    arrivedAt !== undefined && arrivedAt.length > 0,
    `END within ${MANUAL_END_ARRIVE_METERS} m must set arrivedAt so the Trip Report Card appears — got ${arrivedAt}`,
  );

  assert.strictEqual(arrivedAt, NYC_DEST.shortName);
});

test("END very close (< ARRIVE_METERS): arrivedAt is set (inside auto-arrive zone too)", () => {
  const arrivedAt = endArrivalDecision({
    driverPos: CLOSE_POS,
    destPos: NYC_DEST,
    destName: NYC_DEST.shortName,
    manualEndArriveMeters: MANUAL_END_ARRIVE_METERS,
  });

  assert.ok(
    arrivedAt !== undefined,
    "END inside the auto-arrive zone must also set arrivedAt",
  );

  assert.strictEqual(arrivedAt, NYC_DEST.shortName);
});

test("END far from destination (> 150 m): arrivedAt is undefined, no report", () => {
  const arrivedAt = endArrivalDecision({
    driverPos: FAR_POS,
    destPos: NYC_DEST,
    destName: NYC_DEST.shortName,
    manualEndArriveMeters: MANUAL_END_ARRIVE_METERS,
  });

  assert.strictEqual(
    arrivedAt,
    undefined,
    `END ${MANUAL_END_ARRIVE_METERS}+ m away must NOT set arrivedAt — driver cancelled the trip, not arrived`,
  );
});

test("END far: evaluateStopDrive shows no report, shows cancel toast", () => {
  // Full pipeline: far END → arrivedAt=undefined → stopDrive decision.
  const arrivedAt = endArrivalDecision({
    driverPos: FAR_POS,
    destPos: NYC_DEST,
    destName: NYC_DEST.shortName,
    manualEndArriveMeters: MANUAL_END_ARRIVE_METERS,
  });

  const r = evaluateStopDrive({
    arrivedAt,
    destination: {
      shortName: NYC_DEST.shortName,
    },

    elapsed: 300,
    rageScore: 40,
    rageLevel: 2,
    distanceMeters: 5000,
    wrongTurns: 1,
    speedingEvents: 0,
  });

  assert.strictEqual(r.showReport, false, "far END must not show report");

  assert.strictEqual(r.showCancelToast, true, "far END must show cancel toast");

  assert.strictEqual(r.report, null);
});

test("END near: evaluateStopDrive shows report for a 60s+ trip", () => {
  // Full pipeline: near END → arrivedAt set → stopDrive decision.
  const arrivedAt = endArrivalDecision({
    driverPos: NEAR_POS,
    destPos: NYC_DEST,
    destName: NYC_DEST.shortName,
    manualEndArriveMeters: MANUAL_END_ARRIVE_METERS,
  });

  const r = evaluateStopDrive({
    arrivedAt,
    destination: {
      shortName: NYC_DEST.shortName,
    },

    elapsed: 300,
    rageScore: 25,
    rageLevel: 2,
    distanceMeters: 4000,
    wrongTurns: 0,
    speedingEvents: 0,
  });

  assert.strictEqual(
    r.showReport,
    true,
    "near END (60s+) must show Trip Report Card",
  );

  assert.strictEqual(r.showCancelToast, false);

  assert.ok(r.report !== null);

  assert.strictEqual(r.report!.destinationName, NYC_DEST.shortName);
});

test("END near but sub-60s: no report (trip too short)", () => {
  const arrivedAt = endArrivalDecision({
    driverPos: NEAR_POS,
    destPos: NYC_DEST,
    destName: NYC_DEST.shortName,
    manualEndArriveMeters: MANUAL_END_ARRIVE_METERS,
  });

  const r = evaluateStopDrive({
    arrivedAt,
    destination: {
      shortName: NYC_DEST.shortName,
    },

    elapsed: 30, // below 60s gate
    rageScore: 0,
    rageLevel: 1,
    distanceMeters: 200,
    wrongTurns: 0,
    speedingEvents: 0,
  });

  assert.strictEqual(
    r.showReport,
    false,
    "near END with < 60s trip must not show report",
  );
});

test("END with no current position: arrivedAt is undefined (safe fallback)", () => {
  const arrivedAt = endArrivalDecision({
    driverPos: null, // GPS unavailable or not yet received
    destPos: NYC_DEST,
    destName: NYC_DEST.shortName,
    manualEndArriveMeters: MANUAL_END_ARRIVE_METERS,
  });

  assert.strictEqual(
    arrivedAt,
    undefined,
    "missing GPS position must not set arrivedAt — safe fallback is cancellation, not arrival",
  );
});

test("END with no destination: arrivedAt is undefined (safe fallback)", () => {
  const arrivedAt = endArrivalDecision({
    driverPos: NEAR_POS,
    destPos: null, // destination cleared before END pressed
    destName: "",
    manualEndArriveMeters: MANUAL_END_ARRIVE_METERS,
  });

  assert.strictEqual(
    arrivedAt,
    undefined,
    "null destination must not set arrivedAt",
  );
});

test("END with empty shortName: proximity-confirmed arrival uses a report-safe fallback", () => {
  const arrivedAt = endArrivalDecision({
    driverPos: CLOSE_POS,
    destPos: NYC_DEST,
    destName: "",
    manualEndArriveMeters: MANUAL_END_ARRIVE_METERS,
  });
  assert.strictEqual(
    arrivedAt,
    "Unknown destination",
    "a missing label must not turn a proximity-confirmed arrival into a cancellation",
  );
});

test("GPS auto-arrival leaves ARRIVE_METERS/ARRIVE_CONSECUTIVE unchanged", () => {
  // The GPS arrival path must still use ARRIVE_METERS and ARRIVE_CONSECUTIVE —
  // the manual END radius must not replace them.
  assert.ok(
    ARRIVE_METERS === 40,
    "ARRIVE_METERS must remain 40 (GPS auto-arrival)",
  );
  assert.ok(
    ARRIVE_CONSECUTIVE === 3,
    "ARRIVE_CONSECUTIVE must remain 3 (GPS debounce)",
  );
  assert.ok(
    MAP_SRC.includes("advanceArrivalDebounce")
      && MAP_SRC.includes("arriveCountRef"),
    "map.tsx must use arriveCountRef through the production GPS debounce",
  );
});

test("manual END arrival radius is independent of GPS auto-arrive radius", () => {
  const mManual = MAP_SRC.match(/MANUAL_END_ARRIVE_METERS\s*=\s*(\d+)/);
  assert.ok(
    mManual,
    "both MANUAL_END_ARRIVE_METERS and ARRIVE_METERS must be defined",
  );
  const manual = parseInt(mManual![1], 10);
  assert.ok(
    manual > ARRIVE_METERS,
    `MANUAL_END_ARRIVE_METERS (${manual}) must be larger than ARRIVE_METERS (${ARRIVE_METERS}) — manual END is more forgiving`,
  );
});

// ─── rerouteSafetyTimerRef cleared in stopDrive (Task: reroute timer leak) ───
//
// stopDrive must clearTimeout(rerouteSafetyTimerRef.current) — the 60-second
// fallback that force-releases the reroute lock. If it survived a trip end,
// it would fire up to 60 s into the NEXT trip and stomp reroute state
// (rerouteLockRef / rerouteRouteReadyRef / offRouteCountRef) that belongs to
// the new drive.

/** Slice of map.tsx that is the stopDrive callback body: from its declaration
 *  to the stopDriveOnUnmountRef mirror declared after it. */
function stopDriveBlock(): string {
  const start = MAP_SRC.indexOf("const stopDrive = useCallback");
  const end = MAP_SRC.indexOf("stopDriveOnUnmountRef");
  assert.ok(
    start !== -1,
    "map.tsx must declare `const stopDrive = useCallback`",
  );
  assert.ok(
    end > start,
    "stopDriveOnUnmountRef must appear after the stopDrive declaration",
  );
  return MAP_SRC.slice(start, end);
}

test("source: stopDrive clears rerouteSafetyTimerRef with clearTimeout", () => {
  const block = stopDriveBlock();
  assert.ok(
    /clearTimeout\(rerouteSafetyTimerRef\.current\)/.test(block),
    "stopDrive must call clearTimeout(rerouteSafetyTimerRef.current) so the 60 s " +
      "reroute safety net cannot fire into the next trip",
  );
});

test("source: stopDrive also nulls rerouteSafetyTimerRef.current after clearing", () => {
  const block = stopDriveBlock();
  assert.ok(
    /rerouteSafetyTimerRef\.current\s*=\s*null/.test(block),
    "stopDrive must set rerouteSafetyTimerRef.current = null after clearing, " +
      "matching the timer-checklist pattern used for the other trip timers",
  );
});

test("source: rerouteSafetyTimerRef is listed in the stopDrive timer checklist", () => {
  // The checklist comment documents every timer stopDrive must cancel; the
  // reroute safety timer must be on it so future editors keep it in sync.
  const block = stopDriveBlock();
  assert.ok(
    block.includes("rerouteSafetyTimerRef") &&
      block.includes("TRANSIENT-TOAST / DELAYED-QUIP TIMER CHECKLIST"),
    "rerouteSafetyTimerRef must appear in the stopDrive timer checklist block",
  );
});

test("source: stopDrive resets the reroute lock refs alongside the timer clear", () => {
  const block = stopDriveBlock();
  assert.ok(
    /rerouteLockRef\.current\s*=\s*false/.test(block),
    "stopDrive must reset rerouteLockRef.current = false",
  );
  assert.ok(
    /rerouteRouteReadyRef\.current\s*=\s*false/.test(block),
    "stopDrive must reset rerouteRouteReadyRef.current = false",
  );
});

// ─── pure-logic model: two-trip reroute-lock sequence ─────────────────────────
//
// Models the reroute lock + 60 s safety timer as a tiny state machine so we can
// prove: a stale timer from trip 1 cannot corrupt the reroute lock on trip 2
// when stopDrive cancels it — and to document exactly what breaks if it
// doesn't.

interface RerouteState {
  lock: boolean;

  // rerouteLockRef
  routeReady: boolean;

  // rerouteRouteReadyRef
  offRouteCount: number;

  // offRouteCountRef
  timer: {
    fire: () => void;
    cancelled: boolean;
  } | null;
  // rerouteSafetyTimerRef
}

/** Reroute completes: lock held, route ready, safety timer armed (mirrors map.tsx). */
function armSafetyTimer(s: RerouteState): void {
  s.lock = true;

  s.routeReady = true;

  const timer = {
    cancelled: false,
    fire() {
      if (timer.cancelled) return;
      // clearTimeout happened — no-op
      // Body of the 60 s safety net in map.tsx:
      s.lock = false;

      s.routeReady = false;

      s.offRouteCount = 0;

      s.timer = null;
    },
  };

  s.timer = timer;
}

/** stopDrive's reroute-related teardown (mirrors map.tsx). */
function stopDriveTeardown(
  s: RerouteState,
  opts: { clearTimer: boolean },
): void {
  s.lock = false;
  s.routeReady = false;
  s.offRouteCount = 0;
  if (opts.clearTimer && s.timer) {
    s.timer.cancelled = true; // clearTimeout
    s.timer = null;
  }
}

test("two-trip model: cancelled trip-1 timer cannot touch trip-2 reroute state", () => {
  const s: RerouteState = {
    lock: false,
    routeReady: false,
    offRouteCount: 0,
    timer: null,
  };

  // Trip 1: a reroute completes and arms the 60 s safety timer.
  armSafetyTimer(s);
  const trip1Timer = s.timer!;

  // Trip 1 ends — stopDrive clears the timer (correct behavior).
  stopDriveTeardown(s, { clearTimer: true });

  // Trip 2 begins; driver goes off-route and a NEW reroute takes the lock.
  armSafetyTimer(s);
  s.offRouteCount = 2; // trip 2 is mid off-route streak

  // 60 s after trip 1 ended, its stale timer callback fires — must be a no-op.
  trip1Timer.fire();

  assert.strictEqual(
    s.lock,
    true,
    "trip-2 reroute lock must survive the stale trip-1 timer",
  );
  assert.strictEqual(
    s.routeReady,
    true,
    "trip-2 routeReady must survive the stale trip-1 timer",
  );
  assert.strictEqual(
    s.offRouteCount,
    2,
    "trip-2 off-route streak must not be zeroed by the stale timer",
  );
  assert.ok(s.timer !== null, "trip-2 safety timer must still be armed");
});

test("two-trip model (bug scenario): an uncancelled trip-1 timer force-releases the trip-2 lock", () => {
  // Documents the failure mode this task guards against — NOT desired behavior.
  const s: RerouteState = {
    lock: false,
    routeReady: false,
    offRouteCount: 0,
    timer: null,
  };

  armSafetyTimer(s);
  const trip1Timer = s.timer!;

  // Buggy stopDrive: forgets to clear the timer.
  stopDriveTeardown(s, { clearTimer: false });

  // Trip 2 reroute takes the lock.
  armSafetyTimer(s);
  s.offRouteCount = 2;

  // The stale trip-1 timer fires mid trip-2.
  trip1Timer.fire();

  assert.strictEqual(
    s.lock,
    false,
    "bug: stale timer force-releases the trip-2 reroute lock",
  );
  assert.strictEqual(
    s.offRouteCount,
    0,
    "bug: stale timer zeroes the trip-2 off-route streak",
  );
  assert.strictEqual(
    s.timer,
    null,
    "bug: stale timer nulls the ref while trip 2 still needs it",
  );
});

test("two-trip model: legitimate trip-2 timer still fires normally after trip-1 cleanup", () => {
  // The cancel in stopDrive must not break the NEXT trip's own safety net.
  const s: RerouteState = {
    lock: false,
    routeReady: false,
    offRouteCount: 0,
    timer: null,
  };

  armSafetyTimer(s);

  stopDriveTeardown(s, {
    clearTimer: true,
  });
  // trip 1 ends cleanly

  armSafetyTimer(s);

  // trip 2 reroute
  const trip2Timer = s.timer!;

  trip2Timer.fire();

  // its own 60 s net fires legitimately

  assert.strictEqual(
    s.lock,
    false,
    "trip-2 safety net must release the lock when it fires",
  );

  assert.strictEqual(
    s.routeReady,
    false,
    "trip-2 safety net must reset routeReady",
  );

  assert.strictEqual(
    s.timer,
    null,
    "trip-2 safety net must null the timer ref",
  );
});

test("two-trip model: double stopDrive (idempotent teardown) leaves state clean", () => {
  const s: RerouteState = {
    lock: false,
    routeReady: false,
    offRouteCount: 0,
    timer: null,
  };

  armSafetyTimer(s);

  stopDriveTeardown(s, {
    clearTimer: true,
  });

  stopDriveTeardown(s, {
    clearTimer: true,
  });
  // second call — timer already null
  assert.strictEqual(s.lock, false);

  assert.strictEqual(s.timer, null);
});

// ─── driveStartTimeRef reset ordering (Task #567) ────────────────────────────
//
// In stopDrive, elapsed is computed from driveStartTimeRef.current and the ref
// is reset to 0 BEFORE the setRageScore updater runs.  If a refactor moved the
// reset inside the setState updater (after elapsed was computed), a second
// invocation of stopDrive on the same trip would still see a non-zero start
// time, compute a non-zero elapsed, and could generate a duplicate report.

test("driveStartTimeRef.current = 0 appears before the report-building setRageScore( in stopDrive", () => {
  const stopDriveIdx = MAP_SRC.indexOf("const stopDrive = useCallback");

  assert.ok(
    stopDriveIdx !== -1,
    "map.tsx must define stopDrive as a useCallback",
  );

  const body = MAP_SRC.slice(stopDriveIdx);

  const resetIdx = body.indexOf("driveStartTimeRef.current = 0");

  const setScoreIdx = body.indexOf("setRageScore(");

  assert.ok(
    resetIdx !== -1,
    "stopDrive must reset driveStartTimeRef.current = 0",
  );

  assert.ok(setScoreIdx !== -1, "stopDrive must call setRageScore(");

  assert.ok(
    resetIdx < setScoreIdx,
    "driveStartTimeRef.current = 0 must appear BEFORE the first setRageScore( in stopDrive — " +
      "moving the reset inside the setState updater would let a double-stop compute a non-zero elapsed twice",
  );
});

test("elapsed computation reads driveStartTimeRef before the reset (elapsed is non-zero on first stop)", () => {
  const stopDriveIdx = MAP_SRC.indexOf("const stopDrive = useCallback");

  const body = MAP_SRC.slice(stopDriveIdx);

  const elapsedIdx = body.indexOf("const elapsed = driveStartTimeRef.current");

  const resetIdx = body.indexOf("driveStartTimeRef.current = 0");

  assert.ok(
    elapsedIdx !== -1,
    "stopDrive must compute elapsed from driveStartTimeRef.current",
  );

  assert.ok(
    elapsedIdx < resetIdx,
    "elapsed must be computed from driveStartTimeRef BEFORE the ref is reset to 0",
  );
});

/**
 * Pure model of stopDrive's elapsed/reset sequence: read the start ref,
 * compute elapsed, reset the ref — all synchronously, before any setState.
 * Returns elapsed for each call so a double-call can be examined.
 */
function makeStopDriveElapsedModel(startTimeMs: number, nowMs: number) {
  const ref = { current: startTimeMs };
  return function stopDriveOnce(): number {
    const elapsed = ref.current ? Math.round((nowMs - ref.current) / 1000) : 0;
    ref.current = 0; // reset BEFORE any state updaters run
    return elapsed;
  };
}

test("double-call to stopDrive: only the first call produces a non-zero elapsed", () => {
  const start = 1_000_000;
  const now = start + 300_000; // 300s trip
  const stopOnce = makeStopDriveElapsedModel(start, now);
  const first = stopOnce();
  const second = stopOnce();
  assert.strictEqual(
    first,
    300,
    "first stop must compute the real elapsed time",
  );
  assert.strictEqual(
    second,
    0,
    "second stop must compute elapsed 0 — ref was already reset",
  );
});

test("double-call: second stop can never pass the 60s report gate", () => {
  const start = 5_000;
  const now = start + 3_600_000; // hour-long trip
  const stopOnce = makeStopDriveElapsedModel(start, now);
  const first = stopOnce();
  const second = stopOnce();
  assert.ok(first >= 60, "first stop passes the 60s gate");
  const r = evaluateStopDrive({
    arrivedAt: "Home",
    destination: dest,
    elapsed: second,
    rageScore: 40,
    rageLevel: 2,
    distanceMeters: 10000,
    wrongTurns: 0,
    speedingEvents: 0,
  });
  assert.strictEqual(
    r.showReport,
    false,
    "a double-stop must never produce a duplicate report",
  );
});

test("broken ordering (reset deferred into updater) would inflate a double-stop — documents the bug", () => {
  // Model the BROKEN refactor: reset happens later (inside a setState updater),
  // so both invocations read a live start time.
  const start = 1_000_000;
  const now = start + 120_000;
  const ref = { current: start };
  const brokenStop = (): number => {
    const elapsed = ref.current ? Math.round((now - ref.current) / 1000) : 0;
    // reset deferred — simulating it living inside the setState updater which
    // has not flushed between the two synchronous calls
    return elapsed;
  };
  const first = brokenStop();
  const second = brokenStop();
  assert.strictEqual(first, 120);
  assert.strictEqual(
    second,
    120,
    "the broken ordering yields a duplicate non-zero elapsed (this is the bug we guard against)",
  );
});

// ─── unmount path must never show a Trip Report Card (#565) ──────────────────
//
// stopDrive is called two ways: explicitly (arrival or manual END, possibly
// with an arrivedAt argument) and via a cleanup ref on component unmount:
//
//   useEffect(() => () => stopDriveOnUnmountRef.current(), []);
//
// The unmount call MUST pass no arguments — arrivedAt stays undefined, so the
// report gate (`arrivedAt && dest && elapsed >= 60`) can never fire when the
// app unmounts mid-trip. A future refactor that adds an argument to the
// unmount call would silently show a Trip Report Card on unmount.

test("source: stopDriveOnUnmountRef unmount call passes no arguments", () => {
  // Find every invocation of stopDriveOnUnmountRef.current(...) and confirm
  // the argument list is empty (whitespace only).
  const calls = [
    ...MAP_SRC.matchAll(/stopDriveOnUnmountRef\.current\(([^)]*)\)/g),
  ];
  assert.ok(
    calls.length >= 1,
    "map.tsx must invoke stopDriveOnUnmountRef.current() in the unmount cleanup",
  );
  for (const m of calls) {
    assert.strictEqual(
      m[1].trim(),
      "",
      `stopDriveOnUnmountRef.current() must be called with NO arguments — ` +
        `found "stopDriveOnUnmountRef.current(${m[1]})". Passing an arrivedAt here ` +
        `would show a Trip Report Card when the component unmounts mid-trip.`,
    );
  }
});

test("source: the unmount cleanup is the argument-free effect with empty deps", () => {
  // The cleanup must be registered as a mount-only effect so it runs exactly
  // once, at unmount — and the call inside it must be bare.
  assert.ok(
    /useEffect\(\s*\(\)\s*=>\s*\(\)\s*=>\s*stopDriveOnUnmountRef\.current\(\s*\)\s*,\s*\[\s*\]\s*\)/.test(
      MAP_SRC,
    ),
    "map.tsx must register `useEffect(() => () => stopDriveOnUnmountRef.current(), [])` — " +
      "an argument-free unmount cleanup with an empty dependency array",
  );
});

test("unmount call (arrivedAt=undefined) never shows a report regardless of elapsed", () => {
  // Sweep elapsed values well past the 60 s gate — without arrivedAt the
  // report must stay suppressed no matter how long the trip ran.
  const elapsedValues = [0, 1, 59, 60, 61, 300, 3600, 86_400];
  for (const elapsed of elapsedValues) {
    const r = evaluateStopDrive({
      arrivedAt: undefined, // unmount path passes no argument
      destination: dest, // destination is still set mid-trip
      elapsed,
      rageScore: 50,
      rageLevel: 2,
      distanceMeters: 10_000,
      wrongTurns: 1,
      speedingEvents: 1,
    });
    assert.strictEqual(
      r.showReport,
      false,
      `unmount with elapsed=${elapsed}s must NOT show a report — arrivedAt is undefined`,
    );
    assert.strictEqual(
      r.report,
      null,
      `unmount with elapsed=${elapsed}s must produce a null report`,
    );
  }
});

test('unmount mid-trip with everything else "report-worthy" still shows no report', () => {
  // Every other condition satisfied: destination set, long trip, rage
  // accumulated — only arrivedAt is missing, exactly as on unmount.
  const r = evaluateStopDrive({
    arrivedAt: undefined,
    destination: dest,
    elapsed: 1800,
    rageScore: 90,
    rageLevel: 3,
    distanceMeters: 25_000,
    wrongTurns: 3,
    speedingEvents: 4,
  });
  assert.strictEqual(
    r.showReport,
    false,
    "unmount must never show a report, even on a long ragey trip",
  );
  assert.strictEqual(r.report, null);
});
