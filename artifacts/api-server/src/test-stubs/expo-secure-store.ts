/**
 * Test stub for `expo-secure-store`, aliased in vitest.config.ts.
 * rageApi.ts only reads the session token; return null (signed out).
 */
export async function getItemAsync(_key: string): Promise<string | null> {
  return null;
}
