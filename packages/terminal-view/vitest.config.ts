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
