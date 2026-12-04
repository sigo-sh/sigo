import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  test: {
    name: "web",
    // expect.poll 按条件轮询，条件成立就返回。默认 1 秒上限是比用例时限（默认 5 秒）更短的第二个墙钟，负载下先到
    // 就误红（SIGO-307）；上限只作挂死兜底，放在用例时限之内，让它先失败并报出最后一次的读数。
    expect: { poll: { timeout: 4_000 } },
    environment: "jsdom",
    setupFiles: ["./src/ui/testing/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
  },
});
