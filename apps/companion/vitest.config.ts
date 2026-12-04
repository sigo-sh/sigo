import { defineConfig } from "vitest/config";

// Companion in-process tests: go only through the startCompanion interface with a temp state directory and a core protocol stub (or a nonexistent socket), without connecting to Relay.
export default defineConfig({
  test: {
    name: "companion",
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 20_000,
  },
});
