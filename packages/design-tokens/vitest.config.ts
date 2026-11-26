import { defineConfig } from "vitest/config";

// token 闸：生成物一致、对比度、语义槽完整，纯 node。
export default defineConfig({
  test: {
    name: "design-tokens",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
