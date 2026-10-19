/**
 * Tests for the Bad Day mode prompt selection in the /openai/rage/quips handler.
 *
 * Uses the pure selectQuipPrompts helper extracted from the route so tests run
 * without a live OpenAI connection or env vars.
 *
 * Covers:
 *  - badDayMode: true → badDaySystemPrompt + BAD_DAY_EVENT_PROMPTS
 *  - badDayMode: false → systemPrompt + EVENT_PROMPTS
 *  - greeting, wrong_turn, arrival events on both modes
 *  - unknown event falls back to the correct generic string per mode
 *
 * Run: pnpm --filter @workspace/api-server run test
 */
import { describe, it, expect } from "vitest";

import { selectQuipPrompts } from "./quipPrompts";
import {
  systemPrompt,
  badDaySystemPrompt,
  EVENT_PROMPTS,
  BAD_DAY_EVENT_PROMPTS,
} from "./persona";

// ---------------------------------------------------------------------------
// System prompt selection
// ---------------------------------------------------------------------------

describe("system prompt selection", () => {
  it("badDayMode true → sysPrompt is badDaySystemPrompt", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", true, 2);
    expect(sysPrompt).toBe(badDaySystemPrompt());
  });

  it("badDayMode false → sysPrompt is systemPrompt", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2);
    expect(sysPrompt).toBe(systemPrompt(2));
  });

  it("badDaySystemPrompt (no profile) contains the neutral BAD DAY MODE marker", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", true, 2);
    expect(sysPrompt).toContain("BAD DAY MODE — READ CAREFULLY");
    expect(sysPrompt).not.toContain("KISS-ASS MODE");
  });

  it("normal systemPrompt does not contain KISS-ASS MODE", () => {
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2);
    expect(sysPrompt).not.toContain("KISS-ASS MODE");
  });

  it("badDaySystemPrompt includes context when provided", () => {
    const ctx = "Driver on Highway 1.";
    const { sysPrompt } = selectQuipPrompts("greeting", true, 2, ctx);
    expect(sysPrompt).toContain(ctx);
  });

  it("normal systemPrompt includes context when provided", () => {
    const ctx = "Driver on Highway 1.";
    const { sysPrompt } = selectQuipPrompts("greeting", false, 2, ctx);
    expect(sysPrompt).toContain(ctx);
  });
});

// ---------------------------------------------------------------------------
// Event prompt selection — badDayMode: true
// ---------------------------------------------------------------------------

describe("event prompts — badDayMode: true", () => {
  it("greeting → BAD_DAY_EVENT_PROMPTS.greeting", () => {
    const { eventPrompt } = selectQuipPrompts("greeting", true, 2);
    expect(eventPrompt).toBe(BAD_DAY_EVENT_PROMPTS.greeting);
  });

  it("wrong_turn → BAD_DAY_EVENT_PROMPTS.wrong_turn", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", true, 2);
    expect(eventPrompt).toBe(BAD_DAY_EVENT_PROMPTS.wrong_turn);
  });

  it("arrival → BAD_DAY_EVENT_PROMPTS.arrival", () => {
    const { eventPrompt } = selectQuipPrompts("arrival", true, 2);
    expect(eventPrompt).toBe(BAD_DAY_EVENT_PROMPTS.arrival);
  });

  it("greeting bad-day prompt encourages, not insults", () => {
    const { eventPrompt } = selectQuipPrompts("greeting", true, 2);
    expect(eventPrompt).toMatch(/warmly|glad|welcome/i);
  });

  it("wrong_turn bad-day prompt reassures instead of exploding", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", true, 2);
    expect(eventPrompt).toMatch(/no big deal|reassure|recalculates|supportive/i);
  });

  it("arrival bad-day prompt praises instead of mocking", () => {
    const { eventPrompt } = selectQuipPrompts("arrival", true, 2);
    expect(eventPrompt).toMatch(/celebrate|genuinely good|arrival/i);
  });
});

// ---------------------------------------------------------------------------
// Event prompt selection — badDayMode: false (normal mode)
// ---------------------------------------------------------------------------

