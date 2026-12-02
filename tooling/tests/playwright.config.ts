import { defineConfig } from "@playwright/test";
import { z } from "zod";

import { galleryServer } from "./gallery-server.ts";

const workerLimit = process.env.SIGO_TEST_WORKERS;
const workers =
  workerLimit === undefined ? undefined : z.coerce.number().int().positive().parse(workerLimit);
const retryLimit = process.env.SIGO_TEST_RETRIES;
const retries =
  retryLimit === undefined ? undefined : z.coerce.number().int().nonnegative().parse(retryLimit);

const checkReport = process.env.SIGO_CHECK_PLAYWRIGHT_REPORT;

const browserName = (process.env.SIGO_TEST_BROWSER_NAME ?? "chromium") as
  | "chromium"
  | "webkit"
  | "firefox";

// 终端由 Rust 渲染器在 Worker 里画（ADR-0018）。无头 Chromium 默认没有 GPU 适配器，渲染器落到软件 WebGL2，
// 一帧上百毫秒，真实 core 用例并行时间歇超时（SIGO-192）；与渲染器门禁相同，开 WebGPU，macOS 上走 Metal。
// 只对 Chromium 生效（WebKit 无头本来就有 WebGPU，也不认这些开关）。
const chromiumGpuArgs = [
  "--enable-unsafe-webgpu",
  ...(process.platform === "darwin" ? ["--use-angle=metal"] : []),
];

// Electron 用例都打 @desktop 标签，单独一个 project 串行跑：一台机器只有一份系统键盘焦点，
// 并行的桌面窗口会互相抢焦点，原生按键落到别的窗口。其余用例照常并行。
export default defineConfig({
  // 本机重跑时可限制并发，减少时序验收与其他浏览器争用资源。
  ...(workers && { workers }),
  ...(retries !== undefined && { retries }),
  ...(checkReport && { reporter: [["list"], ["json"]] }),
  testDir: ".",
  testMatch: "*.spec.ts",
  // 全部按系统「减少动态效果」跑：CSS 与 motion 动画都压掉，断言不等动画（ADR-0010）。
  // 默认偏好的路径由 motion.spec.ts 单独覆盖；Electron 不吃这项，由 desktop-fixture 的启动开关补上。
  use: {
    reducedMotion: "reduce",
    ...(process.env.SIGO_TEST_BROWSER && { channel: process.env.SIGO_TEST_BROWSER }),
    // 换浏览器引擎（例如 webkit）复跑同一批用例；默认 chromium。
    browserName,
    ...(browserName === "chromium" && { launchOptions: { args: chromiumGpuArgs } }),
  },
  projects: [
    { name: "web", grepInvert: /@desktop/ },
    { name: "desktop", grep: /@desktop/, workers: 1 },
  ],
  // 组件 Gallery 静态站（SIGO-136）：整轮只构建、起一次，gallery.spec.ts 共用。
  webServer: [galleryServer],
});
