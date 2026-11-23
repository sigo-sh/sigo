import { join } from "node:path";

import { defineConfig, devices } from "@playwright/test";

import { E2E_DEV_ENV } from "./e2e/devIdentity";

// 只接受运行命令显式传入的调试覆盖。config 不加载整份 .env.local，
// 避免其中的 E2E_BASE_URL / E2E_NO_SERVER 污染确定性层。
const explicitBaseUrl = process.env["E2E_BASE_URL"];
const explicitNoServer = process.env["E2E_NO_SERVER"] === "1";
const evidenceOutputDirectory = process.env["SIGLA_TEST_EVIDENCE_OUTPUT_DIR"];

/**
 * 默认确定性 E2E（ADR-0050）：网络 mock + DEV_AUTO_AUTH，进入 PR 主门。
 * 官方冻结差分、线上只读、testnet 真写分别使用独立 config 与文件后缀，详见 e2e/README.md。
 *
 * 目标环境 = 本地 dev server（webServer 拉起 vite dev，端口 7001）。
 */
const PORT = 7001;
// 用 127.0.0.1 而非 localhost：vite 默认绑 IPv6(::1)，而 localhost 可能解析到
// IPv4(127.0.0.1)，导致 Playwright webServer 健康检查检测不到已起的 server。
const BASE_URL = explicitBaseUrl || `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  // 官方页面壳差分需真实加载静态资源，走独立 config；默认确定性套件保持全本机密闭。
  testIgnore: /differential-.*\.spec\.ts|(?:public|profile)-users\.spec\.ts/,

  // 跑 spec 前预热 vite dev 各路由（dep 重优化 + 冷编译），根治首跑 flaky
  globalSetup: "./e2e/global-setup.ts",

  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  // retry 兜底 vite dev on-demand 编译在冷启下的首跑抖动（非应用问题）
  retries: process.env["CI"] ? 2 : 1,
  // 目标是 vite dev（DEV_AUTO_AUTH 仅 dev 构建可用，见 ADR-0050），其 on-demand 编译在并发下
  // 会 stampede（多 worker 同时首编译共享模块 → 首跑 flaky）。串行跑（7 spec ~15s）换 0-flaky
  // 的确定性；套件长大到串行太慢时，再加 globalSetup 预热各路由后开并发。
  workers: 1,
  reporter: evidenceOutputDirectory
    ? [
        ["list"],
        ["json", { outputFile: join(evidenceOutputDirectory, "playwright.json") }],
        ["allure-playwright", { resultsDir: join(evidenceOutputDirectory, "allure-results") }],
      ]
    : process.env["CI"]
      ? [
          ["github"],
          ["list"],
          ["html", { outputFolder: "playwright-report/deterministic", open: "never" }],
        ]
      : "list",

  ...(evidenceOutputDirectory
    ? { outputDir: join(evidenceOutputDirectory, "playwright-artifacts") }
    : {}),

  use: {
    baseURL: BASE_URL,
    actionTimeout: 15_000,
    trace: evidenceOutputDirectory ? "on" : "on-first-retry",
    screenshot: evidenceOutputDirectory ? "on" : "only-on-failure",
  },

  expect: { timeout: 10_000 },

  // E2E_NO_SERVER=1 跳过自管 server（本地已手动起 dev 时用）
  ...(explicitNoServer
    ? {}
    : {
        webServer: {
          // 直接调用仓库已安装的 Vite CLI：不能用 `pnpm dev -- --host`（pnpm 会把 `--` 转发给 vite，
          // 变成 `vite dev -- --host 127.0.0.1`，`--` 后的 `--host` 被 vite 忽略 → 仍绑默认 ::1
          // → Playwright 探 127.0.0.1 永远失败 → 120s 超时）。绕过 Corepack 联网解析，离线也能跑；
          // strictPort：端口占用时报错而非静默漂移。
          command: "node ../../node_modules/vite/bin/vite.js dev --host 127.0.0.1 --strictPort",
          // 确定性层自带前提：身份来自入库常量，**不依赖 .env.local**（vite.config.mts 的
          // `{...loadEnv(), ...process.env}` 令此处注入压过 .env.local；Playwright 的 webServer.env
          // 是 merge over process.env，PATH 等照常继承）。本地与 CI 由此跑同一份配置。
          env: { ...E2E_DEV_ENV },
          url: BASE_URL,
          reuseExistingServer: !process.env["CI"],
          timeout: 120_000,
        },
      }),

  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
