import fs from "fs";
import path from "path";

import { defineConfig } from "vitest/config";

import { createBabelPass, DOM_TEST_INCLUDE, UNIT_TEST_INCLUDE } from "@sigla/vitest-config";

// 与 vite.config.mts 同口径的 babel pass：React Compiler + Lingui 宏。
// 测试同样需把 @lingui/react/macro 的 <Trans>/useLingui 展开成 @lingui/react 运行时调用，
// 否则渲染 macro 组件时 macro.cjs 退化到 babel-plugin-macros 运行期路径而报错。
// 本 config 不走 `createVitestConfig`（worktree alias / @ alias / coverage 是 web 专属），但 babel pass
// 与两个 project 的 include 直接取自 @sigla/vitest-config（ADR-0316 §1），只此一份定义。
// macro 插件读的 Lingui 配置住 packages/i18n-catalog（ADR-0332），壳内没有 lingui.config 可供向上查找。
process.env["LINGUI_CONFIG"] = path.resolve(
  __dirname,
  "../../packages/i18n-catalog/lingui.shells.config.ts",
);
const babelPass = await createBabelPass();

// worktree 的 apps/web/node_modules 基本为空（pnpm worktree 机制），
// 需要从 monorepo 主树的 apps/web/node_modules 解析第三方依赖；
// 非 worktree 场景下 MAIN_WEB_NM 不存在，应跳过 hack alias，让默认解析走本地 node_modules
const MAIN_WEB_NM = path.resolve(__dirname, "../../../../apps/web/node_modules");
const IS_WORKTREE = fs.existsSync(path.join(MAIN_WEB_NM, "zustand"));
// zustand 的 hack alias 指向 worktree 根 node_modules（与测试自身的 react/react-dom 同源），
// 而非 MAIN 树——否则 MAIN 的 zustand 绑 MAIN 的 react，与 worktree 的 react 形成「两份 React」，
// 渲染消费 @sigla 包 React-bound store（如 trade-settings useSkipMarketCloseConfirm）的组件即
// "Invalid hook call / useCallback of null"。viem 无 React 绑定，仍走 MAIN。
const WORKTREE_NM = path.resolve(__dirname, "../../node_modules");

const worktreeAlias: Record<string, string> = IS_WORKTREE
  ? {
      // 顺序重要：viem/accounts 必须在 viem 前面（更长前缀优先匹配）
      "viem/accounts": path.resolve(MAIN_WEB_NM, "viem/_esm/accounts/index.js"),
      viem: path.resolve(MAIN_WEB_NM, "viem"),
      "zustand/middleware/immer": path.resolve(WORKTREE_NM, "zustand/esm/middleware/immer.mjs"),
      "zustand/middleware": path.resolve(WORKTREE_NM, "zustand/esm/middleware.mjs"),
      "zustand/react/shallow": path.resolve(WORKTREE_NM, "zustand/esm/react.mjs"),
      "zustand/shallow": path.resolve(WORKTREE_NM, "zustand/esm/shallow.mjs"),
      "zustand/vanilla": path.resolve(WORKTREE_NM, "zustand/esm/vanilla.mjs"),
      zustand: path.resolve(WORKTREE_NM, "zustand/esm/index.mjs"),
    }
  : {};

export default defineConfig({
  plugins: [babelPass],
  // vite.config 的构建期 define 不进 vitest；`platform/shell/env.ts` 对它缺值即抛，按默认 testnet 构建口径给值。
  define: {
    "import.meta.env.VITE_SIGLA_PUBLIC_WEB_ORIGIN": JSON.stringify("https://testnet.sigla.pro"),
  },
  resolve: {
    alias: worktreeAlias,
  },
  test: {
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    // 无 JSX 的测试跑 node，`.tsx` 跑 jsdom；`.test.ts` 真要 DOM 在文件头加
    // `// @vitest-environment jsdom`（ADR-0316 §1，glob 取自 @sigla/vitest-config）。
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
    // vitest 默认 5s 对本套件不是有意义的断言：244 个 jsdom 文件并行跑，重 userEvent 流程
    // （整页渲染 + 多轮键鼠）单测隔离只要 ~0.7s，满载并行下却会撞满 5s——CI 的 2 核 runner
    // 更窄。超时闸只该抓真挂死，故放宽到 20s（CI job 自身 20min 上限仍兜底）。
    testTimeout: 20_000,
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
    // 排除 Playwright 的四种文件后缀；e2e mock 基建的低层 `*.test.ts` 仍归 vitest 跑。
    // deployed-smoke 打已部署环境，靠 `testMatch` 后缀隔离，这里显式排除防未来 include 放宽时被顺手收集。
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.{idea,git,cache,output,temp}/**",
      "e2e/**/*.spec.ts",
      "e2e/**/*.live-parity.ts",
      "e2e/**/*.testnet-write.ts",
      "e2e/**/*.deployed-smoke.ts",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "json", "html"],
    },
  },
});
