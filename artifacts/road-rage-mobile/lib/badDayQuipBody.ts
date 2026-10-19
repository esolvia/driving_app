/**
 * Pure helper that builds the quip request body sent to /openai/rage/quips.
 * Extracted so tests can verify that badDayMode (and other context fields)
 * flow through correctly without needing a live React component or server.
 */
import type { NavigationEvent } from './insults';

export interface QuipBodyOptions {
  event: NavigationEvent | string;
  rageLevel: number;
  context?: string;
  badDayMode: boolean;
  grudgeLevel?: number;
  moodTone?: string;
  /** Client-cached companion character type — server persona fallback. */
  characterHint?: string;
}

export interface QuipBody {
  event: string;
  rageLevel: number;
  context?: string;
  badDayMode: boolean;
  grudgeLevel?: number;
  moodTone?: string;
  characterHint?: string;
}

/**
 * Build the data payload for a GenerateRageQuip mutation call.
 * Always includes badDayMode so the server can switch persona modes
 * even when the value is false.
 */
export function buildQuipBody(opts: QuipBodyOptions): QuipBody {
  const { event, rageLevel, context, badDayMode, grudgeLevel, moodTone, characterHint } = opts;
  return {
    event: event as string,
    rageLevel,
    ...(context !== undefined ? { context } : {}),
    badDayMode,
    ...(grudgeLevel !== undefined ? { grudgeLevel } : {}),
    ...(moodTone !== undefined ? { moodTone } : {}),
    ...(characterHint !== undefined ? { characterHint } : {}),
  };
}
