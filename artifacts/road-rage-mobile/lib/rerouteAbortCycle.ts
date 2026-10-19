/**
 * Owns one reroute's timeout and abort signal.
 *
 * This must be created for every reroute attempt. Sharing an instance lets an
 * older timeout abort a newer route request.
 */
export function createRerouteAbortCycle(timeoutMs: number): {
  signal: AbortSignal;
  finish: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  return {
    signal: controller.signal,
    finish: () => clearTimeout(timer),
  };
}