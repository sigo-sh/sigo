import { defineConfig } from "vitest/config";

// 原生画布原型的 Node 侧：原生模块的选取与加载（不需要真模块）。Rust 部分走 cargo test（rust:check）。
export default defineConfig({
  test: {
    name: "terminal-native-canvas",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
