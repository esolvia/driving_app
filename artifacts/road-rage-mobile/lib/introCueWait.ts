/**
 * Resolve the intro line for the visible buddy-intro cue (#991/#1006).
 *
 * Races the AI-generated intro against a short timeout so the muted-voice
 * fallback toast is never suppressed by a stalled network request — mobile
 * fetches can hang indefinitely offline. If the AI line doesn't arrive within
 * `timeoutMs` (or resolves to null/empty), the canned per-character line is
 * used instead. The timeout timer is always cleared so it can't leak.
 */
export const INTRO_CUE_AI_WAIT_MS = 2000;

export async function resolveIntroLine(
  aiIntro: Promise<string | null>,
  canned: string,
  timeoutMs: number = INTRO_CUE_AI_WAIT_MS,
): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    const raced = await Promise.race([
      // aiIntro is expected to already swallow its own errors (.catch(() => null)),
      // but guard here too so a rejection can never break the cue.
      aiIntro.catch(() => null),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
    return raced || canned;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
