import { defineConfig } from "vitest/config";

// 唯一的单元测试入口：web（jsdom）、mobile（RN 替身）、relay（Miniflare + 真实 D1 迁移）、companion（进程内 startCompanion）、desktop（主进程纯逻辑）、terminals（终端线上契约）、brand（标识几何）、design-tokens（token 闸）、keymap（快捷键登记表）、terminal-renderer（wgpu 渲染器，真实浏览器 WebGPU）、terminal-vt（wasm 版 libghostty-vt 本地终端引擎）、terminal-view（真实浏览器）、design-harness（design:check）、dev（pnpm dev 入口）、tooling。
export default defineConfig({
  test: {
    projects: [
      "apps/web/vitest.config.ts",
      "apps/mobile/vitest.config.ts",
      "apps/relay/vitest.config.ts",
      "apps/companion/vitest.config.ts",
      "apps/desktop/vitest.config.ts",
      "contexts/terminals/vitest.config.ts",
      "contexts/environment/vitest.config.ts",
      "contexts/notifications/vitest.config.ts",
      "packages/brand/vitest.config.ts",
      "packages/design-tokens/vitest.config.ts",
      "packages/hc-rpc/vitest.config.ts",
      "packages/keymap/vitest.config.ts",
      "packages/terminal-renderer/vitest.config.ts",
      "packages/terminal-vt/vitest.config.ts",
      "packages/terminal-view/vitest.config.ts",
      "tooling/design/vitest.config.ts",
      "tooling/dev/vitest.config.ts",
      {
        test: {
          name: "tooling",
          environment: "node",
          include: [
            "tooling/check/**/*.test.mjs",
            "tooling/tests/**/*.test.mjs",
            "tooling/ticket/**/*.test.mjs",
            "tooling/bench/**/*.test.ts",
            ".agents/skills/**/*.test.mjs",
          ],
        },
      },
    ],
  },
});
