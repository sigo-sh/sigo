import { defineConfig } from "vitest/config";

// 终端 Host 的 Node 侧：原生模块的选取与加载、Host 端口的首条消息。Rust 部分的测试走 cargo test（rust:check）。
export default defineConfig({
  test: {
    name: "terminal-host",
    environment: "node",
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
  },
});
