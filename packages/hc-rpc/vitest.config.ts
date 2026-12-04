import { defineConfig } from "vitest/config";

// Protocol-layer unit tests: long-lived framed RPC session multiplexing, per-call timeout & cancellation, late-reply drop, notification dispatch, and close cleanup (pure node).
export default defineConfig({
  test: {
    name: "hc-rpc",
    environment: "node",
    include: ["src/**/*.test.ts"],
    testTimeout: 10_000,
  },
});
