import { defineConfig } from "vitest/config";

// 协议层单测：长期 framed RPC 会话的多路复用、单调用超时与取消、迟到回复丢弃、通知分发与关闭清理，纯 node。
export default defineConfig({
  test: {
    name: "hc-rpc",
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 10_000,
  },
});
