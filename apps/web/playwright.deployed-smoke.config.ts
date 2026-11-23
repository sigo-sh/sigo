import { defineConfig, devices } from "@playwright/test";

import { SMOKE_WAIT_MS, SMOKE_WAIT_SUM_MS } from "./e2e/deployed-smoke/smokeBudget";
import { resolveSmokeTargets } from "./e2e/deployed-smoke/smokeTargets";

const targets = resolveSmokeTargets(process.env);

const RETRIES = 1;
/** context 建 / 关、报告落盘等不计入等待上限的开销。 */
const PER_TEST_OVERHEAD_MS = 15_000;
/** 浏览器启动与 worker 初始化（每次尝试前后都可能有）。 */
const BROWSER_LAUNCH_MS = 60_000;
const TEST_TIMEOUT_MS = SMOKE_WAIT_SUM_MS + PER_TEST_OVERHEAD_MS;

/**
 * 已部署 testnet 只读冒烟（ADR-0316 §5、ADR-0318 §4.6）：release.yml 在 testnet 上线后跑这一层，
 * 红即自动回退。
 *
 * 与确定性层（`playwright.config.ts`）的区别：不拉本地 dev server、不装全局 setup、不装任何业务
 * mock、不用 `DEV_AUTO_AUTH`——打的是**已部署构建**。与 live-parity 的区别：不比对官方展示，
 * 只问「起得来 / 出得来数 / 没写 / 没串网 / release 一致」。
 *
 * 目标 URL 由 `SIGLA_STAGING_URL` 给（默认 https://testnet.sigla.pro）；
 * `EXPECTED_RELEASE` 由 release.yml 传入，未传时只断言 `/version` 的 `release` 字段存在。
 *
 * 时间预算：单用例 timeout = spec 内各等待上限之和（`smokeBudget.ts`，最坏情况逐个卡满）+ 固定开销；
 * `globalTimeout` = (1 + retries) × 单用例 timeout + 浏览器启动，重试一定跑得完，不被总闸半路掐断。
 */
export default defineConfig({
  testDir: "./e2e/deployed-smoke",
  testMatch: /.*\.deployed-smoke\.ts/,
  fullyParallel: false,
  forbidOnly: !!process.env["CI"],
  retries: RETRIES,
  workers: 1,
  timeout: TEST_TIMEOUT_MS,
  globalTimeout: (1 + RETRIES) * TEST_TIMEOUT_MS + BROWSER_LAUNCH_MS,
  reporter: "list",
  use: {
    baseURL: targets.web,
    locale: "en-US",
    actionTimeout: SMOKE_WAIT_MS.action,
    navigationTimeout: SMOKE_WAIT_MS.navigation,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // spec 里每条 expect 都显式给上限；这里的默认值只兜漏写的
  expect: { timeout: SMOKE_WAIT_MS.followUp },
  projects: [
    {
      // 不钉 channel："chrome" 在托管 runner 上不一定装了；用 Playwright 自带 chromium。
      name: "chromium-deployed-smoke",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
