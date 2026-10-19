/**
 * Unit tests for selectQuipPrompts — verifies that badDayMode:true fully
 * isolates the system prompt from grudgeLevel and moodTone.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import { selectQuipPrompts } from "./quipPrompts";
import {
  GRUDGE_NOTES_TEST_STRINGS,
  BAD_DAY_EVENT_PROMPTS,
  BAD_DAY_FORBIDDEN_KEYWORDS,
  BAD_DAY_BASE,
  EVENT_PROMPTS,
  EVENT_PROMPTS_FORBIDDEN_BAD_DAY_KEYWORDS,
  LEVELS,
} from "./persona";

// ── helpers ────────────────────────────────────────────────────────────────

/** Returns true if the string contains any fragment from the grudge notes */
function containsGrudgeText(s: string): boolean {
  return GRUDGE_NOTES_TEST_STRINGS.some((fragment) => s.includes(fragment));
}

const MOOD_TONE = "existential dread";

// ── rageLevel ignored in bad day mode ─────────────────────────────────────

describe("selectQuipPrompts — rageLevel has no effect in bad day mode", () => {
  it("rageLevel 1, 2, and 3 all produce the exact same sysPrompt in bad day mode", () => {
    const { sysPrompt: sp1 } = selectQuipPrompts("wrong_turn", true, 1);
    const { sysPrompt: sp2 } = selectQuipPrompts("wrong_turn", true, 2);
    const { sysPrompt: sp3 } = selectQuipPrompts("wrong_turn", true, 3);
    expect(sp1).toBe(sp2);
    expect(sp2).toBe(sp3);
  });

  it("sysPrompt is identical across all rageLevels even with context provided", () => {
    const ctx = "Driving on I-95 northbound";
    const { sysPrompt: sp1 } = selectQuipPrompts("wrong_turn", true, 1, ctx);
    const { sysPrompt: sp2 } = selectQuipPrompts("wrong_turn", true, 2, ctx);
    const { sysPrompt: sp3 } = selectQuipPrompts("wrong_turn", true, 3, ctx);
    expect(sp1).toBe(sp2);
    expect(sp2).toBe(sp3);
  });

  it("sysPrompt is identical across all rageLevels even with grudgeLevel and moodTone provided", () => {
    const { sysPrompt: sp1 } = selectQuipPrompts("wrong_turn", true, 1, undefined, 5, "chaotic");
    const { sysPrompt: sp2 } = selectQuipPrompts("wrong_turn", true, 2, undefined, 5, "chaotic");
    const { sysPrompt: sp3 } = selectQuipPrompts("wrong_turn", true, 3, undefined, 5, "chaotic");
    expect(sp1).toBe(sp2);
    expect(sp2).toBe(sp3);
  });

  it("sysPrompt does not contain any rage-level vulgarity markers in bad day mode", () => {
    for (const level of [1, 2, 3] as const) {
      const { sysPrompt } = selectQuipPrompts("wrong_turn", true, level);
      expect(sysPrompt).not.toContain("Vulgarity level:");
    }
  });
});

// ── bad day mode isolation ─────────────────────────────────────────────────

