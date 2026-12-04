import { defineConfig } from "vitest/config";

// Relay tests apply committed migrations in order on a fresh Miniflare D1 database and run real SQL.
// Each case boots Miniflare, so the default 5s timeout can flake under load; raise it uniformly so failures reflect actual code issues.
export default defineConfig({
  test: {
    name: "relay",
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
