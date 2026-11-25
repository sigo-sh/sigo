import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  use: process.env.SIGO_TEST_BROWSER ? { channel: process.env.SIGO_TEST_BROWSER } : {},
});
