/**
 * Unit tests for the periodic 429-ratio streak alert in google.ts.
 *
 * The _runStatsWindow() function (also wired to the 5-min setInterval) runs
 * the full window logic:
 *   1. Computes per-endpoint deltas (current counters − last snapshot).
 *   2. Emits a console.warn RATE_LIMIT_SPIKE when an endpoint's 429 ratio
 *      exceeds RATE_LIMIT_WARN_RATIO over at least RATE_LIMIT_MIN_CALLS.
 *   3. Increments _rateLimitStreak on consecutive breaching windows; resets
 *      it (deletes the key) on a clean window.
 *
 * Strategy:
 *   - Call _runStatsWindow() directly — avoids fake-timer issues caused by
 *     the module registering its interval before test setup.
 *   - _resetStatsForTest() between every test so maps never bleed across tests.
 *   - Spy on console.warn to assert RATE_LIMIT_SPIKE presence/absence.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  googleCallStats,
  _rateLimitStreak,
  _lastCompletedWindowDeltas,
  RATE_LIMIT_WARN_RATIO,
  RATE_LIMIT_MIN_CALLS,
  _resetStatsForTest,
  _runStatsWindow,
} from "./google";

const ENDPOINT = "places.googleapis.com/v1/places:searchText";

/** Seed googleCallStats with the given counters for the shared test endpoint. */
function seedStats(calls: number, rateLimited: number, errors = 0) {
  googleCallStats.set(ENDPOINT, { calls, errors, rateLimited });
}

describe("429 streak alert — threshold fires correctly", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    _resetStatsForTest();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    // Silence the routine info log so test output stays clean.
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // ── fires above threshold ───────────────────────────────────────────────────

  it("fires RATE_LIMIT_SPIKE when ratio equals the threshold exactly (25% of 8 calls)", () => {
    // 2/8 = 25% — exactly at the boundary.
    seedStats(8, 2);
    _runStatsWindow();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("RATE_LIMIT_SPIKE"),
    );
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining(`endpoint=${ENDPOINT}`),
    );
  });

  it("fires RATE_LIMIT_SPIKE when ratio is well above the threshold (50% of 10 calls)", () => {
    seedStats(10, 5);
    _runStatsWindow();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("RATE_LIMIT_SPIKE"),
    );
  });

  it("includes window_calls, window_429s, and ratio in the WARN message", () => {
    seedStats(10, 4); // 40%
    _runStatsWindow();
    const msg = warnSpy.mock.calls.find((args: unknown[]) =>
      String(args[0]).includes("RATE_LIMIT_SPIKE"),
    )![0] as string;
    expect(msg).toContain("window_calls=10");
    expect(msg).toContain("window_429s=4");
    expect(msg).toContain("ratio=40%");
  });

  // ── suppressed below threshold ──────────────────────────────────────────────

  it("does NOT fire when calls < RATE_LIMIT_MIN_CALLS (4 calls, high ratio)", () => {
    // 4 calls < MIN_CALLS=5 — guard should suppress even at 50%.
    seedStats(RATE_LIMIT_MIN_CALLS - 1, RATE_LIMIT_MIN_CALLS - 1);
    _runStatsWindow();
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("RATE_LIMIT_SPIKE"),
    );
  });

  it("does NOT fire when calls = 0 (empty window)", () => {
    seedStats(0, 0);
    _runStatsWindow();
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("RATE_LIMIT_SPIKE"),
    );
  });

  it("does NOT fire when ratio is just below the threshold (24% of 25 calls)", () => {
    // 6/25 = 24% — one percentage point under the 25% threshold.
    seedStats(25, 6);
    _runStatsWindow();
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("RATE_LIMIT_SPIKE"),
    );
  });

  it("does NOT fire when exactly RATE_LIMIT_MIN_CALLS calls but ratio < threshold", () => {
    // 5 calls, 1 rate-limited = 20% — below 25%.
    seedStats(RATE_LIMIT_MIN_CALLS, 1);
    _runStatsWindow();
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("RATE_LIMIT_SPIKE"),
    );
  });

  // ── delta math uses snapshot, not cumulative totals ──────────────────────────

  it("uses per-window deltas: a clean second window suppresses the alert even if totals look bad", () => {
    // Window 1: 10 calls, 3 rate-limited (30% — fires).
    seedStats(10, 3);
    _runStatsWindow();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("RATE_LIMIT_SPIKE"));
    warnSpy.mockClear();

    // Window 2: add only 5 clean calls, 0 new 429s → delta ratio = 0%.
    googleCallStats.set(ENDPOINT, { calls: 15, errors: 0, rateLimited: 3 });
    _runStatsWindow();
    expect(warnSpy).not.toHaveBeenCalledWith(
      expect.stringContaining("RATE_LIMIT_SPIKE"),
    );
  });

  it("fires on the second window when only that window exceeds the threshold", () => {
    // Window 1: 10 clean calls.
    seedStats(10, 0);
    _runStatsWindow();
    warnSpy.mockClear();

    // Window 2: 8 more calls, 3 of them 429s (37.5% — breaches).
    googleCallStats.set(ENDPOINT, { calls: 18, errors: 0, rateLimited: 3 });
    _runStatsWindow();
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining("RATE_LIMIT_SPIKE"),
    );
  });
});

