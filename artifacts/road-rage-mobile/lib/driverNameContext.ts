/**
 * Pure helpers for injecting the driver's name into quip/chat context strings.
 *
 * Extracted into this module so production call-sites (map.tsx) and tests both
 * import the same logic — a regression in either helper breaks the tests.
 */

/**
 * Enriches an optional navigation-event context string with the driver's name.
 *
 * Used by `fireEvent` in map.tsx before calling the quip API.
 *
 * @param driverName  The name stored in RageContext (empty string = unset).
 * @param context     Optional event context already assembled by the caller.
 * @returns           The enriched context, or the original context/undefined if
 *                    no name is set.
 */
export function enrichContextWithName(
  driverName: string,
  context: string | undefined,
): string | undefined {
  if (!driverName) return context;
  return context
    ? `${context} Driver's name: ${driverName}.`
    : `Driver's name: ${driverName}.`;
}

/**
 * Builds the voice-turn context string forwarded to `streamChat`.
 *
 * Used by `runVoiceCommand` in map.tsx.
 *
 * @param driverName  The name stored in RageContext (empty string = unset).
 * @returns           `"Driver's name: <name>."` when set, `undefined` otherwise.
 */
export function buildVoiceContext(driverName: string): string | undefined {
  return driverName ? `Driver's name: ${driverName}.` : undefined;
}
