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
    environment: "node",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    passWithNoTests: false,
  },
});
