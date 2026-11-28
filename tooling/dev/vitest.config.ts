import { defineConfig } from "vitest/config";

// 开发入口的纯逻辑：参数、core 选择与环境清理、实例登记、源码映射。
export default defineConfig({
  test: {
    name: "dev",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
