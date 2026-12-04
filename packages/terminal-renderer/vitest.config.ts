import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Seam 3 (SIGO-175): the renderer runs on the real browser main thread and draws a single surface with WebGPU. Headless Chromium has no
// GPU adapter by default, so it needs --enable-unsafe-webgpu with Metal (ANGLE); headless WebKit has WebGPU out of the box.
export default defineConfig({
  // Screen SAB input (SIGO-285) requires cross-origin isolation. WebKit ignores COEP credentialless, so use require-corp (test page assets are same-origin).
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  test: {
    name: "terminal-renderer",
    // expect.poll 按条件轮询，条件成立就返回。默认 1 秒上限是比用例时限（浏览器模式默认 15 秒）更短的第二个墙钟，负载下先到
    // 就误红（SIGO-307）；上限只作挂死兜底，放在用例时限之内，让它先失败并报出最后一次的读数。
    expect: { poll: { timeout: 12_000 } },
    include: ["src/**/*.test.ts"],
    // Wall-clock frame duration baselines (perf.test.ts) fluctuate with machine load and GPU contention, so they are excluded from the routine quality gate: only run during `pnpm perf`
    // (SIGO_PERF=1). Rendering assertions in the quality gate inspect rendered frames and frame counts, not wall clock.
    ...(process.env["SIGO_PERF"] !== "1" && { exclude: ["src/perf.test.ts"] }),
    // Performance baseline: when SIGO_PERF_UPDATE=1 (with SIGO_PERF=1), perf.test.ts updates perf/<browser>-<platform>.json instead of comparing.
    provide: {
      perfUpdate: process.env["SIGO_PERF_UPDATE"] === "1",
      // Directory for side-by-side screenshot evidence (absolute path); skips writing PNGs when unset.
      evidenceDir: process.env["SIGO_EVIDENCE_DIR"] ?? "",
      // Fail on CI if the page lacks cross-origin isolation; skip locally when missing.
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
