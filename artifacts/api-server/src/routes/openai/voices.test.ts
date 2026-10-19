/**
 * Tests for the Murf Falcon 2 voice resolver (voices.ts).
 *
 * Casting rule under test:
 *   Every character has a quartet { whiteMale, whiteFemale, blackMale,
 *   blackFemale }. resolveCharacterVoiceId picks the slot from the profile:
 *     • cultural voice `african_american` → the Black pair
 *     • any other cultural voice          → the white pair
 *     • sex male → male voice; female / nonbinary / anything else → female
 *
 * Covers:
 *  - Every character × sex(male/female/nonbinary) × culturalVoice returns the
 *    correct quartet slot
 *  - nonbinary → female voice
 *  - african_american → the Black pair
 *  - unknown character → the karen quartet
 *  - legacy labels resolve to their mapped Murf voice; unknown label → default
 *  - all 14 character types are present in the quartet map
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import {
  CHARACTER_VOICE_QUARTETS,
  DEFAULT_VOICE,
  resolveVoiceId,
  resolveCharacterVoiceId,
  ACCENT_VOICE_PAIRS_BY_CULTURE,
  accentLocaleForVoiceId,
} from "./voices";

// ---------------------------------------------------------------------------
// Structural integrity — all 14 characters present
// ---------------------------------------------------------------------------

const REQUIRED_CHARACTERS = [
  "karen",
  "best_friend",
  "reverend",
  "comedian",
  "coach",
  "spouse",
  "enemy",
  "professor",
  "zen",
  "motivator",
  "tour_guide",
  "kid",
  "dragon",
  "bad_kid",
  "catladies",
  // Neutral default persona — the fallback quartet for unknown characters.
  "buddy",
] as const;

describe("CHARACTER_VOICE_QUARTETS — structural integrity", () => {
  it("contains a quartet for all 14 required character types", () => {
    for (const character of REQUIRED_CHARACTERS) {
      expect(
        CHARACTER_VOICE_QUARTETS[character],
        `Missing quartet for character: ${character}`,
      ).toBeDefined();
    }
  });

  it("has no extra character types beyond the 14 required ones", () => {
    expect(Object.keys(CHARACTER_VOICE_QUARTETS).sort()).toEqual(
      [...REQUIRED_CHARACTERS].sort(),
    );
  });

  it("every quartet has all four non-empty slots", () => {
    for (const [character, quartet] of Object.entries(CHARACTER_VOICE_QUARTETS)) {
      for (const slot of ["whiteMale", "whiteFemale", "blackMale", "blackFemale"] as const) {
        const id = quartet[slot];
        expect(id, `${character}.${slot} must be a non-empty string`).toBeTruthy();
        expect(typeof id).toBe("string");
      }
    }
  });
});

// ---------------------------------------------------------------------------
// resolveCharacterVoiceId — every character × sex × culturalVoice
// ---------------------------------------------------------------------------

describe("resolveCharacterVoiceId — quartet slot selection", () => {
  for (const character of REQUIRED_CHARACTERS) {
    const quartet = CHARACTER_VOICE_QUARTETS[character]!;

    describe(`character: ${character}`, () => {
      it("male + non-AA cultural voice → whiteMale", () => {
        expect(resolveCharacterVoiceId(character, "male", "southern")).toBe(
          quartet.whiteMale,
        );
      });

      it("female + non-AA cultural voice → whiteFemale", () => {
        expect(resolveCharacterVoiceId(character, "female", "southern")).toBe(
          quartet.whiteFemale,
        );
      });

      it("nonbinary + non-AA cultural voice → whiteFemale (nonbinary uses female)", () => {
        expect(resolveCharacterVoiceId(character, "nonbinary", "southern")).toBe(
          quartet.whiteFemale,
        );
      });

      it("male + african_american → blackMale", () => {
        expect(
          resolveCharacterVoiceId(character, "male", "african_american"),
        ).toBe(quartet.blackMale);
      });

      it("female + african_american → blackFemale", () => {
        expect(
          resolveCharacterVoiceId(character, "female", "african_american"),
        ).toBe(quartet.blackFemale);
      });

      it("nonbinary + african_american → blackFemale (nonbinary uses female)", () => {
        expect(
          resolveCharacterVoiceId(character, "nonbinary", "african_american"),
        ).toBe(quartet.blackFemale);
      });

      it("no cultural voice defaults to the white pair", () => {
        expect(resolveCharacterVoiceId(character, "male")).toBe(quartet.whiteMale);
        expect(resolveCharacterVoiceId(character, "female")).toBe(
          quartet.whiteFemale,
        );
      });
    });
  }
});

// ---------------------------------------------------------------------------
// resolveCharacterVoiceId — sex handling edge cases
// ---------------------------------------------------------------------------

describe("resolveCharacterVoiceId — sex handling", () => {
  it("an unknown sex value falls back to the female voice", () => {
    const q = CHARACTER_VOICE_QUARTETS.professor!;
    expect(resolveCharacterVoiceId("professor", "robot", "southern")).toBe(
      q.whiteFemale,
    );
    expect(resolveCharacterVoiceId("professor", "robot", "african_american")).toBe(
      q.blackFemale,
    );
  });

  it("only the exact string 'male' selects the male voice", () => {
    const q = CHARACTER_VOICE_QUARTETS.coach!;
    expect(resolveCharacterVoiceId("coach", "male")).toBe(q.whiteMale);
    expect(resolveCharacterVoiceId("coach", "Male")).toBe(q.whiteFemale);
  });
});

// ---------------------------------------------------------------------------
// resolveCharacterVoiceId — unknown character falls back to the neutral buddy
// quartet (never Karen)
// ---------------------------------------------------------------------------

describe("resolveCharacterVoiceId — unknown character fallback", () => {
  const buddy = CHARACTER_VOICE_QUARTETS.buddy!;
  const karen = CHARACTER_VOICE_QUARTETS.karen!;

  it("does not throw for an unknown character type", () => {
    expect(() => resolveCharacterVoiceId("alien", "male")).not.toThrow();
  });

  it("unknown character + male → buddy whiteMale", () => {
    expect(resolveCharacterVoiceId("alien", "male", "southern")).toBe(
      buddy.whiteMale,
    );
  });

  it("unknown character + female → buddy whiteFemale (never Karen's)", () => {
    const voice = resolveCharacterVoiceId("alien", "female", "southern");
    expect(voice).toBe(buddy.whiteFemale);
    expect(voice).not.toBe(karen.whiteFemale);
  });

  it("unknown character + african_american female → buddy blackFemale", () => {
    expect(
      resolveCharacterVoiceId("alien", "female", "african_american"),
    ).toBe(buddy.blackFemale);
  });

  it("the neutral buddy profile never resolves to Karen's voices", () => {
    expect(resolveCharacterVoiceId("buddy", "female")).not.toBe(karen.whiteFemale);
    expect(resolveCharacterVoiceId("buddy", "male")).not.toBe(karen.whiteMale);
  });
});

// ---------------------------------------------------------------------------
// Distinctness — characters sound different from one another
// ---------------------------------------------------------------------------

describe("resolveCharacterVoiceId — characters are distinguishable", () => {
  it("professor:male and reverend:male use different white male voices", () => {
    expect(resolveCharacterVoiceId("professor", "male")).not.toBe(
      resolveCharacterVoiceId("reverend", "male"),
    );
  });

  it("karen:female and best_friend:female use different white female voices", () => {
    expect(resolveCharacterVoiceId("karen", "female")).not.toBe(
      resolveCharacterVoiceId("best_friend", "female"),
    );
  });
});

// ---------------------------------------------------------------------------
// Legacy label resolution
// ---------------------------------------------------------------------------

describe("resolveVoiceId — unauthenticated default", () => {
  it("returns the single default voice regardless of any legacy label", () => {
    for (const label of ["coral", "shimmer", "sage", "alloy"]) {
      expect(resolveVoiceId(label)).toBe(DEFAULT_VOICE);
    }
  });

  it("returns the default for an undefined label", () => {
    expect(resolveVoiceId(undefined)).toBe(DEFAULT_VOICE);
    expect(resolveVoiceId()).toBe(DEFAULT_VOICE);
  });

  it("returns the default for an unknown label", () => {
    expect(resolveVoiceId("nonexistent-voice")).toBe(DEFAULT_VOICE);
  });

  it("the default voice is a non-empty string", () => {
    expect(DEFAULT_VOICE).toBeTruthy();
    expect(typeof DEFAULT_VOICE).toBe("string");
  });
});

// ---------------------------------------------------------------------------
// Native (non-English) voice routing
// ---------------------------------------------------------------------------

import {
  NATIVE_VOICE_PAIRS_BY_LANGUAGE,
  resolveNativeVoiceId,
} from "./voices";

const NATIVE_LANGUAGES = [
  "es", "fr", "de", "it", "pt", "zh", "ja", "ko", "hi", "nl",
] as const;

describe("NATIVE_VOICE_PAIRS_BY_LANGUAGE — structural integrity", () => {
  it("covers every Murf-supported speak language with a male and female voice", () => {
    for (const lang of NATIVE_LANGUAGES) {
      const pair = NATIVE_VOICE_PAIRS_BY_LANGUAGE[lang];
      expect(pair, `Missing native pair for language: ${lang}`).toBeDefined();
      expect(pair!.male).toBeTruthy();
      expect(pair!.female).toBeTruthy();
      expect(pair!.male).not.toBe(pair!.female);
    }
  });

  it("does NOT cover Arabic (no Murf native voices) — best-effort path applies", () => {
    expect(NATIVE_VOICE_PAIRS_BY_LANGUAGE.ar).toBeUndefined();
  });

  it("uses locale-prefixed Murf voice ids matching the language", () => {
    const prefixByLang: Record<string, string> = {
      es: "es-", fr: "fr-", de: "de-", it: "it-", pt: "pt-",
      zh: "zh-", ja: "ja-", ko: "ko-", hi: "hi-", nl: "nl-",
    };
    for (const lang of NATIVE_LANGUAGES) {
      const pair = NATIVE_VOICE_PAIRS_BY_LANGUAGE[lang]!;
      expect(pair.male.startsWith(prefixByLang[lang]!)).toBe(true);
      expect(pair.female.startsWith(prefixByLang[lang]!)).toBe(true);
    }
  });
});

describe("resolveNativeVoiceId — register-preserving swap", () => {
  it("maps every character's male voices to the language's male native voice", () => {
    for (const lang of NATIVE_LANGUAGES) {
      const pair = NATIVE_VOICE_PAIRS_BY_LANGUAGE[lang]!;
      for (const quartet of Object.values(CHARACTER_VOICE_QUARTETS)) {
        expect(resolveNativeVoiceId(lang, quartet.whiteMale)).toBe(pair.male);
        expect(resolveNativeVoiceId(lang, quartet.blackMale)).toBe(pair.male);
      }
    }
  });

  it("maps every character's female voices to the language's female native voice", () => {
    for (const lang of NATIVE_LANGUAGES) {
      const pair = NATIVE_VOICE_PAIRS_BY_LANGUAGE[lang]!;
      for (const quartet of Object.values(CHARACTER_VOICE_QUARTETS)) {
        // whiteFemale can collide with a male id in another quartet only if
        // Murf casting reused a voice across registers — guard that too.
        expect(resolveNativeVoiceId(lang, quartet.whiteFemale)).toBe(pair.female);
        expect(resolveNativeVoiceId(lang, quartet.blackFemale)).toBe(pair.female);
      }
    }
  });

  it("maps the unauthenticated default voice (female register) to the female native voice", () => {
    expect(resolveNativeVoiceId("es", DEFAULT_VOICE)).toBe(
      NATIVE_VOICE_PAIRS_BY_LANGUAGE.es!.female,
    );
  });

  it("returns undefined for languages without native coverage", () => {
    expect(resolveNativeVoiceId("ar", "Natalie")).toBeUndefined();
    expect(resolveNativeVoiceId("xx", "Maverick")).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Accent voice pairs — cultural voices with real Murf accent coverage
// ---------------------------------------------------------------------------

describe("resolveCharacterVoiceId — british accent pair", () => {
  it("british male → en-UK male voice regardless of character", () => {
    for (const character of [...REQUIRED_CHARACTERS, "alien"]) {
      expect(resolveCharacterVoiceId(character, "male", "british")).toBe(
        ACCENT_VOICE_PAIRS_BY_CULTURE.british!.male,
      );
    }
  });

  it("british female/nonbinary → en-UK female voice", () => {
    expect(resolveCharacterVoiceId("karen", "female", "british")).toBe(
      ACCENT_VOICE_PAIRS_BY_CULTURE.british!.female,
    );
    expect(resolveCharacterVoiceId("comedian", "nonbinary", "british")).toBe(
      ACCENT_VOICE_PAIRS_BY_CULTURE.british!.female,
    );
  });

  it("accent voice ids are Falcon-verified en-UK ids", () => {
    expect(ACCENT_VOICE_PAIRS_BY_CULTURE.british).toEqual({
      male: "en-UK-theo",
      female: "en-UK-ruby",
    });
  });

  it("british + non-English speak language still resolves the correct native register", () => {
    // A British male driver switching to Spanish must get the male Spanish voice.
    expect(resolveNativeVoiceId("es", "en-UK-theo")).toBe("es-MX-carlos");
    expect(resolveNativeVoiceId("es", "en-UK-ruby")).toBe("es-MX-valeria");
  });
});

describe("accentLocaleForVoiceId", () => {
  it("returns the accent locale for prefixed en voices", () => {
    expect(accentLocaleForVoiceId("en-UK-theo")).toBe("en-UK");
    expect(accentLocaleForVoiceId("en-SCOTT-rory")).toBe("en-SCOTT");
  });

  it("returns undefined for plain en-US quartet names and native voices", () => {
    expect(accentLocaleForVoiceId("Judith")).toBeUndefined();
    expect(accentLocaleForVoiceId("Maverick")).toBeUndefined();
    expect(accentLocaleForVoiceId("es-MX-carlos")).toBeUndefined();
  });
});
