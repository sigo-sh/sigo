import { playwright } from "@vitest/browser-playwright";
import { defineConfig } from "vitest/config";

// Seam A (SIGO-148): public interface runs in a real browser. jsdom lacks layout and cannot measure cell dimensions, input box position, or IME event ordering,
// so Vitest browser mode drives Chromium and WebKit via Playwright. Terminal state comes from a same-thread wasm libghostty-vt
// (@sigo/terminal-vt) local presentation model published to the screen SAB (ADR-0028), with drawing handed to a recording renderer stub; pixel-level verification lives in
// @sigo/terminal-renderer.
export default defineConfig({
  // Screen SAB requires cross-origin isolation. WebKit ignores COEP credentialless, so use require-corp (test page assets are all same-origin).
  server: {
    headers: {
      "Cross-Origin-Opener-Policy": "same-origin",
      "Cross-Origin-Embedder-Policy": "require-corp",
    },
  },
  test: {
    name: "terminal-view",
    // expect.poll 按条件轮询，条件成立就返回。默认 1 秒上限是比用例时限（浏览器模式默认 15 秒）更短的第二个墙钟，负载下先到
    // 就误红（SIGO-307）；上限只作挂死兜底，放在用例时限之内，让它先失败并报出最后一次的读数。
    expect: { poll: { timeout: 12_000 } },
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
