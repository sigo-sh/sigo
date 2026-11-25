import { defineConfig } from "vitest/config";

// relay 测试在 Miniflare 的全新 D1 上按顺序应用已提交迁移，跑真实 SQL。
// 每个用例都要起 Miniflare，机器忙时默认 5 秒会随机超时；统一放宽，让红绿只反映代码。
export default defineConfig({
  test: {
    name: "relay",
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
