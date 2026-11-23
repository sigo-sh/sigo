import { defineConfig } from "@playwright/test";

/**
 * 桌面壳冒烟（ADR-0210 §8，SIGLA-1770）：Playwright `_electron` 拉起 `out/main` + web `build:desktop` 产物，
 * 只验壳的装配——启动、交易页渲染、深链导航、CSP 零违规。业务旅程归 apps/web 的确定性 E2E，这里不重复写。
 *
 * 前提：`pnpm -F web build:desktop && pnpm -F desktop build`（`pnpm -F desktop e2e` 不代跑，免得每轮都重出 web 产物）。
 * 渲染层连真 HL testnet 只读口（不登录、不签名）：CSP 要按产物真实打到的 endpoint 判，网络 mock 归 web 套件。
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  // 每个用例独占一个 Electron 进程 + 一份临时 userData；单实例锁按 userData 分，串行最稳。
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env["CI"],
  // 不重试：间歇的 CSP 违规（如 vendor 随机分支）正是要抓的回归，重试会把它洗成绿。
  // 代价是 HL testnet 抖动也会红——那是交易面板等待超时，与 CSP 违规的报错一眼可分，重跑 job 即可。
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 30_000 },
  reporter: process.env["CI"]
    ? [["github"], ["list"], ["html", { outputFolder: "playwright-report", open: "never" }]]
    : "list",
  use: {
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
