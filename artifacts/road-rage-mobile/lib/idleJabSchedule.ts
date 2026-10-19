/**
 * Returns the next ambient-companion delay in milliseconds.
 *
 * A zero frequency is Quiet mode: it deliberately returns null instead of a
 * delay so callers do not create an idle timer at all.
 */
export function getIdleJabDelayMs(
  frequency: number,
  isFirstSlot: boolean,
  random: () => number = Math.random,
): number | null {
  if (frequency === 0) return null;

  if (isFirstSlot) {
    return (1 + random()) * 60_000;
  }

  const [baseMinutes, varianceMinutes] =
    frequency >= 100 ? [1, 1] :
    frequency >= 75 ? [1.5, 1.5] :
    frequency >= 50 ? [2.5, 2.5] :
    frequency >= 25 ? [5, 4] :
    [8, 7];

  return (baseMinutes + random() * varianceMinutes) * 60_000;
}