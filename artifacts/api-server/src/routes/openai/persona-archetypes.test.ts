/**
 * Tests verifying that each companion archetype produces a distinct system
 * prompt containing its character-defining keywords.
 *
 * Covers all 8 archetypes: karen, best_friend, reverend, comedian, coach,
 * spouse, enemy, professor.
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import {
  buildCompanionSystemPrompt,
  KAREN_DEFAULTS,
  VALID_CHARACTER_TYPES,
  type CompanionProfile,
} from "./persona";

// ─── Helpers ─────────────────────────────────────────────────────────────────

function baseProfile(character_type: string): CompanionProfile {
  return {
    ...KAREN_DEFAULTS,
    character_type,
    companion_name: character_type,
  };
}

/** Collect the base prompt for every archetype at the same profanity level. */
function allBasePrompts(profanity_level: CompanionProfile['profanity_level'] = 'heavy') {
  return Object.fromEntries(
    VALID_CHARACTER_TYPES.map((type) => [
      type,
      buildCompanionSystemPrompt({ ...baseProfile(type), profanity_level }),
    ]),
  );
}

// ─── All 8 archetypes are covered by VALID_CHARACTER_TYPES ───────────────────

describe("VALID_CHARACTER_TYPES – all expected archetypes are registered", () => {
  const expected = [
    'karen',
    'best_friend',
    'reverend',
    'comedian',
    'coach',
    'spouse',
    'enemy',
    'professor',
    'zen',
    'motivator',
    'tour_guide',
    'kid',
    'dragon',
    'bad_kid',
    'catladies',
  ] as const;

  for (const type of expected) {
    it(`includes '${type}'`, () => {
      expect(VALID_CHARACTER_TYPES).toContain(type);
    });
  }

  it("has exactly 15 archetypes", () => {
    expect(VALID_CHARACTER_TYPES).toHaveLength(15);
  });
});

// ─── Character-defining keywords ─────────────────────────────────────────────

describe("buildCompanionSystemPrompt – each archetype contains its persona keywords", () => {
  /**
   * Keywords that must appear in an archetype's prompt.
   * Each entry is [archetype, [...required keywords (case-insensitive OR logic within sub-arrays)]].
   * An inner array means "at least one of these must match" (synonyms/alternatives).
   */
  const archetypeKeywords: Array<[string, Array<string | string[]>]> = [
    [
      'karen',
      [
        ['furious', 'contemptuous', 'contempt'],
        ['insults', 'mockery', 'mock'],
        ['navigator'],
      ],
    ],
    [
      'best_friend',
      [
        ['best friend', 'riding shotgun'],
        ['warm', 'warmth', 'friendship', 'affection'],
        ['gossip', 'solidarity', 'corner'],
      ],
    ],
    [
      'reverend',
      [
        ['scripture', 'sermon', 'spiritual', 'minister', 'preacher', 'pastor'],
        ['sermon', 'spiritual', 'scripture', 'parable'],
        ['compassionate', 'righteous', 'Lord'],
      ],
    ],
    [
      'comedian',
      [
        ['stand-up', 'comedian', 'comedy'],
        ['material', 'bit', 'punchline'],
        ['entertaining', 'absurd', 'funny', 'laughing'],
      ],
    ],
    [
      'coach',
      [
        ['coach', 'motivational', 'champion'],
        ['drill', 'practice', 'performance', 'potential'],
        ['critique', 'pushes', 'demanding', 'intensity'],
      ],
    ],
    [
      'spouse',
      [
        ['partner', 'long-term', 'relationship'],
        ['passive-aggressive', 'noting', 'record'],
        ['love', 'history', 'shorthand'],
      ],
    ],
    [
      'enemy',
      [
        ['nemesis', 'rival', 'antagonist'],
        ['oppose', 'push back', 'argues', 'argue'],
        ['proud', 'pride', 'reluctant'],
      ],
    ],
    [
      'professor',
      [
        ['academic', 'professor', 'documentary'],
        ['geography', 'historical', 'etymology'],
        ['precise', 'precision', 'intellectual'],
      ],
    ],
    [
      'zen',
      [
        ['meditation', 'zen', 'mindful', 'yoga'],
        ['breath', 'breathe', 'stillness'],
        ['calm', 'serene', 'peace'],
      ],
    ],
    [
      'motivator',
      [
        ['motivational speaker', 'hype', 'keynote'],
        ['unstoppable', 'victory', 'mission'],
        ['believe', 'belief', 'fire', 'energy'],
      ],
    ],
    [
      'tour_guide',
      [
        ['tour guide', 'road-trip', 'road trip'],
        ['fun fact', 'trivia', 'story', 'history'],
        ['scenic', 'detour', 'landmark', 'byway'],
      ],
    ],
    [
      'kid',
      [
        ['road buddy', 'kid', 'child'],
        ['i-spy', 'i spy', 'counting cars', 'game'],
        ['story', 'song', 'sing', 'adventure'],
      ],
    ],
    [
      'dragon',
      [
        ['dragon', 'blaze', 'rawr'],
        ['treasure', 'flying', 'snack', 'wings'],
        ['gentle giant', 'never', 'scary', 'kind'],
      ],
    ],
    [
      'bad_kid',
      [
        ['prankster', 'mischievous', 'mischief'],
        ['prank', 'joke', 'dare', 'trick'],
        ['safe', 'never', 'harmless', 'busted'],
      ],
    ],
  ];

  for (const [archetype, keywordGroups] of archetypeKeywords) {
    describe(`archetype: ${archetype}`, () => {
      const prompt = buildCompanionSystemPrompt(baseProfile(archetype));

      for (const group of keywordGroups) {
        const candidates = Array.isArray(group) ? group : [group];
        const label = candidates.join(' | ');

        it(`contains at least one of: "${label}"`, () => {
          const lower = prompt.toLowerCase();
          const found = candidates.some((kw) => lower.includes(kw.toLowerCase()));
          expect(found, `Expected prompt to contain one of [${label}]\n\nPrompt start:\n${prompt.slice(0, 400)}`).toBe(true);
        });
      }
    });
  }
});

