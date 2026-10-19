/**
 * Reply-length preference wiring (get-to-know-you interview).
 *
 * The preference must apply to EVERY profile-driven prompt path via the
 * shared finalizer, landing LAST in the prompt:
 *  - buildCompanionSystemPrompt (normal quips/chat/voice)
 *  - badDaySystemPrompt: non-Karen addendum path AND Karen's KISS-ASS base
 *  - rageRantPromptFromProfile: rants stay long-form by policy, except an
 *    explicit 'short' preference swaps in the rant-calibrated short note
 *  - 'medium'/unset → NO block anywhere (historical prompts byte-identical)
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import {
  applyReplyLengthPreference,
  badDaySystemPrompt,
  buildCompanionSystemPrompt,
  NEUTRAL_DEFAULTS,
  rageRantPromptFromProfile,
  RANT_REPLY_LENGTH_SHORT_NOTE,
  REPLY_LENGTH_PROMPTS,
  type CompanionProfile,
} from "./persona";

function promptFor(reply_length?: CompanionProfile["reply_length"]): string {
  return buildCompanionSystemPrompt({ ...NEUTRAL_DEFAULTS, reply_length });
}

describe("reply-length: buildCompanionSystemPrompt", () => {
  it("adds the short block for 'short' — at the very end", () => {
    const p = promptFor("short");
    expect(p.endsWith(REPLY_LENGTH_PROMPTS.short)).toBe(true);
    expect(p).not.toContain(REPLY_LENGTH_PROMPTS.long);
  });

  it("adds the long block for 'long' — at the very end", () => {
    const p = promptFor("long");
    expect(p.endsWith(REPLY_LENGTH_PROMPTS.long)).toBe(true);
    expect(p).not.toContain(REPLY_LENGTH_PROMPTS.short);
  });

  it("adds nothing for 'medium' or unset — prompts byte-identical", () => {
    expect(promptFor("medium")).not.toContain("REPLY LENGTH");
    expect(promptFor(undefined)).toBe(promptFor("medium"));
  });

  it("applies on top of kid-safe profiles without altering clamps", () => {
    const p = buildCompanionSystemPrompt({
      ...NEUTRAL_DEFAULTS,
      character_type: "kid",
      profanity_level: "unhinged",
      reply_length: "short",
    });
    expect(p.endsWith(REPLY_LENGTH_PROMPTS.short)).toBe(true);
    expect(p).not.toContain("FULLY UNHINGED");
  });
});

describe("reply-length: applyReplyLengthPreference finalizer", () => {
  it("is idempotent — re-finalizing moves the block to the end without duplicating", () => {
    const once = applyReplyLengthPreference("BASE", { reply_length: "short" });
    const twice = applyReplyLengthPreference(once + "\nADDENDUM", { reply_length: "short" });
    expect(twice.match(/REPLY LENGTH \(driver preference\)/g)?.length).toBe(1);
    expect(twice.endsWith(REPLY_LENGTH_PROMPTS.short)).toBe(true);
    expect(twice).toContain("ADDENDUM");
  });

  it("no-ops for medium/unset/null profile", () => {
    expect(applyReplyLengthPreference("BASE", { reply_length: "medium" })).toBe("BASE");
    expect(applyReplyLengthPreference("BASE", null)).toBe("BASE");
  });
});

describe("reply-length: badDaySystemPrompt paths", () => {
  it("non-Karen path: preference lands AFTER the bad-day addendum's own length wording", () => {
    const profile: CompanionProfile = { ...NEUTRAL_DEFAULTS, character_type: "zen", reply_length: "long" };
    const p = badDaySystemPrompt(undefined, profile, null);
    expect(p).toContain("BAD DAY MODE");
    expect(p.endsWith(REPLY_LENGTH_PROMPTS.long)).toBe(true);
    expect(p.match(/REPLY LENGTH \(driver preference\)/g)?.length).toBe(1);
  });

  it("Karen KISS-ASS path honors the preference despite skipping the standard builder", () => {
    const profile: CompanionProfile = { ...NEUTRAL_DEFAULTS, character_type: "karen", reply_length: "short" };
    const p = badDaySystemPrompt("ctx", profile, null);
    expect(p.endsWith(REPLY_LENGTH_PROMPTS.short)).toBe(true);
  });

  it("Karen path with medium/unset adds no block", () => {
    const profile: CompanionProfile = { ...NEUTRAL_DEFAULTS, character_type: "karen" };
    expect(badDaySystemPrompt("ctx", profile, null)).not.toContain("REPLY LENGTH");
  });
});

describe("reply-length: rant policy", () => {
  it("'short' replaces the one-liner block with the rant-calibrated short note", () => {
    const profile: CompanionProfile = { ...NEUTRAL_DEFAULTS, reply_length: "short" };
    const p = rageRantPromptFromProfile(profile);
    expect(p).toContain("RAGE RANT MODE");
    expect(p).not.toContain(REPLY_LENGTH_PROMPTS.short);
    expect(p.endsWith(RANT_REPLY_LENGTH_SHORT_NOTE)).toBe(true);
  });

  it("'long' and 'medium' leave the rant's own long-form target untouched", () => {
    for (const reply_length of ["long", "medium"] as const) {
      const p = rageRantPromptFromProfile({ ...NEUTRAL_DEFAULTS, reply_length });
      expect(p).toContain("150–200 words");
      expect(p).not.toContain(RANT_REPLY_LENGTH_SHORT_NOTE);
    }
  });

  it("bad-day non-Karen rant also honors 'short'", () => {
    const profile: CompanionProfile = { ...NEUTRAL_DEFAULTS, character_type: "zen", reply_length: "short" };
    const p = rageRantPromptFromProfile(profile, undefined, null, null, true);
    expect(p).toContain("PROTECTIVE ALLY");
    expect(p).not.toContain(REPLY_LENGTH_PROMPTS.short);
    expect(p.endsWith(RANT_REPLY_LENGTH_SHORT_NOTE)).toBe(true);
  });
});