describe("selectQuipPrompts — bad day mode isolation", () => {
  it("never includes GRUDGE_NOTE text in sysPrompt when badDayMode is true, even at grudgeLevel 5", () => {
    const { sysPrompt } = selectQuipPrompts(
      "wrong_turn",
      true,   // badDayMode
      2,      // rageLevel (should be ignored)
      undefined,
      5,      // max grudgeLevel
    );
    expect(containsGrudgeText(sysPrompt)).toBe(false);
    expect(sysPrompt).not.toContain("GRUDGE");
  });

  it("never includes GRUDGE_NOTE at grudgeLevel 1 in bad day mode", () => {
    const { sysPrompt } = selectQuipPrompts("speeding", true, 1, undefined, 1);
    expect(containsGrudgeText(sysPrompt)).toBe(false);
    expect(sysPrompt).not.toContain("GRUDGE");
  });

  it("never includes moodTone in sysPrompt when badDayMode is true", () => {
    const { sysPrompt } = selectQuipPrompts(
      "wrong_turn",
      true,
      2,
      undefined,
      5,
      MOOD_TONE,
    );
    expect(sysPrompt).not.toContain(MOOD_TONE);
    expect(sysPrompt).not.toContain("MOOD OF THE DAY");
  });

  it("never includes both grudge AND moodTone when badDayMode is true", () => {
    const { sysPrompt } = selectQuipPrompts(
      "arrival",
      true,
      3,
      "Some context",
      5,
      MOOD_TONE,
    );
    expect(containsGrudgeText(sysPrompt)).toBe(false);
    expect(sysPrompt).not.toContain("GRUDGE");
    expect(sysPrompt).not.toContain("MOOD OF THE DAY");
  });

  it("sysPrompt in bad day mode (no profile) is the neutral bad-day prompt, never Karen", () => {
    const { sysPrompt } = selectQuipPrompts("wrong_turn", true, 2, undefined, 5);
    expect(sysPrompt).toContain("BAD DAY MODE — READ CAREFULLY");
    expect(sysPrompt).not.toContain("KISS-ASS MODE");
    expect(sysPrompt).not.toMatch(/karen/i);
  });

  it("context is still included in bad day sysPrompt", () => {
    const ctx = "Heading to Starbucks on 5th Ave";
    const { sysPrompt } = selectQuipPrompts("route_found", true, 2, ctx, 5, MOOD_TONE);
    expect(sysPrompt).toContain(ctx);
  });
});

// ── normal mode includes grudge and mood (regression guard) ────────────────

describe("selectQuipPrompts — normal mode includes grudge and mood", () => {
  it("includes GRUDGE_NOTE at grudgeLevel 5 when badDayMode is false", () => {
    const { sysPrompt } = selectQuipPrompts("wrong_turn", false, 2, undefined, 5);
    expect(containsGrudgeText(sysPrompt)).toBe(true);
  });

  it("includes moodTone when badDayMode is false", () => {
    const { sysPrompt } = selectQuipPrompts("wrong_turn", false, 2, undefined, 0, MOOD_TONE);
    expect(sysPrompt).toContain("MOOD OF THE DAY");
    expect(sysPrompt).toContain(MOOD_TONE);
  });

  it("does NOT include GRUDGE_NOTE when grudgeLevel is 0 in normal mode", () => {
    const { sysPrompt } = selectQuipPrompts("wrong_turn", false, 2, undefined, 0);
    expect(containsGrudgeText(sysPrompt)).toBe(false);
  });
});

// ── event prompt selection ─────────────────────────────────────────────────

describe("selectQuipPrompts — event prompt routing", () => {
  it("uses the bad day event prompt for wrong_turn in bad day mode", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", true, 2);
    // Bad day wrong_turn prompt is reassuring, not explosive
    expect(eventPrompt.toLowerCase()).toContain("no big deal");
  });

  it("uses the normal event prompt for wrong_turn in normal mode", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", false, 2);
    expect(eventPrompt.toLowerCase()).toContain("react in character");
  });
});

// ── grudge-level event prompt addenda ─────────────────────────────────────

