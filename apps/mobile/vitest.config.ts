import { resolve } from "node:path";

import { defineConfig } from "vitest/config";

/**
 * Public API tests for mobile UI components. `test-renderer` renders stub RN host types; each test
 * lists the host components it uses via `vi.mock("react-native")`, matching Berth's test style.
 * This config only handles module-level concerns shared across all UI tests: NativeWind's `vars()`,
 * React 19.3 hooks, and TrueSheet / pager-view which require native modules at import time.
 */
export default defineConfig({
  resolve: {
    alias: {
      nativewind: resolve(import.meta.dirname, "src/test/nativewind.ts"),
      "@lodev09/react-native-true-sheet": resolve(import.meta.dirname, "src/test/trueSheetFake.ts"),
      "react-native-pager-view": resolve(import.meta.dirname, "src/test/pagerViewFake.tsx"),
    },
  },
  test: {
    name: "mobile",
    // 用例时限只作挂死兜底（SIGO-307）：组件与投影用例不按墙钟断言，两份质量门并行时 CPU 被分走，
    // 与 web 和浏览器 project 同取 15 秒。条件等待的上限（各文件的 UNTIL）放在它之内。
    testTimeout: 15_000,
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    passWithNoTests: false,
  },
});
