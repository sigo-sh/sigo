import { defineConfig } from "vitest/config";

// 标识几何：点数、圆内约束、配色，纯 node。
export default defineConfig({
  test: {
    name: "brand",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
