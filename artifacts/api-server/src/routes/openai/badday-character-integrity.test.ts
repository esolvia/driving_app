/**
 * Bad-day mode must NOT override the CHARACTER INTEGRITY block for non-Karen
 * companions.
 *
 * badDaySystemPrompt() historically returned the Karen-voiced KISS-ASS base,
 * bypassing buildCompanionSystemPrompt entirely — so a zen or reverend buddy
 * in bad-day mode lost their persona and fell back to Karen-style sycophancy.
 *
 * These tests pin the fixed behaviour:
 *  - non-Karen profile + bad day → full companion prompt (CHARACTER INTEGRITY
 *    included) + character-neutral BAD_DAY_CHARACTER_ADDENDUM
 *  - Karen / no profile → unchanged Karen KISS-ASS base (BAD_DAY_BASE)
 *  - grudge never leaks into any bad-day prompt
 *  - selectQuipPrompts wires the profile through on its bad-day branch
 */
import { describe, it, expect } from "vitest";
import {
  badDaySystemPrompt,
  buildCompanionSystemPrompt,
  BAD_DAY_BASE,
  BAD_DAY_CHARACTER_ADDENDUM,
  BAD_DAY_VULGARITY,
  KAREN_DEFAULTS,
  VALID_CHARACTER_TYPES,
  type CompanionProfile,
} from "./persona";
import { selectQuipPrompts } from "./quipPrompts";

function profile(overrides: Partial<CompanionProfile>): CompanionProfile {
  return {
    character_type: "zen",
    cultural_voice: "american",
    sex: "female",
    age_bracket: "middle",
    personality_dial: 50,
    tone_dial: 50,
    profanity_level: "none",
    sexual_content_level: "none",
    frequency_dial: 75,
    companion_name: "Sage",
    ...overrides,
  };
}

const nonKarenTypes = VALID_CHARACTER_TYPES.filter((t) => t !== "karen");

describe("badDaySystemPrompt — non-Karen companions keep their persona", () => {
  for (const charType of nonKarenTypes) {
    it(`${charType}: prompt contains the CHARACTER INTEGRITY block`, () => {
      const prompt = badDaySystemPrompt(undefined, profile({ character_type: charType }));
      expect(prompt).toContain("CHARACTER INTEGRITY — READ CAREFULLY");
    });

    it(`${charType}: prompt contains the bad-day character addendum, not the Karen KISS-ASS base`, () => {
      const prompt = badDaySystemPrompt(undefined, profile({ character_type: charType }));
      expect(prompt).toContain("BAD DAY MODE — READ CAREFULLY");
      expect(prompt).not.toContain("FULL KISS-ASS MODE");
      expect(prompt).not.toContain(BAD_DAY_BASE);
    });
  }

  it("zen bad-day prompt is the full companion prompt plus the addendum", () => {
    const p = profile({ character_type: "zen" });
    const prompt = badDaySystemPrompt("cruising on I-5", p);
    expect(prompt).toBe(
      buildCompanionSystemPrompt(p, null, { context: "cruising on I-5" }) +
        BAD_DAY_CHARACTER_ADDENDUM,
    );
  });

  it("zen bad-day prompt keeps the zen persona voice (meditation guide)", () => {
    const prompt = badDaySystemPrompt(undefined, profile({ character_type: "zen" }));
    expect(prompt).toContain("meditation");
    // The addendum explicitly steers zen away from manic hype
    expect(prompt).toContain("calm, gentle reassurance");
  });

  it("addendum tells the character to discard the sycophantic tone of event prompts", () => {
    expect(BAD_DAY_CHARACTER_ADDENDUM).toContain("Discard the gushing, sycophantic tone");
    expect(BAD_DAY_CHARACTER_ADDENDUM).toContain("Never be harsh");
  });

  it("memory is passed through for non-Karen bad-day prompts", () => {
    const prompt = badDaySystemPrompt(
      undefined,
      profile({ character_type: "reverend" }),
      "Driver's daughter is named Amy.",
    );
    expect(prompt).toContain("Driver's daughter is named Amy.");
  });
});

