import { defineConfig, devices } from "@playwright/test";

import { E2E_DEV_ENV } from "./e2e/devIdentity";

const PORT = 7001;
const BASE_URL = `http://127.0.0.1:${PORT}`;

/**
 * Hyperliquid 确定性差分层：本地 Sigla 与官方 testnet 页面壳消费同一份冻结行情。
 *
 * 与默认套件隔离：不跑 globalSetup，也不复用默认 page fixture；官方页面有自己的
 * reference guard/registry，避免扩大现有 139 条确定性 E2E 的 blast radius。
 */
export default defineConfig({
  testDir: "./e2e/specs",
  testMatch: /differential-.*\.spec\.ts/,
  fullyParallel: false,
  forbidOnly: !!process.env["CI"],
  retries: 0,
  workers: 1,
  reporter: "list",
  use: {
    baseURL: BASE_URL,
    actionTimeout: 15_000,
    timezoneId: "UTC",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  expect: { timeout: 20_000 },
  webServer: {
    command: "node ../../node_modules/vite/bin/vite.js dev --host 127.0.0.1 --strictPort",
    env: { ...E2E_DEV_ENV },
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], locale: "en-US" },
    },
  ],
});
