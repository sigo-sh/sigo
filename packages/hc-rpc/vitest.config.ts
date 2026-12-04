import { defineConfig } from "vitest/config";

// Protocol-layer unit tests: long-lived framed RPC session multiplexing, per-call timeout & cancellation, late-reply drop, notification dispatch, and close cleanup (pure node).
export default defineConfig({
  test: {
    name: "hc-rpc",
    // expect.poll 按条件轮询，条件成立就返回。默认 1 秒上限是比用例时限（10 秒）更短的第二个墙钟，负载下先到
    // 就误红（SIGO-307）；上限只作挂死兜底，放在用例时限之内，让它先失败并报出最后一次的读数。
    expect: { poll: { timeout: 8_000 } },
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 10_000,
  },
});
