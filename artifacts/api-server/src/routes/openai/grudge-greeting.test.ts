/**
 * Tests confirming that Rager references the grudge level in her opening line
 * when the driver returns to the app angry ("Rager Remembers" — grudge path).
 *
 * All assertions run against pure functions — no live OpenAI connection or HTTP
 * server required.
 *
 * Covers:
 *  - selectQuipPrompts("greeting", …, grudgeLevel > 0) → sysPrompt carries GRUDGE_NOTE
 *  - selectQuipPrompts("greeting", …, grudgeLevel = 0) → no grudge context injected
 *  - grudge level drives a materially different greeting prompt (levels 1–5 each
 *    produce a distinct note so Rager escalates with accumulated history)
 *  - bad day mode suppresses grudge even on the greeting event (no cross-contamination)
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";
import { selectQuipPrompts } from "./quipPrompts";
import { GRUDGE_NOTES, GRUDGE_NOTES_TEST_STRINGS } from "./persona";

// ── helpers ─────────────────────────────────────────────────────────────────

/** True when the system prompt contains any fragment from GRUDGE_NOTES. */
function containsGrudgeText(s: string): boolean {
  return GRUDGE_NOTES_TEST_STRINGS.some((fragment) => s.includes(fragment));
}

// ── grudge > 0: greeting system prompt must carry grudge context ─────────────

describe("greeting event — grudge context injected when grudgeLevel > 0", () => {
  it("grudgeLevel 1 → sysPrompt contains the level-1 grudge note", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2, undefined, 1);
    expect(containsGrudgeText(sysPrompt)).toBe(true);
    expect(sysPrompt).toContain("GRUDGE");
  });

  it("grudgeLevel 2 → sysPrompt contains the level-2 grudge note", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2, undefined, 2);
    expect(containsGrudgeText(sysPrompt)).toBe(true);
    expect(sysPrompt).toContain("GRUDGE");
  });

  it("grudgeLevel 3 → sysPrompt contains the level-3 grudge note", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2, undefined, 3);
    expect(containsGrudgeText(sysPrompt)).toBe(true);
    expect(sysPrompt).toContain("GRUDGE LEVEL 3");
  });

  it("grudgeLevel 4 → sysPrompt contains the level-4 grudge note (SEETHING)", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2, undefined, 4);
    expect(sysPrompt).toContain("SEETHING");
  });

  it("grudgeLevel 5 → sysPrompt contains the level-5 grudge note (FULL MELTDOWN)", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2, undefined, 5);
    expect(sysPrompt).toContain("FULL MELTDOWN");
  });
});

// ── grudge = 0: greeting system prompt must NOT add grudge context ────────────

describe("greeting event — no grudge context injected when grudgeLevel is 0", () => {
  it("grudgeLevel 0 → sysPrompt contains no GRUDGE text", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2, undefined, 0);
    expect(containsGrudgeText(sysPrompt)).toBe(false);
    expect(sysPrompt).not.toContain("GRUDGE");
  });

  it("grudgeLevel undefined → sysPrompt contains no GRUDGE text", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2, undefined, undefined);
    expect(containsGrudgeText(sysPrompt)).toBe(false);
    expect(sysPrompt).not.toContain("GRUDGE");
  });

  it("grudgeLevel 0 greeting prompt differs from grudgeLevel 5 greeting prompt", () => {
    const { sysPrompt: clean } = selectQuipPrompts("greeting", false, 2, undefined, 0);
    const { sysPrompt: max }   = selectQuipPrompts("greeting", false, 2, undefined, 5);
    expect(clean).not.toBe(max);
  });
});

// ── grudge escalation: each level produces a distinct greeting prompt ────────

describe("greeting event — grudge levels produce materially different prompts", () => {
  it("level 1 and level 5 greeting prompts are distinct (escalation is real)", () => {
    const { sysPrompt: low }  = selectQuipPrompts("greeting", false, 2, undefined, 1);
    const { sysPrompt: high } = selectQuipPrompts("greeting", false, 2, undefined, 5);
    expect(low).not.toBe(high);
  });

  it("all five grudge levels produce a unique greeting system prompt", () => {
    const prompts = [1, 2, 3, 4, 5].map(
      (g) => selectQuipPrompts("greeting", false, 2, undefined, g).sysPrompt,
    );
    const unique = new Set(prompts);
    expect(unique.size).toBe(5);
  });

  it("each grudge level's note text appears verbatim in the greeting sysPrompt", () => {
    for (const level of [1, 2, 3, 4, 5] as const) {
      const { sysPrompt } = selectQuipPrompts("greeting", false, 2, undefined, level);
      const expectedFragment = GRUDGE_NOTES[level]!.slice(0, 30);
      expect(sysPrompt).toContain(expectedFragment);
    }
  });
});

