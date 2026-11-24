import { defineConfig } from "vitest/config";

// 唯一的单元测试入口：web（jsdom）、mobile（RN 替身）、relay（Miniflare + 真实 D1 迁移）、tooling。
export default defineConfig({
  test: {
    projects: [
      "apps/web/vitest.config.ts",
      "apps/mobile/vitest.config.ts",
      "apps/relay/vitest.config.ts",
      {
        test: {
          name: "tooling",
          environment: "node",
          include: ["tooling/tests/**/*.test.mjs", ".agents/skills/**/*.test.mjs"],
        },
      },
    ],
  },
});
