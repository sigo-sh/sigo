import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// 接缝 A（SIGO-148）：公开接口跑在真实浏览器里。jsdom 没有布局、canvas 与 wasm 渲染，
// 测不了画面、格子尺寸和输入框位置，所以用 Vitest browser mode，由 Playwright 驱动 Chromium 与 WebKit。
export default defineConfig({
  test: {
    name: "terminal-view",
    include: ["src/**/*.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      screenshotFailures: false,
      instances: [{ browser: "chromium" }, { browser: "webkit" }],
    },
  },
});
