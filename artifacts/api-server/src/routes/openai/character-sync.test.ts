/**
 * Character-sync tests — fail loudly when a new companion character is added
 * to the mobile CharacterType union without matching server support.
 *
 * Single source of truth: the CHARACTER_TYPES runtime const in
 * @workspace/character-types (which the mobile CharacterType union in
 * WizardContext.tsx is derived from), imported directly by
 * character-types-helper.ts — same pattern as cultural-voices-helper.ts.
 *
 * Server surface that must cover every mobile character:
 *  - the hand-maintained characterBase persona builders (reached via
 *    buildCompanionSystemPrompt) — a character missing from the switch
 *    silently falls back to the generic Karen prompt.
 *
 * Validation and kid-safe lists are shared directly from character-types. The
 * remaining failure mode is a new shared character without a persona builder,
 * which would silently get a fallback/generic persona with no test failure.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from 'vitest';
import {
  loadMobileCharacterTypes,
  loadMobileKidSafeCharacters,
  loadMobileNoSpiceCharacters,
} from './character-types-helper';
import {
  VALID_CHARACTER_TYPES,
  KID_SAFE_CHARACTER_TYPES,
  KAREN_DEFAULTS,
  buildCompanionSystemPrompt,
  type CompanionProfile,
} from './persona';

const mobileCharacters = loadMobileCharacterTypes();
const nonKarenCharacters = mobileCharacters.filter((c) => c !== 'karen');

function profileFor(characterType: string): CompanionProfile {
  return { ...KAREN_DEFAULTS, character_type: characterType };
}

// Prompt an unknown character type produces — i.e. the silent Karen fallback
// from characterBase's default switch branch. Any real character whose prompt
// equals this one is NOT actually implemented on the server.
// (Use the karen prompt itself, minus karen's special-casing: an unknown type
// still gets the CHARACTER INTEGRITY addendum, so compare against another
// unknown type to isolate the fallback base.)
const unknownTypePrompt = buildCompanionSystemPrompt(
  profileFor('__definitely_not_a_real_character__'),
);

describe('mobile CharacterType union parsing', () => {
  it('parses a sane union that includes the default character', () => {
    expect(mobileCharacters).toContain('karen');
    expect(mobileCharacters.length).toBeGreaterThanOrEqual(8);
    // No duplicates
    expect(new Set(mobileCharacters).size).toBe(mobileCharacters.length);
  });
});

describe('VALID_CHARACTER_TYPES covers every mobile character', () => {
  for (const character of mobileCharacters) {
    it(`includes '${character}'`, () => {
      expect(
        VALID_CHARACTER_TYPES as readonly string[],
        `Mobile character '${character}' is missing from VALID_CHARACTER_TYPES ` +
        `(persona.ts) — server-side validation would reject or misroute it. ` +
        `Add it to the list and give it a persona builder in characterBase().`,
      ).toContain(character);
    });
  }

  it('has no server-only characters the mobile app cannot select', () => {
    // Unlike cultural voices, an extra server character is dead code the
    // mobile app can never reach — flag it so the lists stay identical.
    const extras = (VALID_CHARACTER_TYPES as readonly string[]).filter(
      (c) => !mobileCharacters.includes(c),
    );
    expect(
      extras,
      `Server VALID_CHARACTER_TYPES contains characters missing from the ` +
      `mobile CharacterType union: ${extras.join(', ')} — add them to ` +
      `WizardContext.tsx or remove them from the server.`,
    ).toEqual([]);
  });
});

describe('persona builders cover every mobile character', () => {
  for (const character of nonKarenCharacters) {
    it(`'${character}' gets a real persona, not the Karen fallback`, () => {
      const prompt = buildCompanionSystemPrompt(profileFor(character));
      expect(prompt.length).toBeGreaterThan(200);
      expect(
        prompt,
        `Character '${character}' produced the same prompt as an unknown ` +
        `character type — characterBase() in persona.ts is silently falling ` +
        `back to the generic Karen prompt. Add a persona builder case for it.`,
      ).not.toBe(unknownTypePrompt);
    });
  }

  it("'karen' builds the default persona", () => {
    const prompt = buildCompanionSystemPrompt(profileFor('karen'));
    expect(prompt.length).toBeGreaterThan(200);
  });
});

describe('kid-safe list stays within the known character set', () => {
  it('every kid-safe character is a real mobile character', () => {
    for (const character of KID_SAFE_CHARACTER_TYPES) {
      expect(
        mobileCharacters,
        `KID_SAFE_CHARACTER_TYPES contains '${character}' which is not in ` +
        `the mobile CharacterType union — the safety clamp would never apply.`,
      ).toContain(character);
    }
  });
});

describe('mobile and server kid-safe lists stay in sync', () => {
  const mobileKidSafe = loadMobileKidSafeCharacters();
  const mobileNoSpice = loadMobileNoSpiceCharacters();

  it('mobile KID_SAFE_CHARACTERS parses to a sane, duplicate-free list', () => {
    expect(mobileKidSafe.length).toBeGreaterThan(0);
    expect(new Set(mobileKidSafe).size).toBe(mobileKidSafe.length);
    for (const character of mobileKidSafe) {
      expect(
        mobileCharacters,
        `Mobile KID_SAFE_CHARACTERS contains '${character}' which is not in ` +
        `the CharacterType union.`,
      ).toContain(character);
    }
  });

  it('server KID_SAFE_CHARACTER_TYPES matches mobile KID_SAFE_CHARACTERS exactly', () => {
    const missingOnServer = mobileKidSafe.filter(
      (c) => !(KID_SAFE_CHARACTER_TYPES as readonly string[]).includes(c),
    );
    expect(
      missingOnServer,
      `Mobile kid-safe characters missing from server ` +
      `KID_SAFE_CHARACTER_TYPES (persona.ts): ${missingOnServer.join(', ')} — ` +
      `the server would fail to clamp their profanity/spice levels.`,
    ).toEqual([]);

    const missingOnMobile = (KID_SAFE_CHARACTER_TYPES as readonly string[]).filter(
      (c) => !mobileKidSafe.includes(c),
    );
    expect(
      missingOnMobile,
      `Server KID_SAFE_CHARACTER_TYPES contains characters missing from the ` +
      `mobile KID_SAFE_CHARACTERS list (WizardContext.tsx): ` +
      `${missingOnMobile.join(', ')} — the wizard would show profanity/` +
      `sexual-content pages to a kids' companion.`,
    ).toEqual([]);
  });

  it('mobile NO_SPICE_CHARACTERS is a superset of KID_SAFE_CHARACTERS', () => {
    const missing = mobileKidSafe.filter((c) => !mobileNoSpice.includes(c));
    expect(
      missing,
      `Kid-safe characters missing from NO_SPICE_CHARACTERS ` +
      `(WizardContext.tsx): ${missing.join(', ')} — the wizard would show ` +
      `profanity/sexual-content pages to a kids' companion.`,
    ).toEqual([]);
  });

  it('every no-spice character is a real mobile character', () => {
    for (const character of mobileNoSpice) {
      expect(
        mobileCharacters,
        `NO_SPICE_CHARACTERS contains '${character}' which is not in the ` +
        `CharacterType union — the spice-page skip would never apply.`,
      ).toContain(character);
    }
  });
});
