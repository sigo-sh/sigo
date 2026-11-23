import { defineConfig } from "@playwright/test";

/**
 * Chrome 扩展冒烟（SIGLA-2248 接缝 D）：真 Chromium 载 unpacked 扩展（`extension/dist`），打本地 fixture 页，
 * 经后台的测试钩子 `siglaRelayHandle` 直接调路由（没有 Native Messaging 宿主）。
 *
 * 前提：`pnpm -F desktop build:extension`。
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts/,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  reporter: "list",
});
