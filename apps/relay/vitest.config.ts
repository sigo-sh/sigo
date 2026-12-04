import { defineConfig } from "vitest/config";

// Relay tests apply committed migrations in order on a fresh Miniflare D1 database and run real SQL.
// Each case boots Miniflare, so the default 5s timeout can flake under load; raise it uniformly so failures reflect actual code issues.
export default defineConfig({
  test: {
    name: "relay",
    // expect.poll 按条件轮询，条件成立就返回。默认 1 秒上限是比用例时限（30 秒）更短的第二个墙钟，负载下先到
    // 就误红（SIGO-307）；上限只作挂死兜底，放在用例时限之内，让它先失败并报出最后一次的读数。
    expect: { poll: { timeout: 25_000 } },
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
