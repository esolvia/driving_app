/**
 * Test stub for `react-native`, aliased in vitest.config.ts. Only the pieces
 * rageApi.ts touches are provided. Platform.OS is "web" so the client's
 * token lookup takes the localStorage branch (which is absent in node and
 * therefore returns null) instead of calling into expo-secure-store.
 */
export const Platform = { OS: "web" as const };
