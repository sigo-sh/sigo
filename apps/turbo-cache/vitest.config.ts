import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.jsonc" },
      // R2 由 miniflare 本地模拟（每个测试文件隔离存储）；token 是测试替身，不是线上值。
      miniflare: {
        // 已删的旧 secret `TURBO_TOKENS` 故意也设上：用例反证代码不再读它（旧凭据不能继续生效）。
        bindings: {
          TURBO_WRITE_TOKENS: "ci-token, ci-token-2",
          TURBO_READ_TOKENS: "local-token",
          TURBO_TOKENS: "legacy-token",
        },
      },
    }),
  ],
  test: {
    include: ["src/**/*.test.ts"],
  },
});
