import { resolve } from "node:path";

import { createVitestConfig } from "@sigla/vitest-config";

// 与生产构建一致地展开 Lingui macro，避免纯 TS 文案测试执行未编译的 msg()。
// `expo-haptics` 换测试替身：真身的入口是未编译 TS 且顶层要原生 runtime，import 期即炸（见替身文件头）。
// `react-native-keyboard-controller` 同理：顶层拖进 reanimated → worklets，后者的 `main` 缺扩展名，
// node 的 ESM 解析直接抛 Cannot find module（见替身文件头）。
// `expo-application` 同理：顶层拖进 `expo` winter runtime，node 下解析即炸（`platform/observability/sentry.ts` 经它取原生版本号，三层 boundary 都会 import 到）。
// `expo-sqlite/kv-store` 同样是缺扩展名那一类：包内 `build/Storage.js` 写 `from './index'`（见替身文件头）；
// 主入口 `expo-sqlite` 同病，`platform/storage/kvStore.ts` 用它给连接设 PRAGMA（SIGLA-816）。
// `expo-image` 与 haptics 同型：`main` 指向未编译 TS，import 链在模块作用域读 `__DEV__`（见替身文件头）。
// `sonner-native` 入口顶层 import reanimated / react-native-screens（Toaster 默认包 FullWindowOverlay），
// 两者在 jsdom 下都 import 即炸（SIGLA-623，见替身文件头）。
// `@expo/vector-icons` 也是缺扩展名那一类（`build/*.js` 写 `from './createIconSet'`，见替身文件头）。
// `nativewind` 同样 import 即炸：`FlashList` / `FormScrollView` 的 `cssInterop` 与主题 `vars()` 拖它进测试链。
// `@lodev09/react-native-true-sheet`（原生 sheet，ADR-0233）import 期即要原生模块：换成 `src/ui` 里的替身，
// 控制面经 `ui/testing` 的 `nativeSheetFake` 暴露（同一模块实例）。
// `vitest.setup.ts` 补 RN 运行时全局 `__DEV__`（`platform/api/siglaOrigins` 的开发期覆盖分支读它）。
//
// ⚠️ 路径用 `import.meta.dirname` 而不是 `fileURLToPath(new URL(…, import.meta.url))`：本文件的类型
// 上下文里 `URL` 解析到 lib.dom 那个，而 `fileURLToPath` 收的是 `node:url` 的那个，@types/node 22 起
// 两者结构不再兼容（`URLSearchParamsIterator`）⇒ `tsconfig.test.json` 报 TS2345。
export default createVitestConfig({
  test: { setupFiles: ["./vitest.setup.ts"] },
  resolve: {
    alias: {
      "@lodev09/react-native-true-sheet": resolve(
        import.meta.dirname,
        "./src/ui/infra/sheet/nativeSheetFake.ts",
      ),
      "@expo/vector-icons": resolve(import.meta.dirname, "./__mocks__/expo-vector-icons.ts"),
      "expo-application": resolve(import.meta.dirname, "./__mocks__/expo-application.ts"),
      "expo-haptics": resolve(import.meta.dirname, "./__mocks__/expo-haptics.ts"),
      "expo-image": resolve(import.meta.dirname, "./__mocks__/expo-image.ts"),
      "expo-sqlite/kv-store": resolve(import.meta.dirname, "./__mocks__/expo-sqlite-kv-store.ts"),
      // 必须排在 `expo-sqlite/kv-store` 之后：字符串 alias 按前缀（`key/…`）匹配、先到先得，
      // 放前面会把 kv-store 子路径也劫到主入口替身上。
      "expo-sqlite": resolve(import.meta.dirname, "./__mocks__/expo-sqlite.ts"),
      nativewind: resolve(import.meta.dirname, "./__mocks__/nativewind.ts"),
      "react-native-keyboard-controller": resolve(
        import.meta.dirname,
        "./__mocks__/react-native-keyboard-controller.ts",
      ),
      "sonner-native": resolve(import.meta.dirname, "./__mocks__/sonner-native.ts"),
    },
  },
});
