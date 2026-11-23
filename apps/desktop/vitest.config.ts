import { defineConfig } from "vitest/config";

// main 进程的纯逻辑（协议路径解析 / 导航放行 / 窗口状态 / locale 选择）与打包配置的纯函数（根目录 `*.test.ts`）跑在 node；
// 依赖 electron 运行时的装配层不进单测，归 SIGLA-1770 的 Playwright `_electron` 冒烟。
export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "extension/src/**/*.test.ts", "*.test.ts"],
    // `src/main/sentry.test.ts` 用 `vi.mock("electron")` 替身跑真 `@sentry/electron/main`：它得经 vite 转换，mock 才罩得到它
    // 内部的 `import … from "electron"`（外置的 node_modules 包直接走 Node 加载，拿到的是 electron 包的二进制路径字符串）。
    server: { deps: { inline: [/@sentry\/electron/] } },
  },
});
