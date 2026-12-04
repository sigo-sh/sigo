import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    name: "web",
    // 用例时限只作挂死兜底（SIGO-307）：组件用例不按墙钟断言，耗时全是 jsdom 渲染与 user-event 的 CPU 活，
    // 正常 0.1–0.5 s；两份质量门并行时 worker 数超过核数，个别用例被调度饿到 5 秒默认时限之外
    // （menu.test「触发器打开菜单」实测 137 ms，负载复跑超时）。与浏览器 project 同取 15 秒。
    testTimeout: 15_000,
    // expect.poll 按条件轮询，条件成立就返回。默认 1 秒上限是比用例时限更短的第二个墙钟，负载下先到就误红；
    // 上限只作挂死兜底，放在用例时限之内，让它先失败并报出最后一次的读数。
    expect: { poll: { timeout: 12_000 } },
    environment: "jsdom",
    setupFiles: ["./src/ui/testing/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
