import { defineConfig } from "vitest/config";

// Companion in-process tests: go only through the startCompanion interface with a temp state directory and a core protocol stub (or a nonexistent socket), without connecting to Relay.
export default defineConfig({
  test: {
    name: "companion",
    // expect.poll 按条件轮询，条件成立就返回。默认 1 秒上限是比用例时限（20 秒）更短的第二个墙钟，负载下先到
    // 就误红（SIGO-307）；上限只作挂死兜底，放在用例时限之内，让它先失败并报出最后一次的读数。
    expect: { poll: { timeout: 15_000 } },
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 20_000,
  },
});
