export type CompanionMemoryDisplayState = {
  summary: string | null;
  tripCount: number;
};

/**
 * A positive trip count is meaningful memory even when the summary is empty.
 * Older resets could leave exactly that state behind, so it must remain
 * visible and resettable.
 */
export function hasCompanionMemoryState(
  memory: CompanionMemoryDisplayState | null,
): memory is CompanionMemoryDisplayState {
  return Boolean(
    memory &&
      (memory.tripCount > 0 || Boolean(memory.summary?.trim())),
  );
}