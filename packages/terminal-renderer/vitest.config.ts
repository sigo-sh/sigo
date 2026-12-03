import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// 接缝 3（SIGO-175）：渲染器跑在真实浏览器的 Worker 里，用 WebGPU 画 OffscreenCanvas。Chromium 无头模式默认没有
// GPU 适配器，要 --enable-unsafe-webgpu 并走 Metal（ANGLE）；WebKit 无头直接有 WebGPU。
export default defineConfig({
  // 屏幕 SAB 输入（SIGO-285）要跨源隔离。WebKit 不认 COEP credentialless，用 require-corp（测试页的资源都同源）。
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  test: {
    name: "terminal-renderer",
    include: ["src/**/*.test.ts"],
    // 每帧耗时的墙钟基线（perf.test.ts）随机器负载与 GPU 争用波动，不进日常质量门：只在 `pnpm perf`
    // （SIGO_PERF=1）时跑。质量门里的渲染断言都按画面与帧数，不看墙钟。
    ...(process.env["SIGO_PERF"] !== "1" && { exclude: ["src/perf.test.ts"] }),
    // 性能基线：SIGO_PERF_UPDATE=1（连同 SIGO_PERF=1）时 perf.test.ts 改写 perf/<浏览器>-<平台>.json 而不比较。
    provide: {
      perfUpdate: process.env["SIGO_PERF_UPDATE"] === "1",
      // 并排截图证据目录（绝对路径）；不设就不落 PNG。
      evidenceDir: process.env["SIGO_EVIDENCE_DIR"] ?? "",
      // CI 上页面没有跨源隔离要失败，本机缺了只跳过。
      ci: process.env["CI"] !== undefined,
    },
    browser: {
      enabled: true,
      headless: true,
      provider: playwright(),
      screenshotFailures: false,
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
