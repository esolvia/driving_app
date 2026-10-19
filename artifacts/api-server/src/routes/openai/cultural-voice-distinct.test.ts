/**
 * Confirms each cultural voice modifier is distinct.
 *
 * Verifies that:
 *  - all 7 expected cultural voice keys exist in CULTURAL_VOICE_MODIFIERS
 *  - each key returns a non-null, non-empty string from culturalVoiceModifier()
 *  - no two cultural voices share the same paragraph verbatim
 *  - an unknown cultural voice returns null (not a crash)
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import {
  culturalVoiceModifier,
  CULTURAL_VOICE_MODIFIERS,
} from "./persona";

// The 7 cultural voices from the companion design spec. Note the map key is
// `new_york` (matches the mobile CulturalVoice union), not `new_yorker`.
const EXPECTED_VOICES = [
  "african_american",
  "latino",
  "southern",
  "new_york",
  "british",
  "southern_baptist",
  "canadian",
] as const;

describe("culturalVoiceModifier – coverage of all 7 voices", () => {
  it("the modifier map contains exactly the 7 expected keys", () => {
    expect(Object.keys(CULTURAL_VOICE_MODIFIERS).sort()).toEqual(
      [...EXPECTED_VOICES].sort(),
    );
  });

  it.each(EXPECTED_VOICES)(
    "%s returns a non-null, non-empty string",
    (voice) => {
      const modifier = culturalVoiceModifier(voice);
      expect(modifier).not.toBeNull();
      expect(typeof modifier).toBe("string");
      expect((modifier as string).trim().length).toBeGreaterThan(0);
    },
  );

  it.each(EXPECTED_VOICES)(
    "%s modifier names its own voice in the CULTURAL VOICE header",
    (voice) => {
      const modifier = culturalVoiceModifier(voice) as string;
      expect(modifier.startsWith("CULTURAL VOICE")).toBe(true);
    },
  );
});

describe("culturalVoiceModifier – distinctness", () => {
  it("no two cultural voices share the same paragraph verbatim", () => {
    const paragraphs = EXPECTED_VOICES.map(
      (voice) => culturalVoiceModifier(voice) as string,
    );
    const unique = new Set(paragraphs);
    expect(unique.size).toBe(EXPECTED_VOICES.length);
  });

  it("no two cultural voices share the same paragraph even after trimming/case-folding", () => {
    const normalized = EXPECTED_VOICES.map((voice) =>
      (culturalVoiceModifier(voice) as string).trim().toLowerCase(),
    );
    expect(new Set(normalized).size).toBe(EXPECTED_VOICES.length);
  });
});

describe("culturalVoiceModifier – unknown voices", () => {
  it.each(["martian", "new_yorker", "", "AFRICAN_AMERICAN"])(
    "unknown voice %j returns null without crashing",
    (voice) => {
      expect(culturalVoiceModifier(voice)).toBeNull();
    },
  );

  it("'american' (the default, no-modifier voice) returns null", () => {
    expect(culturalVoiceModifier("american")).toBeNull();
  });
});
