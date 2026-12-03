import { defineConfig } from "vitest/config";

// 本地终端引擎：Node 加载同一份 wasm，测解析、打包读屏、历史、搜索、事件、worker 池与性能门槛。
export default defineConfig({
  test: {
    name: "terminal-vt",
    environment: "node",
    include: ["src/**/*.test.ts", "scripts/**/*.test.ts"],
    testTimeout: 60_000,
  },
});