describe("event prompts — badDayMode: false", () => {
  it("greeting → EVENT_PROMPTS.greeting", () => {
    const { eventPrompt } = selectQuipPrompts("greeting", false, 2);
    expect(eventPrompt).toBe(EVENT_PROMPTS.greeting);
  });

  it("wrong_turn → EVENT_PROMPTS.wrong_turn", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", false, 2);
    expect(eventPrompt).toBe(EVENT_PROMPTS.wrong_turn);
  });

  it("arrival → EVENT_PROMPTS.arrival", () => {
    const { eventPrompt } = selectQuipPrompts("arrival", false, 2);
    expect(eventPrompt).toBe(EVENT_PROMPTS.arrival);
  });

  it("greeting normal prompt mocks the driver", () => {
    const { eventPrompt } = selectQuipPrompts("greeting", false, 2);
    expect(eventPrompt).toMatch(/regret|character|opening/i);
  });

  it("wrong_turn normal prompt instructs to explode at driver", () => {
    const { eventPrompt } = selectQuipPrompts("wrong_turn", false, 2);
    expect(eventPrompt).toMatch(/explode|reroute|wrong way/i);
  });
});

// ---------------------------------------------------------------------------
// Unknown event fallback
// ---------------------------------------------------------------------------

describe("unknown event fallback", () => {
  it("badDayMode true → positivity fallback", () => {
    const { eventPrompt } = selectQuipPrompts("mystery_event", true, 2);
    expect(eventPrompt).toMatch(/positivity|encouragement/i);
    expect(eventPrompt).toContain("mystery_event");
  });

  it("badDayMode false → in-character fallback", () => {
    const { eventPrompt } = selectQuipPrompts("mystery_event", false, 2);
    expect(eventPrompt).toMatch(/react in character/i);
    expect(eventPrompt).toContain("mystery_event");
  });

  it("context appears in bad-day fallback", () => {
    const { eventPrompt } = selectQuipPrompts("mystery_event", true, 2, "on I-280");
    expect(eventPrompt).toContain("on I-280");
  });

  it("context appears in normal fallback", () => {
    const { eventPrompt } = selectQuipPrompts("mystery_event", false, 2, "on I-280");
    expect(eventPrompt).toContain("on I-280");
  });

  it("no context → fallback uses 'none' sentinel", () => {
    const { eventPrompt } = selectQuipPrompts("mystery_event", true, 2);
    expect(eventPrompt).toContain("none");
  });
});

// ---------------------------------------------------------------------------
// Mode isolation — same event produces different prompts in each mode
// ---------------------------------------------------------------------------

describe("mode isolation", () => {
  it("greeting: bad-day and normal event prompts differ", () => {
    const bad = selectQuipPrompts("greeting", true, 2);
    const normal = selectQuipPrompts("greeting", false, 2);
    expect(bad.eventPrompt).not.toBe(normal.eventPrompt);
    expect(bad.sysPrompt).not.toBe(normal.sysPrompt);
  });

  it("wrong_turn: bad-day and normal event prompts differ", () => {
    const bad = selectQuipPrompts("wrong_turn", true, 2);
    const normal = selectQuipPrompts("wrong_turn", false, 2);
    expect(bad.eventPrompt).not.toBe(normal.eventPrompt);
  });

  it("arrival: bad-day and normal event prompts differ", () => {
    const bad = selectQuipPrompts("arrival", true, 2);
    const normal = selectQuipPrompts("arrival", false, 2);
    expect(bad.eventPrompt).not.toBe(normal.eventPrompt);
  });

  it("reroute: bad-day and normal event prompts differ", () => {
    const bad = selectQuipPrompts("reroute", true, 2);
    const normal = selectQuipPrompts("reroute", false, 2);
    expect(bad.eventPrompt).not.toBe(normal.eventPrompt);
  });

  it("idle: bad-day and normal event prompts differ", () => {
    const bad = selectQuipPrompts("idle", true, 2);
    const normal = selectQuipPrompts("idle", false, 2);
    expect(bad.eventPrompt).not.toBe(normal.eventPrompt);
  });
});

// ---------------------------------------------------------------------------
// reroute — Bad Day mode stays active through reroutes
// ---------------------------------------------------------------------------

