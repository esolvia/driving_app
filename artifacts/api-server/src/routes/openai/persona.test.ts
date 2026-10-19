/**
 * Unit tests for systemPrompt / badDaySystemPrompt grudge-level injection.
 *
 * Verifies that:
 *  - grudgeLevel 0 / undefined → no GRUDGE_NOTE in systemPrompt
 *  - grudgeLevel 1–5 → the correct GRUDGE_NOTE text appears in systemPrompt
 *  - grudge notes escalate (level 5 contains "MELTDOWN")
 *  - badDaySystemPrompt never contains any GRUDGE_NOTE regardless of grudgeLevel
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import {
  KAREN_DEFAULTS,
  buildCompanionSystemPrompt,
  profanityToLevel,
  systemPrompt,
  badDaySystemPrompt,
} from "./persona";

describe("buildCompanionSystemPrompt – dial and profile prompt contracts", () => {
  it("uses the zero-profanity instruction when profanity is none", () => {
    const prompt = buildCompanionSystemPrompt({
      ...KAREN_DEFAULTS,
      profanity_level: "none",
    });

    expect(prompt).toContain("Vulgarity level: NONE");
  });

  it("maps profanity none to the zero-profanity prompt level", () => {
    expect(profanityToLevel.none).toBe(0);
  });

  it("explicitly makes personality dial 0 fully argumentative", () => {
    const prompt = buildCompanionSystemPrompt({
      ...KAREN_DEFAULTS,
      personality_dial: 0,
    });

    expect(prompt).toContain("PERSONALITY (dial: fully argumentative)");
    expect(prompt).toContain("Challenge and debate are your default");
  });

  it("makes personality dial 100 agreeable and overrides Karen's hostile base", () => {
    const prompt = buildCompanionSystemPrompt({
      ...KAREN_DEFAULTS,
      personality_dial: 100,
    });

    expect(prompt).toContain("PERSONALITY (dial: fully agreeable)");
    expect(prompt).toContain("never pick a fight");
    expect(prompt).toContain(
      "overrides any earlier instruction to be furious, contemptuous, insulting, mocking, argumentative, or hostile",
    );
  });

  it("makes tone dial 0 fully serious while preserving withering delivery", () => {
    const prompt = buildCompanionSystemPrompt({
      ...KAREN_DEFAULTS,
      tone_dial: 0,
    });

    expect(prompt).toContain("TONE (dial: fully serious)");
    expect(prompt).toContain("Zero jokes");
    expect(prompt).toContain("withering");
  });

  it("does not add a tone paragraph for Karen's default dial", () => {
    const prompt = buildCompanionSystemPrompt({
      ...KAREN_DEFAULTS,
      tone_dial: 80,
    });

    expect(prompt).not.toContain("TONE (dial:");
  });

  it("makes tone dial 100 maximum comedy", () => {
    const prompt = buildCompanionSystemPrompt({
      ...KAREN_DEFAULTS,
      tone_dial: 100,
    });

    expect(prompt).toContain("TONE (dial: maximum comedy)");
    expect(prompt).toContain("Everything is a bit");
  });

  it("includes the explicit-content instruction only when explicitly opted in", () => {
    const prompt = buildCompanionSystemPrompt({
      ...KAREN_DEFAULTS,
      sexual_content_level: "explicit",
    });

    expect(prompt).toContain("explicitly opted in");
  });

  it("does not add a sexual-content paragraph at the default setting", () => {
    const prompt = buildCompanionSystemPrompt({
      ...KAREN_DEFAULTS,
      sexual_content_level: "none",
    });

    expect(prompt).not.toContain("SEXUAL CONTENT:");
  });

  it("labels injected memory as what it knows about the driver", () => {
    const prompt = buildCompanionSystemPrompt(
      KAREN_DEFAULTS,
      "They have a job interview on Friday.",
    );

    expect(prompt).toContain("What you know about this driver");
  });
});

// ── grudgeLevel 0 / undefined ────────────────────────────────────────────────

describe("systemPrompt – no grudge", () => {
  it("produces no GRUDGE NOTE when grudgeLevel is undefined", () => {
    const prompt = systemPrompt(2, undefined, undefined);
    expect(prompt).not.toContain("GRUDGE NOTE");
    expect(prompt).not.toContain("GRUDGE LEVEL");
  });

  it("produces no GRUDGE NOTE when grudgeLevel is 0", () => {
    const prompt = systemPrompt(2, undefined, 0);
    expect(prompt).not.toContain("GRUDGE NOTE");
    expect(prompt).not.toContain("GRUDGE LEVEL");
  });
});

// ── grudgeLevel 1–5 present and correct ─────────────────────────────────────

describe("systemPrompt – grudge levels 1–5 inject expected text", () => {
  const cases: Array<[number, string]> = [
    [1, "past trips"],
    [2, "repeat offender"],
    [3, "GRUDGE LEVEL 3"],
    [4, "GRUDGE LEVEL 4"],
    [5, "GRUDGE LEVEL 5"],
  ];

  for (const [level, expectedText] of cases) {
    it(`grudgeLevel ${level} contains "${expectedText}"`, () => {
      const prompt = systemPrompt(2, undefined, level);
      expect(prompt).toContain("GRUDGE NOTE");
      expect(prompt).toContain(expectedText);
    });
  }
});

// ── grudge note escalation ───────────────────────────────────────────────────

describe("systemPrompt – grudge note escalation", () => {
  it("level 5 contains MELTDOWN", () => {
    const prompt = systemPrompt(2, undefined, 5);
    expect(prompt.toUpperCase()).toContain("MELTDOWN");
  });

  it("level 5 is more severe than level 1 (longer / more intense note)", () => {
    const l1 = systemPrompt(2, undefined, 1);
    const l5 = systemPrompt(2, undefined, 5);
    // The level-5 note is longer because it says more extreme things
    const grudgeStart = "GRUDGE NOTE:";
    const note1 = l1.slice(l1.indexOf(grudgeStart));
    const note5 = l5.slice(l5.indexOf(grudgeStart));
    expect(note5.length).toBeGreaterThan(note1.length);
  });

  it("each level has distinct note text (no two levels share the same note)", () => {
    const notes = [1, 2, 3, 4, 5].map((lvl) => {
      const p = systemPrompt(2, undefined, lvl);
      const idx = p.indexOf("GRUDGE NOTE:");
      return p.slice(idx);
    });
    const unique = new Set(notes);
    expect(unique.size).toBe(5);
  });
});

// ── grudge note position in prompt ──────────────────────────────────────────

describe("systemPrompt – grudge note is appended after the rage level text", () => {
  it("rage level text appears before grudge note in the final prompt", () => {
    const prompt = systemPrompt(1, undefined, 3);
    const rageIdx = prompt.indexOf("Language level:");
    const grudgeIdx = prompt.indexOf("GRUDGE NOTE:");
    expect(rageIdx).toBeGreaterThanOrEqual(0);
    expect(grudgeIdx).toBeGreaterThan(rageIdx);
  });
});

// ── grudge does not bleed into badDaySystemPrompt ───────────────────────────

describe("badDaySystemPrompt – grudge never applies", () => {
  it("contains no GRUDGE NOTE with no arguments", () => {
    expect(badDaySystemPrompt()).not.toContain("GRUDGE NOTE");
  });

  it("contains no GRUDGE NOTE even when context is provided", () => {
    expect(badDaySystemPrompt("driving on I-90")).not.toContain("GRUDGE NOTE");
  });

  it("does not accept a grudgeLevel parameter (function signature confirms isolation)", () => {
    // badDaySystemPrompt only takes context — calling it can never inject a grudge
    const prompt = badDaySystemPrompt("some context");
    expect(prompt).not.toContain("GRUDGE");
    expect(prompt).not.toContain("repeat offender");
    expect(prompt).not.toContain("MELTDOWN");
  });
});

// ── mood note (bad-day greeting context) passthrough ────────────────────────
//
// Task 171: confirm the bad-day mood note reaches the AI exactly as written —
// neither systemPrompt nor badDaySystemPrompt may truncate, override, or drop
// the context string that getLastMoodNote returns.

describe("systemPrompt – mood note context is preserved verbatim", () => {
  const MOOD_NOTE =
    "Driver had a bad day on their last trip to Trader Joe's. Reference it with sympathy — but don't go soft.";

  it("includes the exact mood note string in the system prompt", () => {
    const prompt = systemPrompt(2, MOOD_NOTE);
    expect(prompt).toContain(MOOD_NOTE);
  });

  it("does not truncate the mood note", () => {
    const prompt = systemPrompt(2, MOOD_NOTE);
    // The note must appear in full — not just a leading substring
    const idx = prompt.indexOf(MOOD_NOTE);
    expect(idx).toBeGreaterThanOrEqual(0);
    // Character immediately after the note (if any) must not cut it short
    const afterNote = prompt.slice(idx + MOOD_NOTE.length);
    // afterNote may be empty or start with whitespace/newline — never mid-word
    expect(afterNote).toMatch(/^(\s.*|$)/s);
  });

  it("places the mood note after the rage-level and grudge sections", () => {
    const prompt = systemPrompt(2, MOOD_NOTE, 3);
    const grudgeIdx = prompt.indexOf("GRUDGE NOTE:");
    const noteIdx = prompt.indexOf(MOOD_NOTE);
    expect(grudgeIdx).toBeGreaterThanOrEqual(0);
    expect(noteIdx).toBeGreaterThan(grudgeIdx);
  });

  it("does not include 'Current driving context' when context is undefined", () => {
    const prompt = systemPrompt(2, undefined);
    expect(prompt).not.toContain("Current driving context");
  });

  it("does not include 'Current driving context' when context is omitted", () => {
    const prompt = systemPrompt(2);
    expect(prompt).not.toContain("Current driving context");
  });

  it("wraps the mood note under the 'Current driving context' label", () => {
    const prompt = systemPrompt(2, MOOD_NOTE);
    expect(prompt).toContain("Current driving context");
    // Label must appear before the note itself
    const labelIdx = prompt.indexOf("Current driving context");
    const noteIdx = prompt.indexOf(MOOD_NOTE);
    expect(noteIdx).toBeGreaterThan(labelIdx);
  });
});

describe("badDaySystemPrompt – mood note context is preserved verbatim", () => {
  const MOOD_NOTE =
    "Driver had a bad day on their last trip to Costco. Reference it with sympathy — but don't go soft.";

  it("includes the exact mood note string in the bad-day prompt", () => {
    const prompt = badDaySystemPrompt(MOOD_NOTE);
    expect(prompt).toContain(MOOD_NOTE);
  });

  it("does not truncate the mood note in bad-day mode", () => {
    const prompt = badDaySystemPrompt(MOOD_NOTE);
    const idx = prompt.indexOf(MOOD_NOTE);
    expect(idx).toBeGreaterThanOrEqual(0);
    const afterNote = prompt.slice(idx + MOOD_NOTE.length);
    expect(afterNote).toMatch(/^(\s.*|$)/s);
  });

  it("does not include 'Current driving context' when no context provided", () => {
    const prompt = badDaySystemPrompt();
    expect(prompt).not.toContain("Current driving context");
  });

  it("does not include 'Current driving context' when context is undefined", () => {
    const prompt = badDaySystemPrompt(undefined);
    expect(prompt).not.toContain("Current driving context");
  });

  it("wraps the mood note under the 'Current driving context' label", () => {
    const prompt = badDaySystemPrompt(MOOD_NOTE);
    expect(prompt).toContain("Current driving context");
    const labelIdx = prompt.indexOf("Current driving context");
    const noteIdx = prompt.indexOf(MOOD_NOTE);
    expect(noteIdx).toBeGreaterThan(labelIdx);
  });
});

// ── grudgeLevel overflow cap ─────────────────────────────────────────────────

describe("systemPrompt – grudgeLevel capped at 5", () => {
  it("grudgeLevel 6 produces the same GRUDGE_NOTE as grudgeLevel 5", () => {
    const at5 = systemPrompt(2, undefined, 5);
    const at6 = systemPrompt(2, undefined, 6);
    // Both must contain the level-5 meltdown text
    expect(at6).toContain("GRUDGE LEVEL 5");
    expect(at6).toContain("MELTDOWN");
    // The grudge section must be identical
    const extract = (p: string) => {
      const idx = p.indexOf("GRUDGE NOTE:");
      return idx >= 0 ? p.slice(idx) : "";
    };
    expect(extract(at6)).toBe(extract(at5));
  });

  it("grudgeLevel 100 still produces the level-5 note (no silent undefined)", () => {
    const prompt = systemPrompt(2, undefined, 100);
    expect(prompt).toContain("GRUDGE NOTE");
    expect(prompt).toContain("GRUDGE LEVEL 5");
    expect(prompt).toContain("MELTDOWN");
  });
});

// ── selectQuipPrompts wires grudgeLevel through correctly ────────────────────

describe("selectQuipPrompts – grudge wiring end-to-end", () => {
  // Import here so we test the full call chain
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  it("passes grudgeLevel into the system prompt in normal mode", async () => {
    const { selectQuipPrompts } = await import("./quipPrompts");
    const { sysPrompt } = selectQuipPrompts("idle", false, 2, undefined, 4);
    expect(sysPrompt).toContain("GRUDGE NOTE");
    expect(sysPrompt).toContain("GRUDGE LEVEL 4");
  });

  it("does NOT inject grudge in badDayMode even when grudgeLevel is set", async () => {
    const { selectQuipPrompts } = await import("./quipPrompts");
    const { sysPrompt } = selectQuipPrompts("idle", true, 2, undefined, 5);
    expect(sysPrompt).not.toContain("GRUDGE NOTE");
    expect(sysPrompt).not.toContain("MELTDOWN");
  });

  it("passes grudgeLevel 0 through without injecting a note", async () => {
    const { selectQuipPrompts } = await import("./quipPrompts");
    const { sysPrompt } = selectQuipPrompts("idle", false, 2, undefined, 0);
    expect(sysPrompt).not.toContain("GRUDGE NOTE");
  });
});