describe("selectQuipPrompts — grudge event addenda (normal mode only)", () => {
  // wrong_turn ───────────────────────────────────────────────────────────────

  it("wrong_turn at grudge 4 includes a reference-past-failures hint", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", false, 2, undefined, 4);
    // Level-4 addendum mentions the word "pattern"
    expect(eventPrompt.toLowerCase()).toContain("pattern");
    // Base prompt still present
    expect(eventPrompt.toLowerCase()).toContain("missed a turn");
  });

  it("wrong_turn at grudge 5 includes the escalated history addendum", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", false, 2, undefined, 5);
    expect(eventPrompt).toContain("GRUDGE LEVEL 5");
    expect(eventPrompt.toLowerCase()).toContain("catalogue");
  });

  it("wrong_turn at grudge 3 does NOT include a grudge addendum", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", false, 2, undefined, 3);
    expect(eventPrompt).not.toContain("pattern");
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
  });

  // speeding ─────────────────────────────────────────────────────────────────

  it("speeding at grudge 4 includes a repeat-offence hint", () => {
    const { eventPrompt } = selectQuipPrompts("speeding", false, 2, undefined, 4);
    expect(eventPrompt.toLowerCase()).toContain("repeat");
    // Addendum references their history
    expect(eventPrompt.toLowerCase()).toContain("reckless");
  });

  it("speeding at grudge 5 includes the escalated history addendum", () => {
    const { eventPrompt } = selectQuipPrompts("speeding", false, 2, undefined, 5);
    expect(eventPrompt).toContain("GRUDGE LEVEL 5");
    expect(eventPrompt.toLowerCase()).toContain("warnings");
  });

  it("speeding at grudge 3 does NOT include a grudge addendum", () => {
    const { eventPrompt } = selectQuipPrompts("speeding", false, 2, undefined, 3);
    expect(eventPrompt).not.toContain("repeat offence");
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
  });

  // reroute ──────────────────────────────────────────────────────────────────

  it("reroute at grudge 4 includes a reference-the-pattern hint", () => {
    const { eventPrompt } = selectQuipPrompts("reroute", false, 2, undefined, 4);
    expect(eventPrompt.toLowerCase()).toContain("pattern");
    // Base prompt still present
    expect(eventPrompt.toLowerCase()).toContain("recalculating");
  });

  it("reroute at grudge 5 includes the nuclear history callback", () => {
    const { eventPrompt } = selectQuipPrompts("reroute", false, 2, undefined, 5);
    expect(eventPrompt).toContain("GRUDGE LEVEL 5");
    expect(eventPrompt.toLowerCase()).toContain("full-time job");
  });

  it("reroute at grudge 3 does NOT include a grudge addendum", () => {
    const { eventPrompt } = selectQuipPrompts("reroute", false, 2, undefined, 3);
    expect(eventPrompt).not.toContain("pattern");
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
  });

  // arrival ──────────────────────────────────────────────────────────────────

  it("arrival at grudge 4 does NOT include a grudge addendum — only level 5 fires", () => {
    const { eventPrompt } = selectQuipPrompts("arrival", false, 2, undefined, 4);
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
    expect(eventPrompt).not.toContain("painful history");
    // Base prompt still present
    expect(eventPrompt.toLowerCase()).toContain("arrived");
  });

  it("arrival at grudge 5 leads with the long painful history before the acknowledgement", () => {
    const { eventPrompt } = selectQuipPrompts("arrival", false, 2, undefined, 5);
    expect(eventPrompt).toContain("GRUDGE LEVEL 5");
    expect(eventPrompt.toLowerCase()).toContain("painful history");
  });

  it("arrival at grudge 3 does NOT include a grudge addendum", () => {
    const { eventPrompt } = selectQuipPrompts("arrival", false, 2, undefined, 3);
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
    expect(eventPrompt).not.toContain("painful history");
  });

  // bad day mode isolation ───────────────────────────────────────────────────

  it("wrong_turn in bad day mode at grudge 5 does NOT include any grudge addendum", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", true, 2, undefined, 5);
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
    expect(eventPrompt).not.toContain("pattern");
  });

  it("speeding in bad day mode at grudge 5 does NOT include any grudge addendum", () => {
    const { eventPrompt } = selectQuipPrompts("speeding", true, 2, undefined, 5);
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
    expect(eventPrompt).not.toContain("repeat offence");
  });

  it("reroute in bad day mode at grudge 5 does NOT include any grudge addendum", () => {
    const { eventPrompt } = selectQuipPrompts("reroute", true, 2, undefined, 5);
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
    expect(eventPrompt).not.toContain("pattern");
  });

  it("arrival in bad day mode at grudge 5 does NOT include any grudge addendum", () => {
    const { eventPrompt } = selectQuipPrompts("arrival", true, 2, undefined, 5);
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
    expect(eventPrompt).not.toContain("painful history");
  });

  // events that do NOT have grudge addenda ───────────────────────────────────

  it("idle at grudge 5 does NOT include a grudge addendum (not a defined addendum event)", () => {
    const { eventPrompt } = selectQuipPrompts("idle", false, 2, undefined, 5);
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
  });

  it("clean_run at grudge 5 does NOT include any GRUDGE LEVEL addendum — the celebration must never inherit grudge history", () => {
    const baseline = selectQuipPrompts("clean_run", false, 2, undefined, 0).eventPrompt;
    const { eventPrompt } = selectQuipPrompts("clean_run", false, 2, undefined, 5);
    expect(eventPrompt).toBe(baseline);
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
    expect(eventPrompt.toLowerCase()).not.toContain("painful history");
    expect(eventPrompt.toLowerCase()).not.toContain("repeat offence");
  });

  it("clean_run at grudge 4 does NOT include any grudge addendum either", () => {
    const baseline = selectQuipPrompts("clean_run", false, 2, undefined, 0).eventPrompt;
    const { eventPrompt } = selectQuipPrompts("clean_run", false, 2, undefined, 4);
    expect(eventPrompt).toBe(baseline);
    expect(eventPrompt).not.toContain("GRUDGE LEVEL");
  });

  it("clean_run at grudge 5 also suppresses GRUDGE_NOTE in the system prompt — full prompt matches the grudge-free baseline", () => {
    const baseline = selectQuipPrompts("clean_run", false, 2, undefined, undefined);
    const withGrudge = selectQuipPrompts("clean_run", false, 2, undefined, 5);
    expect(withGrudge.sysPrompt).toBe(baseline.sysPrompt);
    expect(withGrudge.eventPrompt).toBe(baseline.eventPrompt);
    expect(containsGrudgeText(withGrudge.sysPrompt)).toBe(false);
  });

  it("clean_run at grudge 4 also suppresses GRUDGE_NOTE in the system prompt", () => {
    const baseline = selectQuipPrompts("clean_run", false, 2, undefined, undefined);
    const withGrudge = selectQuipPrompts("clean_run", false, 2, undefined, 4);
    expect(withGrudge.sysPrompt).toBe(baseline.sysPrompt);
    expect(containsGrudgeText(withGrudge.sysPrompt)).toBe(false);
  });
});

