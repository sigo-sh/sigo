import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import {
  vtClose,
  vtEncodeKeys,
  vtFrames,
  vtFramesBatch,
  vtResize,
  vtSearch,
  vtSelect,
} from "./src/testing/commands.ts";

// 接缝 A（SIGO-148）：公开接口跑在真实浏览器里。jsdom 没有布局，测不了格子尺寸、输入框位置与输入法事件顺序，
// 所以用 Vitest browser mode，由 Playwright 驱动 Chromium 与 WebKit。终端状态来自终端 Host 原生差分器录的帧
// （Node 侧命令，SIGO-187），画面交给记录用的渲染器替身；像素层面的验收在 @sigo/terminal-renderer。
export default defineConfig({
  test: {
    name: "terminal-view",
    include: ["src/**/*.test.ts"],
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      screenshotFailures: false,
      commands: { vtFrames, vtFramesBatch, vtResize, vtClose, vtSelect, vtSearch, vtEncodeKeys },
      instances: [{ browser: "chromium" }, { browser: "webkit" }],
    },
  },
});
