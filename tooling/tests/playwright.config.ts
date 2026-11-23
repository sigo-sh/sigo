import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: ".",
  testMatch: "pairing.spec.ts",
  use: process.env.HERDBEAT_TEST_BROWSER
    ? { channel: process.env.HERDBEAT_TEST_BROWSER }
    : {},
});
