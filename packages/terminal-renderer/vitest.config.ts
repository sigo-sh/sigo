import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

import { recordScreenFrames } from "./src/testing/commands.ts";

// 接缝 3（SIGO-175）：渲染器跑在真实浏览器的 Worker 里，用 WebGPU 画 OffscreenCanvas。Chromium 无头模式默认没有
// GPU 适配器，要 --enable-unsafe-webgpu 并走 Metal（ANGLE）；WebKit 无头直接有 WebGPU。
export default defineConfig({
  // 屏幕 SAB 输入（SIGO-285）要跨源隔离：测试页与工作台页面一样返回 COOP / COEP。
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "credentialless",
    },
  },
  test: {
    name: "terminal-renderer",
    include: ["src/**/*.test.ts"],
    // 性能基线：SIGO_PERF_UPDATE=1 时 perf.test.ts 改写 perf/<浏览器>-<平台>.json 而不比较。
    provide: {
      perfUpdate: process.env["SIGO_PERF_UPDATE"] === "1",
      // 并排截图证据目录（绝对路径）；不设就不落 PNG。
      evidenceDir: process.env["SIGO_EVIDENCE_DIR"] ?? "",
      // CI 上没有原生 Host 模块或 WebGPU 适配器要失败，本机缺了只跳过。
      ci: process.env["CI"] !== undefined,
    },
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      screenshotFailures: false,
      commands: { recordScreenFrames },
      instances: [
        {
          browser: "chromium",
          provider: playwright({
            launchOptions: { args: ["--enable-unsafe-webgpu", "--use-angle=metal"] },
          }),
        },
        { browser: "webkit" },
      ],
    },
  },
});
