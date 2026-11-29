import { defineConfig } from "@playwright/test";

import { galleryServer } from "./gallery-server.ts";

// Electron 用例都打 @desktop 标签，单独一个 project 串行跑：一台机器只有一份系统键盘焦点，
// 并行的桌面窗口会互相抢焦点，原生按键落到别的窗口。其余用例照常并行。
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  // 全部按系统「减少动态效果」跑：CSS 与 motion 动画都压掉，断言不等动画（ADR-0010）。
  // 默认偏好的路径由 motion.spec.ts 单独覆盖；Electron 不吃这项，由 desktop-fixture 的启动开关补上。
  use: {
    reducedMotion: "reduce",
    ...(process.env.SIGO_TEST_BROWSER && { channel: process.env.SIGO_TEST_BROWSER }),
    // 换浏览器引擎（例如 webkit）复跑同一批用例；默认 chromium。
    ...(process.env.SIGO_TEST_BROWSER_NAME && {
      browserName: process.env.SIGO_TEST_BROWSER_NAME as "chromium" | "webkit" | "firefox",
    }),
  },
  projects: [
    { name: "web", grepInvert: /@desktop/ },
    { name: "desktop", grep: /@desktop/, workers: 1 },
  ],
  // 组件 Gallery 静态站（SIGO-136）：整轮只构建、起一次，gallery.spec.ts 共用。
  webServer: [galleryServer],
});
