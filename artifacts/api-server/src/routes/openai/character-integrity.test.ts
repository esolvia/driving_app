/**
 * Character integrity tests — verifies that:
 *  - The CHARACTER INTEGRITY block is injected for every non-Karen character type
 *  - Karen does NOT receive the CHARACTER INTEGRITY block
 *  - new_york cultural voice produces a prompt containing the New York modifier
 *  - culturalVoiceModifier returns non-null for every CulturalVoice value
 *    the wizard can persist (except 'american', which is the default — no modifier needed)
 *  - zen and motivator system prompts never instruct the AI to insult the driver
 *  - All character types produce clearly divergent opening text (no character collapses into Karen)
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from 'vitest';
import {
  buildCompanionSystemPrompt,
  culturalVoiceModifier,
  VALID_CHARACTER_TYPES,
  type CompanionProfile,
} from './persona';
import { loadMobileCulturalVoices } from './cultural-voices-helper';

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Minimal profile factory — only override what the test cares about. */
function profile(overrides: Partial<CompanionProfile>): CompanionProfile {
  return {
    character_type: 'karen',
    cultural_voice: 'american',
    sex: 'female',
    age_bracket: 'middle',
    personality_dial: 50,
    tone_dial: 50,
    profanity_level: 'medium',
    sexual_content_level: 'none',
    frequency_dial: 75,
    companion_name: 'Test',
    ...overrides,
  };
}

/**
 * CulturalVoice values the wizard can actually save — derived from the
 * CulturalVoice union in WizardContext.tsx (parsed from source, so it can
 * never drift from what the mobile app offers).  'american' is intentionally
 * excluded: it is the default voice and the code skips the modifier call for
 * it, so there is no modifier to test.
 */
const NON_AMERICAN_CULTURAL_VOICES = loadMobileCulturalVoices().filter(
  (v) => v !== 'american',
);

// ── CHARACTER INTEGRITY block injection ──────────────────────────────────────

describe('buildCompanionSystemPrompt — CHARACTER INTEGRITY block', () => {
  const nonKarenTypes = VALID_CHARACTER_TYPES.filter((t) => t !== 'karen');

  for (const charType of nonKarenTypes) {
    it(`injects CHARACTER INTEGRITY block for '${charType}'`, () => {
      const p = buildCompanionSystemPrompt(profile({ character_type: charType }));
      expect(p).toContain('CHARACTER INTEGRITY');
    });
  }

  it('does NOT inject CHARACTER INTEGRITY for karen', () => {
    const p = buildCompanionSystemPrompt(profile({ character_type: 'karen' }));
    expect(p).not.toContain('CHARACTER INTEGRITY');
  });

  it('CHARACTER INTEGRITY block instructs actor to reinterpret Karen-voiced events', () => {
    const p = buildCompanionSystemPrompt(profile({ character_type: 'zen' }));
    // Must mention that event instructions were written for the default voice
    expect(p).toContain('roast');
    expect(p).toContain('explode');
    // And must tell the character to translate them through their own persona
    expect(p).toContain('translate every event into YOUR character');
  });
});

// ── Cultural voice modifier completeness ─────────────────────────────────────

describe('culturalVoiceModifier — non-null for every wizard-saveable voice', () => {
  for (const voice of NON_AMERICAN_CULTURAL_VOICES) {
    it(`returns non-null for '${voice}'`, () => {
      const result = culturalVoiceModifier(voice);
      expect(result).not.toBeNull();
      // Should be a non-empty string
      expect(typeof result).toBe('string');
      expect((result as string).length).toBeGreaterThan(20);
    });
  }
});

describe('buildCompanionSystemPrompt — new_york cultural voice', () => {
  it('includes the New York CULTURAL VOICE block', () => {
    const p = buildCompanionSystemPrompt(profile({ cultural_voice: 'new_york' }));
    expect(p).toContain('CULTURAL VOICE');
    expect(p.toLowerCase()).toContain('new york');
  });

  it('new_york prompt differs from american prompt (modifier was actually added)', () => {
    const nyPrompt = buildCompanionSystemPrompt(profile({ cultural_voice: 'new_york' }));
    const americanPrompt = buildCompanionSystemPrompt(profile({ cultural_voice: 'american' }));
    expect(nyPrompt).not.toBe(americanPrompt);
    expect(nyPrompt.length).toBeGreaterThan(americanPrompt.length);
  });
});

describe('buildCompanionSystemPrompt — southern_baptist cultural voice', () => {
  it('includes the Southern Baptist CULTURAL VOICE block (not the generic fallback)', () => {
    const p = buildCompanionSystemPrompt(profile({ cultural_voice: 'southern_baptist' }));
    expect(p).toContain('CULTURAL VOICE — Southern Baptist');
    // Must not fall back to the generic unknown-voice line
    expect(p).not.toContain('CULTURAL VOICE: Adapt your vocabulary');
  });

  it('southern_baptist prompt differs from american prompt (modifier was actually injected)', () => {
    const sbPrompt = buildCompanionSystemPrompt(profile({ cultural_voice: 'southern_baptist' }));
    const americanPrompt = buildCompanionSystemPrompt(profile({ cultural_voice: 'american' }));
    expect(sbPrompt).not.toBe(americanPrompt);
    expect(sbPrompt.length).toBeGreaterThan(americanPrompt.length);
  });
});