describe("badDaySystemPrompt — Karen / no-profile paths", () => {
  it("no profile → NEUTRAL supportive prompt, never Karen's KISS-ASS base", () => {
    const prompt = badDaySystemPrompt();
    expect(prompt).not.toContain(BAD_DAY_BASE);
    expect(prompt).not.toContain("FULL KISS-ASS MODE");
    expect(prompt).toContain("BAD DAY MODE — READ CAREFULLY");
    expect(prompt).not.toMatch(/karen/i);
    expect(badDaySystemPrompt("ctx")).toContain("ctx");
  });

  it("karen profile → Karen KISS-ASS base plus her profanity-level block (no character addendum)", () => {
    const prompt = badDaySystemPrompt(undefined, { ...KAREN_DEFAULTS });
    expect(prompt).toBe(BAD_DAY_BASE + BAD_DAY_VULGARITY[KAREN_DEFAULTS.profanity_level]);
    expect(prompt).not.toContain("BAD DAY MODE — READ CAREFULLY");
  });
});

describe("badDaySystemPrompt — Karen honors the profile's profanity level (no settings bypass)", () => {
  const karenAt = (level: CompanionProfile["profanity_level"]) =>
    badDaySystemPrompt(undefined, { ...KAREN_DEFAULTS, profanity_level: level });

  it("unhinged profile → sweary adoring hype (f-word explicitly allowed)", () => {
    const prompt = karenAt("unhinged");
    expect(prompt).toContain("FULLY UNHINGED");
    expect(prompt).toContain("fucking LEGEND");
    expect(prompt).toContain("do not soften, censor, or substitute symbols");
  });

  it("heavy profile → real swearing expected, but no f-word", () => {
    const prompt = karenAt("heavy");
    expect(prompt).toContain("Vulgarity level: HEAVY");
    expect(prompt).toContain("No f-word at this level");
  });

  it("none profile → squeaky-clean hype", () => {
    const prompt = karenAt("none");
    expect(prompt).toContain("Vulgarity level: NONE");
    expect(prompt).not.toContain("fuck");
  });

  it("every profanity level maps to a distinct vulgarity block in the prompt", () => {
    const levels: CompanionProfile["profanity_level"][] = [
      "none", "mild", "medium", "heavy", "unhinged",
    ];
    const prompts = levels.map((l) => karenAt(l));
    expect(new Set(prompts).size).toBe(levels.length);
    for (const [i, l] of levels.entries()) {
      expect(prompts[i]).toBe(BAD_DAY_BASE + BAD_DAY_VULGARITY[l]);
    }
  });

  it("swears are supportive emphasis only — never aimed at the driver", () => {
    for (const level of ["medium", "heavy", "unhinged"] as const) {
      expect(BAD_DAY_VULGARITY[level].toLowerCase()).toMatch(/never.*(against them|an insult|insult)/s);
    }
  });

  it("context still appends after the vulgarity block", () => {
    const prompt = badDaySystemPrompt("cruising on I-5", { ...KAREN_DEFAULTS });
    expect(prompt).toBe(
      BAD_DAY_BASE +
        BAD_DAY_VULGARITY[KAREN_DEFAULTS.profanity_level] +
        "\n\nCurrent driving context (use it to make praise specific and personal): cruising on I-5",
    );
  });
});

describe("badDaySystemPrompt — grudge never leaks into non-Karen bad-day prompts", () => {
  it("contains no GRUDGE NOTE even though the profile path uses buildCompanionSystemPrompt", () => {
    const prompt = badDaySystemPrompt("ctx", profile({ character_type: "coach" }));
    expect(prompt).not.toContain("GRUDGE NOTE");
  });
});

describe("selectQuipPrompts — bad-day branch uses the companion profile", () => {
  it("non-Karen profile + badDayMode → sysPrompt keeps CHARACTER INTEGRITY", () => {
    const p = profile({ character_type: "zen" });
    const { sysPrompt } = selectQuipPrompts("wrong_turn", true, 2, "missed exit", 5, undefined, p);
    expect(sysPrompt).toContain("CHARACTER INTEGRITY — READ CAREFULLY");
    expect(sysPrompt).toContain("BAD DAY MODE — READ CAREFULLY");
    expect(sysPrompt).not.toContain("FULL KISS-ASS MODE");
    // grudgeLevel 5 must still not leak in bad-day mode
    expect(sysPrompt).not.toContain("GRUDGE NOTE");
  });

  it("badDayMode without profile → neutral bad-day prompt (never Karen)", () => {
    const { sysPrompt } = selectQuipPrompts("wrong_turn", true, 2);
    expect(sysPrompt).toBe(badDaySystemPrompt());
  });
});