// ── event prompt: greeting always uses the standard greeting event prompt ────

describe("greeting event — event prompt is correct regardless of grudge level", () => {
  it("grudgeLevel 0 uses the standard greeting event prompt", () => {
    const { eventPrompt } = selectQuipPrompts("greeting", false, 2, undefined, 0);
    // Standard greeting prompt tells Rager to make the driver regret opening the app
    expect(eventPrompt.toLowerCase()).toContain("driver just opened");
  });

  it("grudgeLevel 5 still uses the standard greeting event prompt (grudge is in sysPrompt only)", () => {
    const { eventPrompt } = selectQuipPrompts("greeting", false, 2, undefined, 5);
    expect(eventPrompt.toLowerCase()).toContain("driver just opened");
  });

  it("grudge does not bleed into the event prompt itself", () => {
    for (const g of [1, 2, 3, 4, 5]) {
      const { eventPrompt } = selectQuipPrompts("greeting", false, 2, undefined, g);
      expect(eventPrompt).not.toContain("GRUDGE");
    }
  });
});

// ── bad day mode: grudge is suppressed on the greeting event ─────────────────

describe("greeting event — bad day mode suppresses grudge context", () => {
  it("badDayMode true + grudgeLevel 5 → no grudge text in greeting sysPrompt", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", true, 2, undefined, 5);
    expect(containsGrudgeText(sysPrompt)).toBe(false);
    expect(sysPrompt).not.toContain("GRUDGE");
  });

  it("badDayMode true greeting prompt still uses the bad-day sysPrompt", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", true, 2, undefined, 5);
    expect(sysPrompt).toContain("BAD DAY MODE — READ CAREFULLY");
  });

  it("badDayMode true + grudgeLevel 5 uses the bad-day greeting event prompt", () => {
    const { eventPrompt } = selectQuipPrompts("greeting", true, 2, undefined, 5);
    // Bad-day greeting welcomes the driver warmly
    expect(eventPrompt.toLowerCase()).toContain("bad day");
  });
});

// ── GenerateRageQuipBody schema: grudgeLevel forwarded correctly ──────────────

describe("GenerateRageQuipBody schema — grudgeLevel in greeting request body", () => {
  // Import the schema to confirm grudgeLevel is a valid, parseable field
  // on the body that the /openai/rage/quips handler actually receives.
  it("greeting body with grudgeLevel 3 parses correctly", async () => {
    const { GenerateRageQuipBody } = await import("@workspace/api-zod");
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
      grudgeLevel: 3,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.event).toBe("greeting");
      expect(result.data.grudgeLevel).toBe(3);
    }
  });

  it("greeting body with grudgeLevel 0 parses correctly and signals no history", async () => {
    const { GenerateRageQuipBody } = await import("@workspace/api-zod");
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 1,
      grudgeLevel: 0,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.grudgeLevel).toBe(0);
    }
  });

  it("greeting body without grudgeLevel also parses — field is optional", async () => {
    const { GenerateRageQuipBody } = await import("@workspace/api-zod");
    const result = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.grudgeLevel).toBeUndefined();
    }
  });

  it("grudgeLevel 0 maps to no grudge context in the assembled sysPrompt (end-to-end schema→prompt)", async () => {
    const { GenerateRageQuipBody } = await import("@workspace/api-zod");
    const parsed = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
      grudgeLevel: 0,
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const { sysPrompt } = selectQuipPrompts(
      parsed.data.event,
      parsed.data.badDayMode ?? false,
      parsed.data.rageLevel,
      parsed.data.context,
      parsed.data.grudgeLevel,
      parsed.data.moodTone,
    );
    expect(containsGrudgeText(sysPrompt)).toBe(false);
  });

  it("grudgeLevel 4 maps to seething grudge context in the assembled sysPrompt (end-to-end schema→prompt)", async () => {
    const { GenerateRageQuipBody } = await import("@workspace/api-zod");
    const parsed = GenerateRageQuipBody.safeParse({
      event: "greeting",
      rageLevel: 2,
      grudgeLevel: 4,
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const { sysPrompt } = selectQuipPrompts(
      parsed.data.event,
      parsed.data.badDayMode ?? false,
      parsed.data.rageLevel,
      parsed.data.context,
      parsed.data.grudgeLevel,
      parsed.data.moodTone,
    );
    expect(sysPrompt).toContain("SEETHING");
  });
});
