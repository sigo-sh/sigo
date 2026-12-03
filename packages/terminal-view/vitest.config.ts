import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// 接缝 A（SIGO-148）：公开接口跑在真实浏览器里。jsdom 没有布局，测不了格子尺寸、输入框位置与输入法事件顺序，
// 所以用 Vitest browser mode，由 Playwright 驱动 Chromium 与 WebKit。终端状态来自同一线程里的 wasm libghostty-vt
// （@sigo/terminal-vt）发布到屏幕 SAB 的本地呈现模型（ADR-0028），画面交给记录用的渲染器替身；像素层面的验收在
// @sigo/terminal-renderer。
export default defineConfig({
  // 屏幕 SAB 要跨源隔离。WebKit 不认 COEP credentialless，用 require-corp（测试页的资源都同源）。
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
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
