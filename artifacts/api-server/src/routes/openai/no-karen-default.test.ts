/**
 * Guard: a missing or failed companion profile load must NEVER produce Karen
 * output. Karen is one ordinary character among many — she only appears when
 * a real profile (or an explicit characterHint) says the user chose her.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import {
  systemPrompt,
  badDaySystemPrompt,
  buildCompanionSystemPrompt,
  EVENT_PROMPTS,
  BAD_DAY_EVENT_PROMPTS,
  NEUTRAL_DEFAULTS,
  KAREN_DEFAULTS,
} from "./persona";
import { selectQuipPrompts } from "./quipPrompts";
import { synthesizeProfileFromHint } from "./rage";
import { rageRantPrompt, rageRantPromptFromProfile } from "./persona";

// Markers of Karen's persona leaking. ("road rage" alone is too broad — the
// app has a Road Rage feature and the integrity guard mentions the phrase —
// so we scan for her BASE persona opener instead.)
const KAREN_MARKERS = [
  /karen/i,
  /kiss-ass/i,
  /razor-tongued/i,
  /You are "Road Rage"/,
  /permanently furious/i,
];

function expectNoKaren(text: string, label: string) {
  for (const marker of KAREN_MARKERS) {
    expect(text, `${label} leaked Karen marker ${marker}`).not.toMatch(marker);
  }
}

describe("no-profile paths never produce Karen", () => {
  it("legacy systemPrompt (no profile) is neutral at every rage level", () => {
    for (const level of [1, 2, 3]) {
      expectNoKaren(systemPrompt(level), `systemPrompt(${level})`);
    }
  });

  it("badDaySystemPrompt with no profile is neutral", () => {
    expectNoKaren(badDaySystemPrompt(), "badDaySystemPrompt()");
    expectNoKaren(badDaySystemPrompt("ctx"), "badDaySystemPrompt('ctx')");
  });

  it("selectQuipPrompts without profile yields Karen-free sys prompts", () => {
    for (const badDay of [false, true]) {
      const { sysPrompt } = selectQuipPrompts("greeting", badDay, 2);
      expectNoKaren(sysPrompt, `selectQuipPrompts badDay=${badDay}`);
    }
  });

  it("unknown character type builds a neutral prompt, not Karen", () => {
    const prompt = buildCompanionSystemPrompt({
      ...NEUTRAL_DEFAULTS,
      character_type: "totally_unknown",
      companion_name: "",
    });
    expectNoKaren(prompt, "unknown character type");
  });

  it("NEUTRAL_DEFAULTS profile itself is Karen-free", () => {
    expect(NEUTRAL_DEFAULTS.character_type).not.toBe("karen");
    expect(NEUTRAL_DEFAULTS.companion_name.toLowerCase()).not.toContain("karen");
    expectNoKaren(buildCompanionSystemPrompt(NEUTRAL_DEFAULTS), "NEUTRAL_DEFAULTS prompt");
  });
});

describe("shared event prompts are character-neutral", () => {
  it("EVENT_PROMPTS contain no Karen strings", () => {
    for (const [event, prompt] of Object.entries(EVENT_PROMPTS)) {
      expect(prompt, `EVENT_PROMPTS.${event}`).not.toMatch(/karen/i);
    }
  });

  it("BAD_DAY_EVENT_PROMPTS contain no Karen strings", () => {
    for (const [event, prompt] of Object.entries(BAD_DAY_EVENT_PROMPTS)) {
      expect(prompt, `BAD_DAY_EVENT_PROMPTS.${event}`).not.toMatch(/karen/i);
    }
  });
});

describe("rage rant fallbacks never produce Karen", () => {
  it("no-profile rageRantPrompt is neutral at every rage level", () => {
    for (const level of [1, 2, 3]) {
      expectNoKaren(rageRantPrompt(level, "Sam"), `rageRantPrompt(${level})`);
    }
  });

  it("rant from an unknown-character profile is neutral", () => {
    const prompt = rageRantPromptFromProfile({
      ...NEUTRAL_DEFAULTS,
      character_type: "totally_unknown",
      companion_name: "",
    });
    expectNoKaren(prompt, "unknown-character rant");
  });

  it("explicit Karen profile keeps her classic rant voice", () => {
    const prompt = rageRantPromptFromProfile(KAREN_DEFAULTS, "Sam");
    expect(prompt).toMatch(/You are "Road Rage"/);
    expect(prompt).toContain("RAGE RANT MODE — ALLY MODE ACTIVATED");
  });
});

describe("Karen-as-chosen-character still works", () => {
  it("a real Karen profile still builds her classic persona", () => {
    const prompt = buildCompanionSystemPrompt(KAREN_DEFAULTS);
    expect(prompt).toMatch(/road rage/i);
  });
});

describe("synthesizeProfileFromHint — profile-load failure recovery", () => {
  const reqWith = (body: unknown) => ({ body }) as unknown as import("express").Request;

  it("explicit karen hint keeps Karen (not neutral) when the profile can't load", () => {
    const profile = synthesizeProfileFromHint(reqWith({ characterHint: "karen" }));
    expect(profile).toBeDefined();
    expect(profile!.character_type).toBe("karen");
    expect(profile!.companion_name).toBe(KAREN_DEFAULTS.companion_name);
  });

  it("non-karen hints synthesize that character on a neutral base — never Karen", () => {
    const profile = synthesizeProfileFromHint(reqWith({ characterHint: "coach" }));
    expect(profile).toBeDefined();
    expect(profile!.character_type).toBe("coach");
    expect(profile!.companion_name).toBe("");
    expectNoKaren(buildCompanionSystemPrompt(profile!), "coach hint prompt");
  });

  it("kid-safe hints are clamped to no profanity", () => {
    const profile = synthesizeProfileFromHint(reqWith({ characterHint: "kid" }));
    expect(profile!.profanity_level).toBe("none");
    expect(profile!.sexual_content_level).toBe("none");
  });

  it("missing or unknown hints resolve to undefined (callers fall back to neutral)", () => {
    expect(synthesizeProfileFromHint(reqWith({}))).toBeUndefined();
    expect(synthesizeProfileFromHint(reqWith(undefined))).toBeUndefined();
    expect(synthesizeProfileFromHint(reqWith({ characterHint: "not_a_character" }))).toBeUndefined();
  });
});
