import { defineConfig } from "@playwright/test";

// Electron 用例都打 @desktop 标签，单独一个 project 串行跑：一台机器只有一份系统键盘焦点，
// 并行的桌面窗口会互相抢焦点，原生按键落到别的窗口。其余用例照常并行。
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.ts",
  use: process.env.SIGO_TEST_BROWSER ? { channel: process.env.SIGO_TEST_BROWSER } : {},
  projects: [
    { name: "web", grepInvert: /@desktop/ },
    { name: "desktop", grep: /@desktop/, workers: 1 },
  ],
});
