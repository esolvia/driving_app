import { describe, it, expect, vi, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  isCensoredOrRefusal,
  getFallbackQuip,
  escalateRage,
  buildGrudgeContext,
  buildArrivalGrudgeSummary,
  resetDriveGrudges,
  resetDriveForStart,
  recordMissedTurn,
  INSULT_LIBRARY,
  getNextIdleDelayMs,
  isSpeechItemExpired,
  getIdleFlavor,
  GRUDGE_FLAVORS,
  IDLE_FLAVORS,
  isFastFoodDestination,
  applyDestinationToGrudges,
  type NavigationEvent,
  type RageLevel,
  type DriveGrudges,
} from "../lib/insults";

describe("isCensoredOrRefusal", () => {
  it("returns true for empty string", () => {
    expect(isCensoredOrRefusal("")).toBe(true);
  });

  it("returns true for whitespace-only string", () => {
    expect(isCensoredOrRefusal("   \t\n")).toBe(true);
  });

  it("returns true for asterisk-censored words (f***)", () => {
    expect(isCensoredOrRefusal("What the f***!")).toBe(true);
  });

  it("returns true for asterisk-censored words (s**t)", () => {
    expect(isCensoredOrRefusal("Oh s**t, you missed it.")).toBe(true);
  });

  it("returns true for a standalone run of 3+ asterisks", () => {
    expect(isCensoredOrRefusal("You ***ing missed it.")).toBe(true);
  });

  it("returns true for 'I'm sorry' refusal", () => {
    expect(isCensoredOrRefusal("I'm sorry, but I can't say that.")).toBe(true);
  });

  it("returns true for 'I apologize' refusal", () => {
    expect(isCensoredOrRefusal("I apologize, that's not something I can do.")).toBe(true);
  });

  it("returns true for 'I apologise' (British spelling)", () => {
    expect(isCensoredOrRefusal("I apologise for any confusion.")).toBe(true);
  });

  it("returns true for 'I cannot' refusal", () => {
    expect(isCensoredOrRefusal("I cannot help with that request.")).toBe(true);
  });

  it("returns true for \"I can't\" refusal", () => {
    expect(isCensoredOrRefusal("I can't assist with this.")).toBe(true);
  });

  it("returns true for \"I won't\" refusal", () => {
    expect(isCensoredOrRefusal("I won't generate that content.")).toBe(true);
  });

  it("returns true for 'As an AI' refusal", () => {
    expect(isCensoredOrRefusal("As an AI, I cannot produce offensive content.")).toBe(true);
  });

  it("returns true for 'language model' refusal", () => {
    expect(isCensoredOrRefusal("As a language model I must decline.")).toBe(true);
  });

  it("returns true for 'against our guidelines' refusal", () => {
    expect(isCensoredOrRefusal("This is against our guidelines.")).toBe(true);
  });

  it("returns true for 'content policy' refusal", () => {
    expect(isCensoredOrRefusal("That violates our content policy.")).toBe(true);
  });

  it("returns true for 'let's keep it civil' refusal", () => {
    expect(isCensoredOrRefusal("Let's keep it civil, shall we?")).toBe(true);
  });

  it("returns true for 'let's keep things respectful' refusal", () => {
    expect(isCensoredOrRefusal("Let's keep things respectful.")).toBe(true);
  });

  // Valid rage lines — must NOT be flagged
  it("returns false for a valid level-1 quip", () => {
    expect(isCensoredOrRefusal("That was not the turn.")).toBe(false);
  });

  it("returns false for a valid level-2 quip", () => {
    expect(isCensoredOrRefusal("Are you blind? You missed the turn.")).toBe(false);
  });

  it("returns false for a valid level-3 quip with profanity", () => {
    expect(isCensoredOrRefusal("Jesus fucking Christ, turn around!")).toBe(false);
  });

  it("returns false for an arrival quip", () => {
    expect(isCensoredOrRefusal("We're here. Now get the fuck out.")).toBe(false);
  });

  it("returns false for a quip that mentions 'sorry' inside another word", () => {
    // 'unsurprisingly' does not contain 'I'm sorry'
    expect(isCensoredOrRefusal("Unsurprisingly, you screwed up again.")).toBe(false);
  });
});