describe("429 streak counter — consecutive breach tracking", () => {
  let warnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    _resetStatsForTest();
    warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("streak starts at 1 on the first breaching window", () => {
    seedStats(10, 5);
    _runStatsWindow();
    expect(_rateLimitStreak.get(ENDPOINT)).toBe(1);
    const msg = warnSpy.mock.calls.find((args: unknown[]) =>
      String(args[0]).includes("RATE_LIMIT_SPIKE"),
    )![0] as string;
    expect(msg).toContain("streak_windows=1");
  });

  it("streak increments to 2 on a second consecutive breach", () => {
    // Window 1
    seedStats(10, 5);
    _runStatsWindow();
    expect(_rateLimitStreak.get(ENDPOINT)).toBe(1);

    // Window 2: another 50% ratio window
    googleCallStats.set(ENDPOINT, { calls: 20, errors: 0, rateLimited: 10 });
    _runStatsWindow();
    expect(_rateLimitStreak.get(ENDPOINT)).toBe(2);
    const lastWarnMsg = warnSpy.mock.calls
      .filter((args: unknown[]) => String(args[0]).includes("RATE_LIMIT_SPIKE"))
      .at(-1)![0] as string;
    expect(lastWarnMsg).toContain("streak_windows=2");
  });

  it("streak increments across three consecutive breaching windows", () => {
    seedStats(10, 5);
    _runStatsWindow();

    googleCallStats.set(ENDPOINT, { calls: 20, errors: 0, rateLimited: 10 });
    _runStatsWindow();

    googleCallStats.set(ENDPOINT, { calls: 30, errors: 0, rateLimited: 15 });
    _runStatsWindow();

    expect(_rateLimitStreak.get(ENDPOINT)).toBe(3);
  });

  it("streak resets to 0 (key deleted) after a clean window", () => {
    // Two breaching windows to build a streak of 2.
    seedStats(10, 5);
    _runStatsWindow();
    googleCallStats.set(ENDPOINT, { calls: 20, errors: 0, rateLimited: 10 });
    _runStatsWindow();
    expect(_rateLimitStreak.get(ENDPOINT)).toBe(2);

    // Clean window: 5 new calls, 0 new 429s.
    googleCallStats.set(ENDPOINT, { calls: 25, errors: 0, rateLimited: 10 });
    _runStatsWindow();
    expect(_rateLimitStreak.has(ENDPOINT)).toBe(false);
  });

  it("streak resets and restarts at 1 when a breach follows a clean window", () => {
    // Breach, clean, breach → streak should be 1, not 3.
    seedStats(10, 5);
    _runStatsWindow();
    expect(_rateLimitStreak.get(ENDPOINT)).toBe(1);

    // Clean window.
    googleCallStats.set(ENDPOINT, { calls: 20, errors: 0, rateLimited: 5 });
    _runStatsWindow();
    expect(_rateLimitStreak.has(ENDPOINT)).toBe(false);

    // New breach.
    googleCallStats.set(ENDPOINT, { calls: 30, errors: 0, rateLimited: 10 });
    _runStatsWindow();
    expect(_rateLimitStreak.get(ENDPOINT)).toBe(1);
  });

  it("alert is NOT fired on a clean window — only RATE_LIMIT_SPIKE on breach windows", () => {
    // Window 1: breach.
    seedStats(10, 5);
    _runStatsWindow();
    const warnCountAfterBreach = warnSpy.mock.calls.filter((args: unknown[]) =>
      String(args[0]).includes("RATE_LIMIT_SPIKE"),
    ).length;
    expect(warnCountAfterBreach).toBe(1);

    // Window 2: clean.
    googleCallStats.set(ENDPOINT, { calls: 15, errors: 0, rateLimited: 5 });
    _runStatsWindow();
    const warnCountAfterClean = warnSpy.mock.calls.filter((args: unknown[]) =>
      String(args[0]).includes("RATE_LIMIT_SPIKE"),
    ).length;
    // Count must not have grown — no extra warn on the clean window.
    expect(warnCountAfterClean).toBe(warnCountAfterBreach);
  });
});

describe("429 streak alert — completed window deltas", () => {
  beforeEach(() => {
    _resetStatsForTest();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("_lastCompletedWindowDeltas reflects the delta for the completed window", () => {
    seedStats(12, 4); // delta from empty snapshot = 12 calls, 4 rate-limited
    _runStatsWindow();
    const delta = _lastCompletedWindowDeltas.get(ENDPOINT);
    expect(delta).toBeDefined();
    expect(delta!.calls).toBe(12);
    expect(delta!.rateLimited).toBe(4);
  });

  it("_lastCompletedWindowDeltas reflects only the second-window delta after two windows", () => {
    // Window 1: 10 calls, 3 rl.
    seedStats(10, 3);
    _runStatsWindow();

    // Window 2: add 8 more calls, 2 more rl.
    googleCallStats.set(ENDPOINT, { calls: 18, errors: 0, rateLimited: 5 });
    _runStatsWindow();

    const delta = _lastCompletedWindowDeltas.get(ENDPOINT);
    expect(delta!.calls).toBe(8);
    expect(delta!.rateLimited).toBe(2);
  });

  it("constants match the documented thresholds", () => {
    expect(RATE_LIMIT_WARN_RATIO).toBe(0.25);
    expect(RATE_LIMIT_MIN_CALLS).toBe(5);
  });
});
