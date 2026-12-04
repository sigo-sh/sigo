import { defineConfig } from "vitest/config";

// Pure logic in the desktop main process without Electron dependencies (Electron wiring itself is
// out of unit test scope).
export default defineConfig({
  test: {
    name: "desktop",
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
