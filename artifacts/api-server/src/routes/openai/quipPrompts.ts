/**
 * Pure helper that selects the system prompt and event prompt for a rage quip.
 * Extracted so tests can verify prompt selection without needing a live OpenAI
 * connection.
 */
import {
  systemPrompt,
  badDaySystemPrompt,
  buildCompanionSystemPrompt,
  EVENT_PROMPTS,
  BAD_DAY_EVENT_PROMPTS,
  type CompanionProfile,
} from "./persona";

export interface QuipPrompts {
  sysPrompt: string;
  eventPrompt: string;
}

/**
 * Mid-trip grudge addenda appended to event prompts when the driver has built
 * up a serious grudge history (level 4+).
 *
 * Level 4 → reference the pattern of repeated failure.
 * Level 5 → go fully nuclear with the long painful history.
 *
 * These are NEVER applied in bad-day mode.
 */
const GRUDGE_EVENT_ADDENDA: Partial<
  Record<string, { level4?: string; level5?: string }>
> = {
  wrong_turn: {
    level4:
      " You've watched this driver blow turns before — this is a pattern, not a one-off. Make the shame personal and historical.",
    level5:
      " GRUDGE LEVEL 5: You have a long, painful catalogue of this driver's wrong turns. Reference the accumulated suffering. This moment is the latest chapter in an ongoing disaster.",
  },
  speeding: {
    level4:
      " You have clocked this driver speeding before. This is a repeat offence — call back to their reckless history.",
    level5:
      " GRUDGE LEVEL 5: You have begged this driver to slow down across many trips. Your warnings have meant nothing. Make the weight of that history felt.",
  },
  reroute: {
    level4:
      " You've recalculated for this driver before — going off course is a pattern with them, not a one-off. Make the shame personal and historical.",
    level5:
      " GRUDGE LEVEL 5: You have rerouted this driver so many times it's a full-time job. Reference the accumulated history of recalculations — this is the latest chapter in an ongoing disaster.",
  },
  arrival: {
    // No level-4 addendum for arrival — grudge callback only fires at level 5.
    level5:
      " GRUDGE LEVEL 5: Before the (reluctant) acknowledgement that they made it, lead with the long painful history — the wrong turns, the speeding, the suffering you have endured together. Make it clear this arrival is a miracle given their track record, then deliver the most pained possible concession that they somehow survived.",
  },
};

export function selectQuipPrompts(
  event: string,
  badDayMode: boolean,
  rageLevel: number,
  context?: string,
  grudgeLevel?: number,
  moodTone?: string,
  profile?: CompanionProfile,
  memory?: string | null,
  news?: string | null,
): QuipPrompts {
  // clean_run is a celebration — it must never inherit grudge history, in the
  // event addenda OR the system prompt's GRUDGE NOTE. Suppress grudge entirely.
  const effectiveGrudgeLevel = event === "clean_run" ? undefined : grudgeLevel;

  const promptMap = badDayMode ? BAD_DAY_EVENT_PROMPTS : EVENT_PROMPTS;
  let eventPrompt =
    promptMap[event] ??
    (badDayMode
      ? `The driver triggered the app event: ${event}. React with over-the-top positivity and encouragement. Details: ${context ?? "none"}.`
      : `React in character to this app event: ${event}. Details: ${context ?? "none"}.`);

  // At grudge level 4+, append event-specific grudge addenda (normal mode only).
  const clampedGrudge =
    effectiveGrudgeLevel !== undefined ? Math.max(0, Math.min(5, Math.round(effectiveGrudgeLevel))) : 0;
  if (!badDayMode && clampedGrudge >= 4) {
    const addenda = GRUDGE_EVENT_ADDENDA[event];
    if (addenda) {
      const addendum =
        clampedGrudge >= 5 && addenda.level5 ? addenda.level5 : addenda.level4;
      eventPrompt = eventPrompt + addendum;
    }
  }

  let sysPrompt: string;
  if (badDayMode) {
    sysPrompt = badDaySystemPrompt(context, profile, memory);
  } else if (profile) {
    // Use the full companion profile when available
    sysPrompt = buildCompanionSystemPrompt(profile, memory, {
      context,
      grudgeLevel: effectiveGrudgeLevel,
      moodTone,
      news: news ?? undefined,
    });
  } else {
    sysPrompt = systemPrompt(rageLevel, context, effectiveGrudgeLevel, moodTone);
  }

  return { sysPrompt, eventPrompt };
}