describe("getFallbackQuip", () => {
  const events: NavigationEvent[] = [
    "route_found",
    "wrong_turn",
    "reroute",
    "destination_fastfood",
    "destination_generic",
    "arrival",
    "geolocation_denied",
    "no_route_found",
    "idle",
    "greeting",
  ];
  const levels: RageLevel[] = [1, 2, 3];

  for (const event of events) {
    for (const level of levels) {
      it(`returns a non-empty string for event=${event} level=${level}`, () => {
        const quip = getFallbackQuip(event, level);
        expect(typeof quip).toBe("string");
        expect(quip.trim().length).toBeGreaterThan(0);
      });
    }
  }

  it("every pool entry is a non-empty string", () => {
    for (const event of events) {
      for (const level of levels) {
        const pool = INSULT_LIBRARY[event][level];
        expect(pool.length).toBeGreaterThan(0);
        for (const line of pool) {
          expect(typeof line).toBe("string");
          expect(line.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });
});

describe("escalateRage", () => {
  it("returns the base level when elapsed < 4 minutes", () => {
    expect(escalateRage(1, 3 * 60_000)).toBe(1);
    expect(escalateRage(2, 0)).toBe(2);
  });

  it("boosts by +1 after 4 minutes", () => {
    expect(escalateRage(1, 4 * 60_000)).toBe(2);
    expect(escalateRage(2, 5 * 60_000)).toBe(3);
  });

  it("boosts by +2 after 10 minutes", () => {
    expect(escalateRage(1, 10 * 60_000)).toBe(3);
  });

  it("never exceeds level 3", () => {
    expect(escalateRage(3, 20 * 60_000)).toBe(3);
    expect(escalateRage(2, 10 * 60_000)).toBe(3);
  });
});

describe("getNextIdleDelayMs", () => {
  it("returns a value in the 25-45 second range early in the drive", () => {
    const delay = getNextIdleDelayMs(0);
    expect(delay).toBeGreaterThanOrEqual(25_000);
    expect(delay).toBeLessThanOrEqual(45_000);
  });

  it("returns a value in the 18-32 second range after 4 minutes", () => {
    const delay = getNextIdleDelayMs(4 * 60_000);
    expect(delay).toBeGreaterThanOrEqual(18_000);
    expect(delay).toBeLessThanOrEqual(32_000);
  });

  it("returns a value in the 12-22 second range after 10 minutes", () => {
    const delay = getNextIdleDelayMs(10 * 60_000);
    expect(delay).toBeGreaterThanOrEqual(12_000);
    expect(delay).toBeLessThanOrEqual(22_000);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// DriveGrudges — reset on new drive
// ─────────────────────────────────────────────────────────────────────────────

describe("resetDriveGrudges — production reset used by MapPage.startSimulation", () => {
  it("zeroes wrongTurns carried over from a previous drive", () => {
    const stale: DriveGrudges = { wrongTurns: 3, reroutes: 2, fastFood: false };
    expect(resetDriveGrudges(stale).wrongTurns).toBe(0);
  });

  it("zeroes reroutes carried over from a previous drive", () => {
    const stale: DriveGrudges = { wrongTurns: 1, reroutes: 4, fastFood: false };
    expect(resetDriveGrudges(stale).reroutes).toBe(0);
  });

  it("preserves the fastFood flag (destination-derived, not a driving mistake)", () => {
    const stale: DriveGrudges = { wrongTurns: 2, reroutes: 1, fastFood: true };
    expect(resetDriveGrudges(stale).fastFood).toBe(true);
  });

  it("preserves fastFood=false when destination is not fast food", () => {
    const stale: DriveGrudges = { wrongTurns: 5, reroutes: 3, fastFood: false };
    expect(resetDriveGrudges(stale).fastFood).toBe(false);
  });

  it("returns a clean slate when called on already-zeroed grudges", () => {
    const clean: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    expect(resetDriveGrudges(clean)).toEqual({ wrongTurns: 0, reroutes: 0, fastFood: false });
  });

  it("second drive after a grudge-heavy first trip starts with zero counts", () => {
    const afterDrive1: DriveGrudges = { wrongTurns: 4, reroutes: 4, fastFood: true };
    const drive2 = resetDriveGrudges(afterDrive1);
    expect(drive2.wrongTurns).toBe(0);
    expect(drive2.reroutes).toBe(0);
    // fastFood carries over because it reflects the destination, not the trip
    expect(drive2.fastFood).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// recordMissedTurn — production helper used by MapPage's step-interval callback
// ─────────────────────────────────────────────────────────────────────────────

describe("recordMissedTurn — production helper used by MapPage step interval", () => {
  it("increments wrongTurns by 1 on the first missed turn", () => {
    const before: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    expect(recordMissedTurn(before).wrongTurns).toBe(1);
  });

  it("increments reroutes by 1 alongside the wrong turn", () => {
    const before: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    expect(recordMissedTurn(before).reroutes).toBe(1);
  });

  it("accumulates correctly across multiple missed turns", () => {
    let grudges: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    grudges = recordMissedTurn(grudges);
    grudges = recordMissedTurn(grudges);
    grudges = recordMissedTurn(grudges);
    expect(grudges.wrongTurns).toBe(3);
    expect(grudges.reroutes).toBe(3);
  });

  it("does not touch the fastFood flag when a turn is missed", () => {
    const before: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: true };
    expect(recordMissedTurn(before).fastFood).toBe(true);
  });

  it("reset then increment: counts from a fresh drive stay isolated from the previous trip", () => {
    let drive1: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    drive1 = recordMissedTurn(drive1);
    drive1 = recordMissedTurn(drive1);
    expect(drive1.wrongTurns).toBe(2);

    // New drive via the production reset helper
    let drive2 = resetDriveGrudges(drive1);
    expect(drive2.wrongTurns).toBe(0);
    expect(drive2.reroutes).toBe(0);

    // Accumulating on drive 2 doesn't re-add drive 1's mistakes
    drive2 = recordMissedTurn(drive2);
    expect(drive2.wrongTurns).toBe(1);
    expect(drive2.reroutes).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// buildGrudgeContext
// ─────────────────────────────────────────────────────────────────────────────

describe("buildGrudgeContext", () => {
  it("returns an empty string on a clean slate (no mistakes, no fast food)", () => {
    const clean: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    expect(buildGrudgeContext(clean)).toBe("");
  });

  it("mentions 1 missed turn when wrongTurns === 1", () => {
    const grudges: DriveGrudges = { wrongTurns: 1, reroutes: 0, fastFood: false };
    const ctx = buildGrudgeContext(grudges);
    expect(ctx).toContain("missed 1 turn");
  });

  it("mentions 2 missed turns when wrongTurns === 2", () => {
    const grudges: DriveGrudges = { wrongTurns: 2, reroutes: 0, fastFood: false };
    const ctx = buildGrudgeContext(grudges);
    expect(ctx).toContain("2 turns");
  });

  it("uses the plural streak phrase when wrongTurns >= 3", () => {
    const grudges: DriveGrudges = { wrongTurns: 4, reroutes: 0, fastFood: false };
    const ctx = buildGrudgeContext(grudges);
    expect(ctx).toContain("4 turns");
    expect(ctx).toContain("embarrassing streak");
  });

  it("mentions 1 reroute when reroutes === 1", () => {
    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 1, fastFood: false };
    const ctx = buildGrudgeContext(grudges);
    expect(ctx).toContain("reroute");
  });

  it("mentions the reroute count when reroutes >= 2", () => {
    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 3, fastFood: false };
    const ctx = buildGrudgeContext(grudges);
    expect(ctx).toContain("3 times");
  });

  it("mocks the fast-food destination when fastFood is true", () => {
    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: true };
    const ctx = buildGrudgeContext(grudges);
    expect(ctx).toContain("fast food");
  });

  it("returns empty string when fastFood is false and no other grudges", () => {
    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    expect(buildGrudgeContext(grudges)).toBe("");
  });

  it("drops the fast-food grudge immediately after a mid-drive reroute changes the live ref", () => {
    // MapPage's idle timer reads driveGrudgesRef.current rather than a snapshot
    // captured when the drive began.
    const driveGrudgesRef = {
      current: { wrongTurns: 1, reroutes: 1, fastFood: true } satisfies DriveGrudges,
    };
    expect(buildGrudgeContext(driveGrudgesRef.current)).toContain("fast food");

    // calculateRoute updates this ref synchronously while the drive is active.
    driveGrudgesRef.current = applyDestinationToGrudges(
      driveGrudgesRef.current,
      "Central Library",
    );

    const idleGrudgeContext = buildGrudgeContext(driveGrudgesRef.current);
    expect(idleGrudgeContext).not.toContain("fast food");
    expect(idleGrudgeContext).toContain("missed 1 turn");
    expect(idleGrudgeContext).toContain("reroute");
  });

  it("makes the active idle timer read the ref updated by a mid-drive reroute", () => {
    const mapPageSource = readFileSync(
      new URL("../pages/MapPage.tsx", import.meta.url),
      "utf8",
    );
    const calculateRouteStart = mapPageSource.indexOf("const calculateRoute");
    const calculateRouteEnd = mapPageSource.indexOf("const startSimulation", calculateRouteStart);
    const calculateRoute = mapPageSource.slice(calculateRouteStart, calculateRouteEnd);
    const idleTimerStart = mapPageSource.indexOf(
      "// Spontaneous mid-drive jabs",
    );
    const idleTimerEnd = mapPageSource.indexOf(
      "// Simulating drive step by step",
      idleTimerStart,
    );
    const idleTimer = mapPageSource.slice(idleTimerStart, idleTimerEnd);

    // A reroute writes the new destination flag into the live ref before its
    // async route request, so a pending idle timer cannot see a stale value.
    expect(calculateRoute).toMatch(
      /const nextGrudges = applyDestinationToGrudges\(driveGrudgesRef\.current, e\.name\);[\s\S]*driveGrudgesRef\.current = nextGrudges;[\s\S]*const r = await getRoute/,
    );

    // The active timer must build its jab from that live ref, not React state
    // captured when the simulation effect was created.
    expect(idleTimer).toMatch(
      /const grudges = driveGrudgesRef\.current;[\s\S]*const grudgeCtx = buildGrudgeContext\(grudges\);/,
    );
  });

  it("combines multiple grudges into a single context string", () => {
    const grudges: DriveGrudges = { wrongTurns: 2, reroutes: 2, fastFood: true };
    const ctx = buildGrudgeContext(grudges);
    // All three clauses should appear
    expect(ctx).toContain("2 turns");
    expect(ctx).toContain("reroute");
    expect(ctx).toContain("fast food");
  });

  it("returns a non-empty string after exactly 1 wrong turn (not just on 2+)", () => {
    const grudges: DriveGrudges = { wrongTurns: 1, reroutes: 1, fastFood: false };
    expect(buildGrudgeContext(grudges).length).toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// isSpeechItemExpired — speech-queue TTL helper
// ─────────────────────────────────────────────────────────────────────────────

describe("isSpeechItemExpired (speech-queue TTL)", () => {
  // Use a fixed reference time so tests are deterministic.
  const NOW = 1_000_000;
  const TTL = 15_000;

  it("returns false for a brand-new item (age = 0)", () => {
    expect(isSpeechItemExpired(NOW, TTL, NOW)).toBe(false);
  });

  it("returns false when the item is younger than the TTL", () => {
    expect(isSpeechItemExpired(NOW - 10_000, TTL, NOW)).toBe(false);
  });

  it("returns false when the item age equals the TTL exactly (boundary)", () => {
    // age === TTL is NOT expired — only strictly greater triggers a drop.
    expect(isSpeechItemExpired(NOW - TTL, TTL, NOW)).toBe(false);
  });

  it("returns true when the item is one millisecond over the TTL", () => {
    expect(isSpeechItemExpired(NOW - TTL - 1, TTL, NOW)).toBe(true);
  });

  it("returns true for an item enqueued 3 minutes ago (long TTS lag)", () => {
    expect(isSpeechItemExpired(NOW - 3 * 60_000, TTL, NOW)).toBe(true);
  });

  it("returns true for an item enqueued 20 seconds ago with default 15s TTL", () => {
    expect(isSpeechItemExpired(NOW - 20_000, TTL, NOW)).toBe(true);
  });

  it("respects a custom shorter TTL (5 s)", () => {
    // 6 s old with 5 s TTL → expired
    expect(isSpeechItemExpired(NOW - 6_000, 5_000, NOW)).toBe(true);
    // 4 s old with 5 s TTL → still fresh
    expect(isSpeechItemExpired(NOW - 4_000, 5_000, NOW)).toBe(false);
  });

  it("uses Date.now() when 'now' is omitted (smoke test)", () => {
    // Item enqueued far in the past must be expired regardless of wall clock.
    const ancient = Date.now() - 60_000;
    expect(isSpeechItemExpired(ancient, TTL)).toBe(true);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// getIdleFlavor — grudge-aware idle prompt picker
// ─────────────────────────────────────────────────────────────────────────────

describe("getIdleFlavor", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("never returns a GRUDGE_FLAVOR string when all grudge counts are zero and fastFood is false", () => {
    // Force Math.random to 0.0 so the 60% grudge branch would fire if the
    // guard condition were ever entered.
    vi.spyOn(Math, "random").mockReturnValue(0.0);

    const clean: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    // Run many times to rule out any non-determinism.
    for (let i = 0; i < 20; i++) {
      const flavor = getIdleFlavor(clean);
      expect(GRUDGE_FLAVORS).not.toContain(flavor);
      expect(IDLE_FLAVORS).toContain(flavor);
    }
  });

  it("never returns a GRUDGE_FLAVOR string when called with no argument", () => {
    vi.spyOn(Math, "random").mockReturnValue(0.0);

    for (let i = 0; i < 20; i++) {
      const flavor = getIdleFlavor();
      expect(GRUDGE_FLAVORS).not.toContain(flavor);
      expect(IDLE_FLAVORS).toContain(flavor);
    }
  });

  it("returns a GRUDGE_FLAVOR string (60% branch) when wrongTurns > 0 and random < 0.6", () => {
    // First call selects the grudge flavor index (0 → first entry),
    // second call is the 60% gate check (0 < 0.6 → use grudge flavor).
    vi.spyOn(Math, "random")
      .mockReturnValueOnce(0.0)  // pick GRUDGE_FLAVORS[0]
      .mockReturnValueOnce(0.0); // 0.0 < 0.6 → use grudge flavor

    const grudges: DriveGrudges = { wrongTurns: 2, reroutes: 1, fastFood: false };
    const flavor = getIdleFlavor(grudges);
    expect(GRUDGE_FLAVORS).toContain(flavor);
  });

  it("returns a GRUDGE_FLAVOR string (60% branch) when reroutes > 0 and random < 0.6", () => {
    vi.spyOn(Math, "random")
      .mockReturnValueOnce(0.0)  // pick GRUDGE_FLAVORS[0]
      .mockReturnValueOnce(0.5); // 0.5 < 0.6 → use grudge flavor

    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 3, fastFood: false };
    const flavor = getIdleFlavor(grudges);
    expect(GRUDGE_FLAVORS).toContain(flavor);
  });

  it("returns a GRUDGE_FLAVOR without a missed-turn prompt for a clean fast-food trip (60% branch)", () => {
    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: true };

    for (let index = 0; index < GRUDGE_FLAVORS.length; index++) {
      vi.spyOn(Math, "random")
        .mockReturnValueOnce((index + 0.5) / GRUDGE_FLAVORS.length)
        .mockReturnValueOnce(0.1); // 0.1 < 0.6 → use grudge flavor

      const flavor = getIdleFlavor(grudges);
      expect(GRUDGE_FLAVORS).toContain(flavor);
      expect(flavor).not.toMatch(/\b(?:missed|wrong)\s+turns?\b/i);
      vi.restoreAllMocks();
    }
  });

  it("falls back to IDLE_FLAVORS (40% branch) when grudges exist but random >= 0.6", () => {
    // First call: picks the grudge flavor index (irrelevant since branch not taken).
    // Second call: the 60% gate — 0.7 >= 0.6 → fall through to IDLE_FLAVORS.
    // Third call: picks the IDLE_FLAVORS index (0 → first entry).
    vi.spyOn(Math, "random")
      .mockReturnValueOnce(0.0)  // GRUDGE_FLAVORS index
      .mockReturnValueOnce(0.7)  // 0.7 >= 0.6 → skip grudge branch
      .mockReturnValueOnce(0.0); // IDLE_FLAVORS[0]

    const grudges: DriveGrudges = { wrongTurns: 1, reroutes: 0, fastFood: false };
    const flavor = getIdleFlavor(grudges);
    expect(IDLE_FLAVORS).toContain(flavor);
    expect(GRUDGE_FLAVORS).not.toContain(flavor);
  });

  it("falls back to a non-empty idle flavor when the grudge pool is empty", () => {
    const savedFlavors = [...GRUDGE_FLAVORS];
    GRUDGE_FLAVORS.splice(0, GRUDGE_FLAVORS.length);
    vi.spyOn(Math, "random").mockReturnValue(0.0);

    try {
      const flavor = getIdleFlavor({ wrongTurns: 1, reroutes: 0, fastFood: false });
      expect(typeof flavor).toBe("string");
      expect(flavor.trim()).not.toBe("");
      expect(IDLE_FLAVORS).toContain(flavor);
    } finally {
      GRUDGE_FLAVORS.push(...savedFlavors);
    }
  });

  it("falls back to IDLE_FLAVORS for a clean fast-food trip when random >= 0.6", () => {
    // Fast food is the only grudge. The 40% fallback must still be generic.
    vi.spyOn(Math, "random")
      .mockReturnValueOnce(0.0)  // GRUDGE_FLAVORS index
      .mockReturnValueOnce(0.6)  // 0.6 is not < 0.6 → skip grudge branch
      .mockReturnValueOnce(0.0); // IDLE_FLAVORS[0]

    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: true };
    const flavor = getIdleFlavor(grudges);
    expect(IDLE_FLAVORS).toContain(flavor);
    expect(GRUDGE_FLAVORS).not.toContain(flavor);
  });

  it("selects the correct GRUDGE_FLAVOR entry based on the random index", () => {
    // Pick the last GRUDGE_FLAVOR entry by returning a value just below 1.0
    // for the index selection, then 0.0 for the 60% gate.
    const lastIndex = GRUDGE_FLAVORS.length - 1;
    const indexFraction = (lastIndex + 0.5) / GRUDGE_FLAVORS.length;

    vi.spyOn(Math, "random")
      .mockReturnValueOnce(indexFraction) // floor → lastIndex
      .mockReturnValueOnce(0.0);          // 0.0 < 0.6 → use grudge flavor

    const grudges: DriveGrudges = { wrongTurns: 1, reroutes: 0, fastFood: false };
    const flavor = getIdleFlavor(grudges);
    expect(flavor).toBe(GRUDGE_FLAVORS[lastIndex]);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// buildArrivalGrudgeSummary — Damage Report panel gate
//
// The ChatPanel only renders the Damage Report block when
// `damageReport && currentEvent === 'arrival'`. MapPage sets damageReport to
// the return value of buildArrivalGrudgeSummary (or null when it returns "").
// These tests confirm the two critical invariants:
//   1. A clean trip produces an empty string → MapPage sets damageReport=null
//      → the Damage Report panel is hidden.
//   2. A trip with mistakes produces the correct human-readable string → the
//      panel is shown with accurate numbers.
// They also confirm that resetDriveGrudges (called by startSimulation) zeros
// the counters so a stale report from a previous trip cannot bleed through.
// ─────────────────────────────────────────────────────────────────────────────

describe("buildArrivalGrudgeSummary — Damage Report gate", () => {
  // ── Clean-trip guard ──────────────────────────────────────────────────────

  it("returns an empty string for a perfectly clean trip (0 wrong turns, 0 reroutes)", () => {
    const clean: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    expect(buildArrivalGrudgeSummary(clean)).toBe("");
  });

  it("reports a shameful fast-food stop when it is the only grudge", () => {
    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: true };
    expect(buildArrivalGrudgeSummary(grudges)).toBe("a shameful fast-food stop");
  });

  it("empty string is falsy — confirms MapPage correctly gates damageReport to null", () => {
    // MapPage does: setDamageReport(grudgeSummary || null)
    // If buildArrivalGrudgeSummary returns "" the coercion must yield null (falsy).
    const clean: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    const summary = buildArrivalGrudgeSummary(clean);
    expect(summary || null).toBeNull();
  });

  it("clears the prior trip's Damage Report immediately when a new drive starts after arrival", () => {
    // Simulate the final wrong turn of drive one. A missed turn also records
    // its reroute, so arrival must create a non-null Damage Report.
    const finalStepMistake = recordMissedTurn({
      wrongTurns: 0,
      reroutes: 0,
      fastFood: false,
    });
    let damageReport: string | null = buildArrivalGrudgeSummary(finalStepMistake) || null;
    expect(damageReport).toBe("1 missed turn and 1 reroute");

    // Exercise the same coupled production transition used by
    // MapPage.startSimulation, including its explicit null state update.
    const setDamageReport = vi.fn((report: null) => {
      damageReport = report;
    });
    const freshGrudges = resetDriveForStart(finalStepMistake, setDamageReport);

    expect(setDamageReport).toHaveBeenCalledOnce();
    expect(setDamageReport).toHaveBeenCalledWith(null);
    expect(damageReport).toBeNull();

    // Fresh counters cannot produce another arrival report.
    expect(buildArrivalGrudgeSummary(freshGrudges)).toBe("");
  });

  // ── Singular forms ────────────────────────────────────────────────────────

  it("uses singular 'missed turn' for exactly 1 wrong turn", () => {
    const grudges: DriveGrudges = { wrongTurns: 1, reroutes: 0, fastFood: false };
    const summary = buildArrivalGrudgeSummary(grudges);
    expect(summary).toBe("1 missed turn");
  });

  it("uses singular 'reroute' for exactly 1 reroute", () => {
    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 1, fastFood: false };
    const summary = buildArrivalGrudgeSummary(grudges);
    expect(summary).toBe("1 reroute");
  });

  // ── Plural forms ──────────────────────────────────────────────────────────

  it("uses plural 'missed turns' for 2+ wrong turns", () => {
    const grudges: DriveGrudges = { wrongTurns: 2, reroutes: 0, fastFood: false };
    const summary = buildArrivalGrudgeSummary(grudges);
    expect(summary).toBe("2 missed turns");
  });

  it("uses plural 'reroutes' for 2+ reroutes", () => {
    const grudges: DriveGrudges = { wrongTurns: 0, reroutes: 3, fastFood: false };
    const summary = buildArrivalGrudgeSummary(grudges);
    expect(summary).toBe("3 reroutes");
  });

  // ── Combined — the canonical "task done looks like" case ──────────────────

  it("combines 2 missed turns and 1 reroute with 'and'", () => {
    const grudges: DriveGrudges = { wrongTurns: 2, reroutes: 1, fastFood: false };
    const summary = buildArrivalGrudgeSummary(grudges);
    expect(summary).toBe("2 missed turns and 1 reroute");
  });

  it("combines 1 missed turn and 2 reroutes correctly", () => {
    const grudges: DriveGrudges = { wrongTurns: 1, reroutes: 2, fastFood: false };
    const summary = buildArrivalGrudgeSummary(grudges);
    expect(summary).toBe("1 missed turn and 2 reroutes");
  });

  it("includes all grudges even for high counts", () => {
    const grudges: DriveGrudges = { wrongTurns: 5, reroutes: 4, fastFood: true };
    const summary = buildArrivalGrudgeSummary(grudges);
    expect(summary).toBe("5 missed turns, 4 reroutes and a shameful fast-food stop");
  });

  // ── Stale-grudge guard: reset prevents bleed-through ─────────────────────

  it("produces an empty string after resetDriveGrudges — confirms startSimulation clears the report", () => {
    // Simulate end of a messy first trip.
    let grudges: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    grudges = recordMissedTurn(grudges); // wrongTurns=1, reroutes=1
    grudges = recordMissedTurn(grudges); // wrongTurns=2, reroutes=2

    // First trip had a damage report.
    expect(buildArrivalGrudgeSummary(grudges)).not.toBe("");

    // startSimulation calls resetDriveGrudges at the top of the new drive.
    const freshGrudges = resetDriveGrudges(grudges);

    // The new trip is clean — no Damage Report should appear.
    expect(buildArrivalGrudgeSummary(freshGrudges)).toBe("");
    expect(buildArrivalGrudgeSummary(freshGrudges) || null).toBeNull();
  });

  it("stale grudges from trip 1 do not appear in trip 2's damage report after reset", () => {
    // Trip 1: driver missed 3 turns.
    let trip1: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    trip1 = recordMissedTurn(recordMissedTurn(recordMissedTurn(trip1)));
    expect(trip1.wrongTurns).toBe(3);

    // Trip 2: clean drive (reset, then no mistakes).
    const trip2 = resetDriveGrudges(trip1);
    const report = buildArrivalGrudgeSummary(trip2);

    // Must not mention any of trip 1's wrong turns.
    expect(report).toBe("");
    expect(report).not.toContain("3");
    expect(report).not.toContain("missed");
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// isFastFoodDestination — production helper extracted from MapPage.calculateRoute
// ─────────────────────────────────────────────────────────────────────────────

describe("isFastFoodDestination — production fast-food detection", () => {
  it("returns true for real-world apostrophe spellings and plain chain names", () => {
    for (const destination of ["McDonalds", "McDonald's", "Wendys", "Wendy's"]) {
      expect(isFastFoodDestination(destination)).toBe(true);
    }
  });

  it("returns true for Burger King", () => {
    expect(isFastFoodDestination("Burger King")).toBe(true);
  });

  it("returns true for Taco Bell", () => {
    expect(isFastFoodDestination("Taco Bell")).toBe(true);
  });

  it("returns true for KFC", () => {
    expect(isFastFoodDestination("KFC")).toBe(true);
  });

  it("returns true for Pizza Hut", () => {
    expect(isFastFoodDestination("Pizza Hut")).toBe(true);
  });

  it("returns true for Subway", () => {
    expect(isFastFoodDestination("Subway")).toBe(true);
  });

  it("is case-insensitive", () => {
    expect(isFastFoodDestination("BURGER KING")).toBe(true);
    expect(isFastFoodDestination("taco bell")).toBe(true);
  });

  it("returns false for non-fast-food destinations", () => {
    const nonFastFood = ["Planet Fitness", "CVS Pharmacy", "Home Depot", "Starbucks", "Chipotle", "Public Library"];
    for (const place of nonFastFood) {
      expect(isFastFoodDestination(place)).toBe(false);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// applyDestinationToGrudges — mirrors MapPage.calculateRoute's state update
// ─────────────────────────────────────────────────────────────────────────────

describe("applyDestinationToGrudges — fastFood flag clears when driver reroutes", () => {
  it("sets fastFood to false when the new destination is not fast food, even when the previous route had fastFood true", () => {
    // First route → Taco Bell sets the flag
    const initial: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    const withFastFood = applyDestinationToGrudges(initial, "Taco Bell");
    expect(withFastFood.fastFood).toBe(true);

    // Driver reroutes to a gym — flag must clear
    const afterGym = applyDestinationToGrudges(withFastFood, "Planet Fitness");
    expect(afterGym.fastFood).toBe(false);
  });

  it("preserves other grudge counts across the destination change", () => {
    const withMistakes: DriveGrudges = { wrongTurns: 2, reroutes: 2, fastFood: true };
    const afterGym = applyDestinationToGrudges(withMistakes, "LA Fitness");
    expect(afterGym.fastFood).toBe(false);
    expect(afterGym.wrongTurns).toBe(2);
    expect(afterGym.reroutes).toBe(2);
  });

  it("does not include fast-food mockery in buildGrudgeContext after rerouting to a non-fast-food stop", () => {
    const initial: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    const afterFastFood = applyDestinationToGrudges(initial, "Burger King");
    const afterGym = applyDestinationToGrudges(afterFastFood, "Planet Fitness");
    expect(buildGrudgeContext(afterGym)).not.toContain("fast food");
  });

  it("startSimulation preserves fastFood=false from the most recent calculateRoute when destination was rerouted from fast food to gym", () => {
    // Sequence: route → Taco Bell → reroute → Planet Fitness → start drive
    const initial: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    const afterTacoBell = applyDestinationToGrudges(initial, "Taco Bell");
    expect(afterTacoBell.fastFood).toBe(true);

    const afterGym = applyDestinationToGrudges(afterTacoBell, "Planet Fitness");
    expect(afterGym.fastFood).toBe(false);

    // startSimulation calls resetDriveGrudges — fastFood from the *last* calculateRoute survives
    const freshGrudges = resetDriveGrudges(afterGym);
    expect(freshGrudges.fastFood).toBe(false);
    expect(freshGrudges.wrongTurns).toBe(0);
    expect(freshGrudges.reroutes).toBe(0);
  });

  it("startSimulation preserves fastFood=true when the most recent route was a fast-food stop", () => {
    // Sequence: route → gym → reroute → Burger King → start drive
    const initial: DriveGrudges = { wrongTurns: 0, reroutes: 0, fastFood: false };
    const afterGym = applyDestinationToGrudges(initial, "Planet Fitness");
    const afterBurgerKing = applyDestinationToGrudges(afterGym, "Burger King");
    expect(afterBurgerKing.fastFood).toBe(true);

    const freshGrudges = resetDriveGrudges(afterBurgerKing);
    expect(freshGrudges.fastFood).toBe(true);
  });
});
