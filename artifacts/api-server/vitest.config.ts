import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const stub = (name: string) =>
  fileURLToPath(new URL(`./src/test-stubs/${name}.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      // Stubs so real mobile client modules (e.g. rageApi.ts) can be
      // imported and exercised in api-server tests instead of being
      // source-grepped as raw text.
      "expo/fetch": stub("expo-fetch"),
      "react-native": stub("react-native"),
      "expo-secure-store": stub("expo-secure-store"),
    },
  },
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
