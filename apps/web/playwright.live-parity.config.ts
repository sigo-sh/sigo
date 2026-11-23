import { defineConfig, devices, type PlaywrightTestConfig } from "@playwright/test";

/**
 * 真实线上只读对照层：不拉本地 server、不装默认 globalSetup、不注入钱包或 mock。
 *
 * 两端都是匿名只读页面；主断言比较同一轮 Sigla 与 HL 官方展示，`/info` / WS 原始采样仅作诊断。
 */
export function createLiveParityConfig(network: "testnet" | "mainnet"): PlaywrightTestConfig {
  process.env["E2E_READ_NETWORK"] = network;
  return defineConfig({
    testDir: "./e2e/live-parity",
    testMatch: /.*\.live-parity\.ts/,
    fullyParallel: false,
    forbidOnly: !!process.env["CI"],
    retries: 0,
    workers: 1,
    timeout: 120_000,
    reporter: "list",
    use: {
      actionTimeout: 20_000,
      navigationTimeout: 90_000,
      trace: "retain-on-failure",
      screenshot: "only-on-failure",
    },
    expect: { timeout: 30_000 },
    projects: [
      {
        name: `chromium-${network}-read`,
        use: { ...devices["Desktop Chrome"], channel: "chrome", locale: "en-US" },
      },
    ],
  });
}

export default createLiveParityConfig("testnet");
