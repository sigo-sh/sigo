import { defineConfig } from "vitest/config";

// 登记表：键位唯一、菜单完整、按键匹配与加速键，纯 node。
export default defineConfig({
  test: {
    name: "keymap",
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
