import { defineConfig } from "vitest/config";

// terminals context 的纯 node 测试：线上契约（二进制记录编解码）与 React-free 领域逻辑，与源码并排放。
export default defineConfig({
  test: {
    name: "terminals",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
