/**
 * Voice-sync tests — fail loudly when a new wizard cultural voice is added
 * to the mobile CulturalVoice union without matching server support.
 *
 * Single source of truth: the runtime CULTURAL_VOICES const in
 * @workspace/cultural-voices, which the mobile CulturalVoice union derives
 * from (imported directly via cultural-voices-helper.ts).
 *
 * Server surfaces that must cover every mobile voice:
 *  - CULTURAL_VOICE_MODIFIERS in persona.ts (every non-'american' voice —
 *    'american' is the default and intentionally has no modifier)
 *  - NAMES in companion.ts (name suggestions, for every sex bucket)
 *
 * Note: the server maps MAY contain extra voices the mobile app doesn't
 * expose yet (e.g. 'canadian' in the modifier map) — that's harmless.
 * The failure mode this guards against is a mobile voice missing on the
 * server, which would silently get the generic fallback prompt and
 * fallback names.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from 'vitest';
import { loadMobileCulturalVoices } from './cultural-voices-helper';
import { CULTURAL_VOICE_MODIFIERS, culturalVoiceModifier } from './persona';
import { NAMES } from '../companion';

const mobileVoices = loadMobileCulturalVoices();
const nonAmericanVoices = mobileVoices.filter((v) => v !== 'american');

describe('mobile CulturalVoice union parsing', () => {
  it('parses a sane union that includes the default voice', () => {
    expect(mobileVoices).toContain('american');
    expect(nonAmericanVoices.length).toBeGreaterThanOrEqual(6);
    // No duplicates
    expect(new Set(mobileVoices).size).toBe(mobileVoices.length);
  });
});

describe('culturalVoiceModifier covers every mobile voice', () => {
  for (const voice of nonAmericanVoices) {
    it(`has a modifier for '${voice}'`, () => {
      expect(
        CULTURAL_VOICE_MODIFIERS[voice],
        `Mobile voice '${voice}' has no entry in CULTURAL_VOICE_MODIFIERS ` +
        `(persona.ts) — it would silently get the generic fallback prompt. ` +
        `Add a modifier paragraph for it.`,
      ).toBeTypeOf('string');
      const result = culturalVoiceModifier(voice);
      expect(result).not.toBeNull();
      expect((result as string).length).toBeGreaterThan(20);
    });
  }

  it("'american' intentionally has no modifier (default voice)", () => {
    expect(culturalVoiceModifier('american')).toBeNull();
  });
});

describe('NAMES (name suggestions) covers every mobile voice', () => {
  const sexes = Object.keys(NAMES);

  it('has at least the expected sex buckets', () => {
    expect(sexes).toEqual(expect.arrayContaining(['female', 'male', 'nonbinary']));
  });

  for (const sex of Object.keys(NAMES)) {
    for (const voice of mobileVoices) {
      it(`NAMES['${sex}'] has suggestions for '${voice}'`, () => {
        const names = NAMES[sex]![voice];
        expect(
          names,
          `Mobile voice '${voice}' has no entry in NAMES['${sex}'] ` +
          `(companion.ts) — /api/companion/names would silently fall back ` +
          `to the 'american' list. Add name suggestions for it.`,
        ).toBeDefined();
        expect(Array.isArray(names)).toBe(true);
        expect(names!.length).toBeGreaterThanOrEqual(4);
      });
    }
  }
});
