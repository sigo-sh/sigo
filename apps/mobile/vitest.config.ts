import { resolve } from "node:path";

import { defineConfig } from "vitest/config";

/**
 * mobile 组件公开接口测试。`test-renderer` 渲染 RN 主机的替身类型；每个测试自行
 * `vi.mock("react-native")` 列它用到的宿主组件，与 Berth 的测试方式一致。
 * 这里只处理所有 UI 测试共享的模块级问题：NativeWind 的 `vars()`、React 19.3 hook，
 * 以及 import 期就要原生模块的 TrueSheet / pager-view。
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