// ── zen: calm reframing, never a roast machine ───────────────────────────────

describe('buildCompanionSystemPrompt — zen never instructs insults at driver', () => {
  const zenPrompt = buildCompanionSystemPrompt(profile({ character_type: 'zen' }));

  it('zen base prompt describes calm / meditative character', () => {
    expect(zenPrompt.toLowerCase()).toMatch(/serene|calm|breath|meditat/);
  });

  it('zen base prompt does not instruct "roast them" at driver level', () => {
    // The CHARACTER INTEGRITY block quotes these words as examples of what to
    // REINTERPRET — they must appear only inside that block, not as live instructions.
    // Confirm the base zen character description itself never says to roast/mock.
    const baseEnd = zenPrompt.indexOf('CHARACTER INTEGRITY');
    const characterDescription = baseEnd > 0 ? zenPrompt.slice(0, baseEnd) : zenPrompt;
    expect(characterDescription.toLowerCase()).not.toContain('roast');
    expect(characterDescription.toLowerCase()).not.toContain('mock mercilessly');
    expect(characterDescription.toLowerCase()).not.toContain('explode');
  });
});

// ── motivator: hype engine, never shames ─────────────────────────────────────

describe('buildCompanionSystemPrompt — motivator never instructs shaming at driver', () => {
  const motivatorPrompt = buildCompanionSystemPrompt(profile({ character_type: 'motivator' }));

  it('motivator base prompt contains uplifting / hype language', () => {
    expect(motivatorPrompt.toLowerCase()).toMatch(/unstoppable|hype|victory|fuel|build/);
  });

  it('motivator base prompt does not instruct roasting / mocking the driver', () => {
    const baseEnd = motivatorPrompt.indexOf('CHARACTER INTEGRITY');
    const characterDescription = baseEnd > 0 ? motivatorPrompt.slice(0, baseEnd) : motivatorPrompt;
    expect(characterDescription.toLowerCase()).not.toContain('roast');
    expect(characterDescription.toLowerCase()).not.toContain('mock mercilessly');
    expect(characterDescription.toLowerCase()).not.toContain('explode');
  });

  it('motivator anti-persona explicitly forbids mocking / shaming', () => {
    expect(motivatorPrompt.toLowerCase()).toContain('never mock');
  });
});

// ── reverend: spiritual framing, not Karen ───────────────────────────────────

describe('buildCompanionSystemPrompt — reverend uses spiritual framing', () => {
  const reverendPrompt = buildCompanionSystemPrompt(profile({ character_type: 'reverend' }));

  it('reverend prompt contains scripture / spiritual language', () => {
    expect(reverendPrompt.toLowerCase()).toMatch(/scripture|spiritual|sermon|pastoral|compassion/);
  });

  it('reverend prompt does not open with the Karen base text', () => {
    // Karen opens with 'You are "Road Rage"'
    expect(reverendPrompt).not.toContain('You are "Road Rage"');
  });
});

// ── Characters diverge — no two characters share the same opening ─────────────

describe('buildCompanionSystemPrompt — all character types produce divergent prompts', () => {
  const OPENING_CHARS = 80;
  const openings = VALID_CHARACTER_TYPES.map((ct) => ({
    type: ct,
    opening: buildCompanionSystemPrompt(profile({ character_type: ct })).slice(0, OPENING_CHARS),
  }));

  it('every character type has a unique opening', () => {
    const unique = new Set(openings.map((o) => o.opening));
    expect(unique.size).toBe(VALID_CHARACTER_TYPES.length);
  });

  it('no non-Karen character starts with the Karen base text', () => {
    const karenOpening = openings.find((o) => o.type === 'karen')!.opening;
    for (const { type, opening } of openings.filter((o) => o.type !== 'karen')) {
      expect(opening).not.toBe(karenOpening);
      expect(opening).not.toContain('Road Rage'),
        `${type} should not start with the Karen/Road Rage base`;
    }
  });

  it('zen and motivator opening texts clearly differ', () => {
    const zen = openings.find((o) => o.type === 'zen')!.opening;
    const motivator = openings.find((o) => o.type === 'motivator')!.opening;
    expect(zen).not.toBe(motivator);
  });

  it('zen and reverend opening texts clearly differ', () => {
    const zen = openings.find((o) => o.type === 'zen')!.opening;
    const reverend = openings.find((o) => o.type === 'reverend')!.opening;
    expect(zen).not.toBe(reverend);
  });
});
