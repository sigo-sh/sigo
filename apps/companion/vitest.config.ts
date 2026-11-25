import { defineConfig } from "vitest/config";

// Companion 守护进程的单测：经 startCompanion 公开入口，用临时状态目录和 core 协议替身。
export default defineConfig({
  test: {
    name: "companion",
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 15_000,
  },
});