// ─── No two archetypes share the same base paragraph ─────────────────────────

describe("buildCompanionSystemPrompt – no two archetypes share the same base paragraph", () => {
  it("every archetype produces a unique first paragraph", () => {
    const prompts = allBasePrompts();

    // Extract the first paragraph (up to the first double-newline or 500 chars)
    const firstParagraph = (text: string) => {
      const idx = text.indexOf('\n\n');
      return idx >= 0 ? text.slice(0, idx).trim() : text.slice(0, 500).trim();
    };

    const paragraphs = Object.entries(prompts).map(([type, prompt]) => ({
      type,
      paragraph: firstParagraph(prompt),
    }));

    for (let i = 0; i < paragraphs.length; i++) {
      for (let j = i + 1; j < paragraphs.length; j++) {
        const a = paragraphs[i]!;
        const b = paragraphs[j]!;
        expect(
          a.paragraph,
          `'${a.type}' and '${b.type}' share the same opening paragraph`,
        ).not.toBe(b.paragraph);
      }
    }
  });

  it("every archetype produces a unique full prompt (no routing collision)", () => {
    const prompts = allBasePrompts();
    const values = Object.values(prompts);
    const unique = new Set(values);
    expect(unique.size).toBe(values.length);
  });
});

// ─── characterBase routing — each type hits its own branch ───────────────────

describe("buildCompanionSystemPrompt – routing integrity", () => {
  it("karen prompt contains 'Road Rage' (validates default branch is hit)", () => {
    const prompt = buildCompanionSystemPrompt(baseProfile('karen'));
    expect(prompt).toContain('Road Rage');
  });

  it("non-karen archetypes do NOT start with the karen BASE preamble verbatim", () => {
    const karenOpening = 'You are "Road Rage", the navigator voice';
    const nonKaren = VALID_CHARACTER_TYPES.filter((t) => t !== 'karen');
    for (const type of nonKaren) {
      const prompt = buildCompanionSystemPrompt(baseProfile(type));
      expect(prompt, `'${type}' unexpectedly starts with Karen's opening line`).not.toContain(karenOpening);
    }
  });

  it("unknown character type falls back to the NEUTRAL persona, never Karen", () => {
    const prompt = buildCompanionSystemPrompt({
      ...baseProfile('unknown_type'),
      character_type: 'unknown_type',
    });
    expect(prompt).not.toContain('Road Rage');
    expect(prompt).toContain('competent, clear, and pleasant');
  });
});

// ─── Profanity level wiring per archetype ────────────────────────────────────

describe("buildCompanionSystemPrompt – profanity level is applied per archetype", () => {
  /**
   * The character-specific profanityBlock() only has entries at integer levels
   * 0, 1, 2, 3 (none/mild/heavy/unhinged). 'medium' maps to 1.5, which has no
   * explicit entry, so it falls back to level 2 (heavy) — intentional design.
   * We assert that the 4 truly distinct tiers each produce a unique prompt.
   */
  const DISTINCT_PROFANITY_LEVELS: CompanionProfile['profanity_level'][] = [
    'none', 'mild', 'heavy', 'unhinged',
  ];

  const testArchetypes = ['best_friend', 'reverend', 'comedian', 'coach', 'spouse', 'enemy', 'professor', 'zen', 'motivator'] as const;

  for (const type of testArchetypes) {
    it(`'${type}' produces a unique prompt for each distinct profanity tier (none/mild/heavy/unhinged)`, () => {
      const prompts = DISTINCT_PROFANITY_LEVELS.map((level) =>
        buildCompanionSystemPrompt({ ...baseProfile(type), profanity_level: level }),
      );
      const unique = new Set(prompts);
      expect(unique.size).toBe(DISTINCT_PROFANITY_LEVELS.length);
    });
  }

  it("'medium' profanity falls back to the 'heavy' block (no silent undefined)", () => {
    // medium maps to level 1.5; profanityBlock has no 1.5 key and falls back to level 2 (heavy).
    // This is intentional — assert the fallback is active rather than undefined/empty.
    for (const type of testArchetypes) {
      const mediumPrompt = buildCompanionSystemPrompt({ ...baseProfile(type), profanity_level: 'medium' });
      const heavyPrompt  = buildCompanionSystemPrompt({ ...baseProfile(type), profanity_level: 'heavy' });
      expect(mediumPrompt).toBe(heavyPrompt);
    }
  });
});

// ─── APP_CONTEXT is present in every archetype ───────────────────────────────

describe("buildCompanionSystemPrompt – APP_CONTEXT is injected for all archetypes", () => {
  const APP_CONTEXT_MARKER = "You NEVER ask the driver where they are";

  for (const type of VALID_CHARACTER_TYPES) {
    it(`'${type}' prompt contains APP_CONTEXT`, () => {
      const prompt = buildCompanionSystemPrompt(baseProfile(type));
      expect(prompt).toContain(APP_CONTEXT_MARKER);
    });
  }
});