// ── mood note (context) passthrough ───────────────────────────────────────

describe("selectQuipPrompts — mood note passthrough to sysPrompt", () => {
  const MOOD_NOTE = "driver just got some very upsetting news";

  it("normal mode: sysPrompt contains the exact context string", () => {
    const { sysPrompt } = selectQuipPrompts("speeding", false, 2, MOOD_NOTE);
    expect(sysPrompt).toContain(MOOD_NOTE);
  });

  it("bad-day mode: sysPrompt contains the exact context string", () => {
    const { sysPrompt } = selectQuipPrompts("speeding", true, 2, MOOD_NOTE);
    expect(sysPrompt).toContain(MOOD_NOTE);
  });

  it("normal mode: undefined context → context string absent from sysPrompt", () => {
    const { sysPrompt } = selectQuipPrompts("speeding", false, 2, undefined);
    // The literal placeholder used when context is absent should NOT contain
    // any driver-supplied note text — use a known unique substring as a guard.
    expect(sysPrompt).not.toContain(MOOD_NOTE);
  });

  it("bad-day mode: undefined context → context string absent from sysPrompt", () => {
    const { sysPrompt } = selectQuipPrompts("speeding", true, 2, undefined);
    expect(sysPrompt).not.toContain(MOOD_NOTE);
  });

  it("normal mode: context string is not transformed (exact match present)", () => {
    const verbatim = "This exact string must survive unmodified: xQz42";
    const { sysPrompt } = selectQuipPrompts("arrival", false, 2, verbatim);
    expect(sysPrompt).toContain(verbatim);
  });

  it("bad-day mode: context string is not transformed (exact match present)", () => {
    const verbatim = "This exact string must survive unmodified: xQz42";
    const { sysPrompt } = selectQuipPrompts("arrival", true, 2, verbatim);
    expect(sysPrompt).toContain(verbatim);
  });
});

// ── BAD_DAY_BASE keyword scan ─────────────────────────────────────────────

describe("BAD_DAY_BASE — no rage language in the base persona string", () => {
  it("BAD_DAY_BASE contains none of the BAD_DAY_FORBIDDEN_KEYWORDS", () => {
    const lower = BAD_DAY_BASE.toLowerCase();
    for (const keyword of BAD_DAY_FORBIDDEN_KEYWORDS) {
      expect(
        lower,
        `BAD_DAY_BASE contains forbidden keyword "${keyword}"`,
      ).not.toContain(keyword);
    }
  });

  it("BAD_DAY_BASE contains none of the quoted unhinged-vulgarity markers", () => {
    const [, explicitVulgarityList = ""] = LEVELS[3].split(
      "Maximum profanity, completely unfiltered:",
    );
    const unhingedVulgarityMarkers = [
      ...explicitVulgarityList
        .split("and creative combinations")
        .at(0)!
        .matchAll(/"([^"]+)"/g),
    ].map(([, marker]) => marker.toLowerCase());

    expect(unhingedVulgarityMarkers).not.toHaveLength(0);

    const lower = BAD_DAY_BASE.toLowerCase();
    for (const marker of unhingedVulgarityMarkers) {
      expect(
        lower,
        `BAD_DAY_BASE contains unhinged-vulgarity marker "${marker}" from LEVELS[3]`,
      ).not.toContain(marker);
    }
  });
});

