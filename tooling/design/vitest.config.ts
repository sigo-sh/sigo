import { defineConfig } from "vitest/config";

// design:check 的检查项：用临时目录里的假画板、假 manifest 断言通过或失败。
export default defineConfig({
  test: {
    name: "design-harness",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
