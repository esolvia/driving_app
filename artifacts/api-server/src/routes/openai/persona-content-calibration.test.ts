/**
 * CONTENT CALIBRATION reminder — regression tests.
 *
 * Users who dial profanity to heavy+/medium or sexual content to
 * medium/explicit were getting a companion that played it safe and stayed
 * clean (the permission blocks were buried mid-prompt). The builder now
 * closes the prompt with a final reminder that sanitized output is a failure.
 *
 * Safety contract: kid-safe AND family-safe (Cat Ladies) characters must
 * NEVER receive this reminder regardless of stored settings.
 */
import { describe, it, expect } from "vitest";
import {
  buildCompanionSystemPrompt,
  FAMILY_SAFE_CHARACTER_TYPES,
  KID_SAFE_CHARACTER_TYPES,
  type CompanionProfile,
} from "./persona";

const MARKER = "CONTENT CALIBRATION — FINAL REMINDER";

function profile(overrides: Partial<CompanionProfile>): CompanionProfile {
  return {
    character_type: "comedian",
    cultural_voice: "american",
    sex: "female",
    age_bracket: "middle",
    personality_dial: 50,
    tone_dial: 50,
    profanity_level: "mild",
    sexual_content_level: "none",
    frequency_dial: 60,
    companion_name: "Buddy",
    ...overrides,
  } as CompanionProfile;
}

describe("CONTENT CALIBRATION final reminder", () => {
  it("fires for heavy profanity and lands at the very end of the prompt", () => {
    const p = buildCompanionSystemPrompt(profile({ profanity_level: "heavy" }));
    expect(p).toContain(MARKER);
    // Final instruction — nothing may follow it in the base build.
    expect(p.indexOf(MARKER)).toBeGreaterThan(p.length - 600);
  });

  it("fires for unhinged and for medium (heavy-block fallback)", () => {
    for (const level of ["unhinged", "medium"] as const) {
      expect(
        buildCompanionSystemPrompt(profile({ profanity_level: level })),
      ).toContain(MARKER);
    }
  });

  it("fires for sexual content medium/explicit even with mild profanity", () => {
    for (const level of ["medium", "explicit"] as const) {
      const p = buildCompanionSystemPrompt(
        profile({ sexual_content_level: level }),
      );
      expect(p).toContain(MARKER);
      expect(p).toContain("adult humor and sexual content brought up unprompted");
    }
  });

  it("does NOT fire for mild/none settings", () => {
    expect(buildCompanionSystemPrompt(profile({}))).not.toContain(MARKER);
    expect(
      buildCompanionSystemPrompt(profile({ profanity_level: "none" })),
    ).not.toContain(MARKER);
  });

  it("NEVER fires for kid-safe or family-safe characters, even with explicit stored settings", () => {
    for (const type of FAMILY_SAFE_CHARACTER_TYPES) {
      const p = buildCompanionSystemPrompt(
        profile({
          character_type: type,
          profanity_level: "unhinged",
          sexual_content_level: "explicit",
        }),
      );
      expect(p, `character ${type}`).not.toContain(MARKER);
      expect(p, `character ${type}`).not.toContain("SEXUAL CONTENT:");
    }
  });

  it("family-safe set includes all kid-safe types plus catladies", () => {
    for (const t of KID_SAFE_CHARACTER_TYPES) {
      expect(FAMILY_SAFE_CHARACTER_TYPES).toContain(t);
    }
    expect(FAMILY_SAFE_CHARACTER_TYPES).toContain("catladies");
  });
});