describe("event prompts — reroute — badDayMode: true", () => {
  it("reroute → BAD_DAY_EVENT_PROMPTS.reroute", () => {
    const { eventPrompt } = selectQuipPrompts("reroute", true, 2);
    expect(eventPrompt).toBe(BAD_DAY_EVENT_PROMPTS.reroute);
  });

  it("reroute bad-day prompt is encouraging, not bitter", () => {
    const { eventPrompt } = selectQuipPrompts("reroute", true, 2);
    // BAD_DAY prompt hypes the driver; normal prompt complains bitterly
    expect(eventPrompt).toMatch(/positively|detour|nothing lost/i);
    expect(eventPrompt).not.toMatch(/mistake|bitterly/i);
  });

  it("reroute bad-day sysPrompt is badDaySystemPrompt", () => {
    const { sysPrompt } = selectQuipPrompts("reroute", true, 2);
    expect(sysPrompt).toContain("BAD DAY MODE — READ CAREFULLY");
  });
});

describe("event prompts — reroute — badDayMode: false", () => {
  it("reroute → EVENT_PROMPTS.reroute", () => {
    const { eventPrompt } = selectQuipPrompts("reroute", false, 2);
    expect(eventPrompt).toBe(EVENT_PROMPTS.reroute);
  });

  it("reroute normal prompt complains about the driver's mistake", () => {
    const { eventPrompt } = selectQuipPrompts("reroute", false, 2);
    expect(eventPrompt).toMatch(/mistake|bitterly|recalculating/i);
  });
});

// ---------------------------------------------------------------------------
// idle — Bad Day mode stays active during idle jabs
// ---------------------------------------------------------------------------

describe("event prompts — idle — badDayMode: true", () => {
  it("idle → BAD_DAY_EVENT_PROMPTS.idle", () => {
    const { eventPrompt } = selectQuipPrompts("idle", true, 2);
    expect(eventPrompt).toBe(BAD_DAY_EVENT_PROMPTS.idle);
  });

  it("idle bad-day prompt gives an unprompted compliment, not a disparaging remark", () => {
    const { eventPrompt } = selectQuipPrompts("idle", true, 2);
    // BAD_DAY idle: compliment / affirmation
    expect(eventPrompt).toMatch(/warmth|encouragement|unprompted/i);
    expect(eventPrompt).not.toMatch(/disparaging|remark about the driver/i);
  });

  it("idle bad-day sysPrompt is badDaySystemPrompt", () => {
    const { sysPrompt } = selectQuipPrompts("idle", true, 2);
    expect(sysPrompt).toContain("BAD DAY MODE — READ CAREFULLY");
  });
});

describe("event prompts — idle — badDayMode: false", () => {
  it("idle → EVENT_PROMPTS.idle", () => {
    const { eventPrompt } = selectQuipPrompts("idle", false, 2);
    expect(eventPrompt).toBe(EVENT_PROMPTS.idle);
  });

  it("idle normal prompt instructs a disparaging remark", () => {
    const { eventPrompt } = selectQuipPrompts("idle", false, 2);
    expect(eventPrompt).toMatch(/disparaging|remark/i);
  });
});

// ---------------------------------------------------------------------------
// Sequence — Bad Day stays active across wrong_turn → reroute → idle
//
// Simulates a driver activating Bad Day mode and then hitting a wrong turn
// (which triggers a reroute) followed by an idle period.  Each event must
// independently resolve to BAD_DAY_EVENT_PROMPTS and badDaySystemPrompt —
// confirming the server-side promptMap selection never reverts to EVENT_PROMPTS
// mid-drive while the flag is set.
// ---------------------------------------------------------------------------

describe("Bad Day persists across wrong_turn → reroute → idle sequence", () => {
  const events = ["wrong_turn", "reroute", "idle"] as const;

  for (const event of events) {
    it(`${event} with badDayMode:true resolves to BAD_DAY_EVENT_PROMPTS`, () => {
      const { eventPrompt } = selectQuipPrompts(event, true, 2);
      expect(eventPrompt).toBe(BAD_DAY_EVENT_PROMPTS[event]);
    });

    it(`${event} with badDayMode:true uses badDaySystemPrompt (BAD DAY MODE)`, () => {
      const { sysPrompt } = selectQuipPrompts(event, true, 2);
      expect(sysPrompt).toContain("BAD DAY MODE — READ CAREFULLY");
    });

    it(`${event} with badDayMode:false resolves to EVENT_PROMPTS (not BAD_DAY)`, () => {
      const { eventPrompt } = selectQuipPrompts(event, false, 2);
      expect(eventPrompt).toBe(EVENT_PROMPTS[event]);
      expect(eventPrompt).not.toBe(BAD_DAY_EVENT_PROMPTS[event]);
    });
  }
});
