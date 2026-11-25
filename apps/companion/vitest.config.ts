import { defineConfig } from "vitest/config";

// Companion 的进程内测试：只经 startCompanion 接口，用临时状态目录和 core 协议替身（或不存在的 socket），不连中继。
export default defineConfig({
  test: {
    name: "companion",
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 20_000,
  },
});
