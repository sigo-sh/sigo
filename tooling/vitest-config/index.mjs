/**
 * @sigla/vitest-config —— 共享 vitest 预设（单一事实源）。
 *
 * 消费方在自己的 vitest.config.ts：
 *   import { createVitestConfig } from "@sigla/vitest-config";
 *   export default createVitestConfig();           // 或 createVitestConfig({ test: { ... } })
 *
 * 预设负责三件事（ADR-0316 §1）：
 * 1. 两个 inline project（`extends: true`，继承根上的 plugins / setupFiles / coverage）：
 *    - `unit`：node 环境，收 `*.test.ts` / `.mts` / `.mjs` 等无 JSX 的测试文件；
 *    - `dom`：jsdom 环境，收 `*.test.tsx` / `.jsx`。
 *    `.test.ts` 真要 DOM（renderHook / window / document …）就在文件头加
 *    `// @vitest-environment jsdom`，不改名、不建白名单。
 * 2. babel pass 只进需要它的模块：lingui macro 按 `@lingui/*macro` import 内容过滤，
 *    React Compiler 用 `reactCompilerPreset` 自带的组件 / hook 内容过滤，且它只在 client
 *    consumer（jsdom）生效——node project 里只剩 lingui preset。两者都不命中的纯 TS 模块
 *    不过 babel。lingui 插件必须包成 preset——裸放 `plugins` 会让 @rolldown/plugin-babel
 *    放弃全部内容过滤、每个模块都过 babel（`__tests__/preset.babel.test.ts` 守着）。
 * 3. setup stub（localStorage / matchMedia / ResizeObserver）挂在根 `setupFiles`，两个
 *    project 都继承：DOM stub 有 `typeof window` 守卫，node 下是 no-op；内存 localStorage
 *    在 node 下照装无害。
 *
 * 不含 apps/web 专属的 worktree alias hack / @ alias / coverage —— 那些留在 apps/web 自己的 config。
 * apps/web 不走 `createVitestConfig`，但直接复用这里导出的 `createBabelPass` 与两个 include 常量，
 * project 切分与 babel 过滤只此一份定义。
 *
 * ⚠️ 本文件是 `.mjs` 而不是 `.ts`，这是硬约束不是风格选择：vite 在打包 `vitest.config.ts` 时
 * 把所有裸说明符 import 一律 external 掉，交给 **Node 原生 ESM loader** 去 import 本入口。
 * Node 只有 22.18+/24+ 才默认剥 TS 类型；CI 跑 Node 20 时 `.ts` 入口直接
 * `ERR_UNKNOWN_FILE_EXTENSION`，全仓 19 个 test task 一个都跑不起来（本仓 Unit Tests
 * workflow 因此长期全红，本地 Node 26 却是绿的）。类型面由同目录 `index.d.mts` 承担。
 */
import { fileURLToPath } from "node:url";

import babelPlugin, { defineRolldownBabelPreset } from "@rolldown/plugin-babel";
import { reactCompilerPreset } from "@vitejs/plugin-react";
import { defineConfig, mergeConfig } from "vitest/config";

const setupPath = fileURLToPath(new URL("./setup.ts", import.meta.url));
const linguiConfigPath = fileURLToPath(new URL("./lingui.config.ts", import.meta.url));

/** 无 JSX 的测试文件 → node（vitest 默认 include 去掉 `x` 后缀那半）。 */
export const UNIT_TEST_INCLUDE = ["**/*.{test,spec}.?(c|m)[jt]s"];
/** 带 JSX 的测试文件 → jsdom。 */
export const DOM_TEST_INCLUDE = ["**/*.{test,spec}.?(c|m)[jt]sx"];

/** 只有 import 了 lingui macro 的模块才需要 macro 插件。 */
const LINGUI_MACRO_CODE_FILTER = /@lingui\/[\w/-]*macro/;

/**
 * babel pass：React Compiler（自带组件 / hook 内容过滤）+ lingui macro（按 import 内容过滤）。
 * 两个都包成 rolldown preset，插件才能把 code 过滤并成 transform hook filter；
 * 任一项走裸 `plugins` 都会让过滤整体失效。apps/web/vitest.config.ts 直接复用本函数。
 */
export function createBabelPass() {
  return babelPlugin({
    presets: [
      reactCompilerPreset({ target: "19" }),
      defineRolldownBabelPreset({
        preset: () => ({ plugins: ["@lingui/babel-plugin-lingui-macro"] }),
        rolldown: { filter: { code: LINGUI_MACRO_CODE_FILTER } },
      }),
    ],
  });
}

/**
 * 生成基线 vitest 配置；`overrides` 经 vitest `mergeConfig` 深合并，供消费包追加 alias / setupFiles 等。
 * ⚠️ 测试文件收集由两个 project 的 `include` 决定——根上 override `test.include` 不再生效；
 * 要改收集范围用根 `test.exclude`（project 经 `extends: true` 继承）。
 * 返回 Promise（babel pass 异步装载）—— vitest 支持 config 默认导出 Promise。
 *
 * @param {import("vitest/config").UserConfig} [overrides]
 * @returns {Promise<import("vitest/config").UserConfig>}
 */
export async function createVitestConfig(overrides = {}) {
  // 消费包跑自己的 vitest 时 cwd 在包内，向上走找不到 lingui.config（全仓只 packages/i18n-catalog 一处）。
  // 显式指向预设自带的最小配置，让 babel macro 插件能展开 <Trans>/useLingui（仅测试期，不参与 extract）。
  // `??=` 不覆盖外部已设值（如某包确有自己的配置场景）。放在这里而非模块顶层：apps/web 只 import
  // `createBabelPass`，自己在 vitest.config 设 LINGUI_CONFIG，不能被 import 副作用改掉。
  process.env["LINGUI_CONFIG"] ??= linguiConfigPath;
  const base = defineConfig({
    plugins: [await createBabelPass()],
    test: {
      globals: true,
      setupFiles: [setupPath],
      projects: [
        {
          extends: true,
          test: { name: "unit", environment: "node", include: UNIT_TEST_INCLUDE },
        },
        {
          extends: true,
          test: { name: "dom", environment: "jsdom", include: DOM_TEST_INCLUDE },
        },
      ],
    },
  });

  return mergeConfig(base, overrides);
}