// ── BAD_DAY_EVENT_PROMPTS keyword scan ────────────────────────────────────

describe("BAD_DAY_EVENT_PROMPTS — no rage language", () => {
  for (const [key, prompt] of Object.entries(BAD_DAY_EVENT_PROMPTS)) {
    it(`"${key}" prompt contains no forbidden rage-mode keywords`, () => {
      const lower = prompt.toLowerCase();
      for (const keyword of BAD_DAY_FORBIDDEN_KEYWORDS) {
        // Both sides lowercased so mixed-case markers like "Vulgarity level:"
        // and "FULLY UNHINGED" are correctly compared against the lowercased prompt.
        expect(
          lower,
          `BAD_DAY_EVENT_PROMPTS["${key}"] contains forbidden keyword "${keyword}"`,
        ).not.toContain(keyword.toLowerCase());
      }
    });
  }
});

// ── EVENT_PROMPTS keyword scan ────────────────────────────────────────────

describe("EVENT_PROMPTS — no sycophantic bad-day language", () => {
  for (const [key, prompt] of Object.entries(EVENT_PROMPTS)) {
    it(`"${key}" prompt contains no forbidden bad-day keywords`, () => {
      const lower = prompt.toLowerCase();
      for (const keyword of EVENT_PROMPTS_FORBIDDEN_BAD_DAY_KEYWORDS) {
        expect(
          lower,
          `EVENT_PROMPTS["${key}"] contains forbidden bad-day keyword "${keyword}"`,
        ).not.toContain(keyword.toLowerCase());
      }
    });
  }
});

describe("EVENT_PROMPTS bad-day detector — catches copied support prompts", () => {
  for (const [key, prompt] of Object.entries(BAD_DAY_EVENT_PROMPTS)) {
    it(`detects the bad-day-only language in a copied "${key}" prompt`, () => {
      const lower = prompt.toLowerCase();
      const found = EVENT_PROMPTS_FORBIDDEN_BAD_DAY_KEYWORDS.some((keyword) =>
        lower.includes(keyword.toLowerCase()),
      );
      expect(
        found,
        `Copied BAD_DAY_EVENT_PROMPTS["${key}"] did not contain a guarded bad-day marker`,
      ).toBe(true);
    });
  }
});

// ── Mutation guard: prove the vulgarity-marker detector fires ─────────────
// If these tests fail, the forbidden-keyword list or the scan logic is broken.

describe("BAD_DAY_FORBIDDEN_KEYWORDS — detector fires on injected rage text", () => {
  const INJECTIONS: Record<string, string> = {
    "Vulgarity level:":
      "Vulgarity level: MILD. No actual profanity. Use insults like 'stupid'.",
    "FULLY UNHINGED":
      "Vulgarity level: FULLY UNHINGED. Maximum profanity, completely unfiltered.",
    HEAVY:
      "Vulgarity level: HEAVY. Real swearing is expected: 'damn', 'hell', 'ass'.",
    explode: "Explode at them for missing the turn.",
    mock: "Mock their dietary life choices mercilessly.",
  };

  for (const [keyword, injected] of Object.entries(INJECTIONS)) {
    it(`detects "${keyword}" when injected into a bad-day prompt`, () => {
      const lower = injected.toLowerCase();
      const found = BAD_DAY_FORBIDDEN_KEYWORDS.some((kw) =>
        lower.includes(kw.toLowerCase()),
      );
      expect(
        found,
        `Expected "${keyword}" to be detected by BAD_DAY_FORBIDDEN_KEYWORDS, but it was not.`,
      ).toBe(true);
    });
  }
});
