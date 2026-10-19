/**
 * Polls getToken() up to `attempts` times, waiting `delayMs` between each try.
 * Returns the first non-null token, or null if all attempts fail.
 *
 * A custom `sleep` can be injected for tests (avoids real timers).
 */
export async function waitForToken(
  getToken: () => Promise<string | null>,
  attempts: number,
  delayMs: number,
  sleep: (ms: number) => Promise<void> = (ms) =>
    new Promise((r) => setTimeout(r, ms)),
): Promise<string | null> {
  for (let i = 0; i < attempts; i++) {
    if (i > 0) await sleep(delayMs);
    const token = await getToken();
    if (token !== null) return token;
  }
  return null;
}
