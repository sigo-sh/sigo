import { defineConfig } from "vitest/config";

// 桌面主进程里不依赖 Electron 的纯逻辑（Electron 接线本身不在单测范围）。
export default defineConfig({
  test: {
    name: "desktop",
    environment: "node",
    include: ["test/**/*.test.ts"],
  },
});
