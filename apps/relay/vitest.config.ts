import { defineConfig } from "vitest/config";

// relay 测试在 Miniflare 的全新 D1 上按顺序应用已提交迁移，跑真实 SQL。
export default defineConfig({
  test: {
    name: "relay",
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
