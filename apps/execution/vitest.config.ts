import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

import { handleFakeHyperliquidRequest } from "@sigla/trade-execution/testing";

/**
 * 🔒 测试不打真网：Worker / DO 的全部出站 fetch 落到这里——HL `/info` 预录响应 + `/exchange` 的 approveAgent / userRole 名册替身 + L1
 * `order`（真 ecrecover，`@sigla/trade-execution/testing`），别的主机一律 599。service binding（SERVER）不经过这里。
 */
async function fakeOutbound(request: Request): Promise<Response> {
  return (
    (await handleFakeHyperliquidRequest(request)) ??
    new Response("outbound network is disabled in tests", { status: 599 })
  );
}

export default defineConfig({
  test: {
    projects: [
      {
        // node 池：DO 迁移快照闸、配置不变量、纯函数。
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.integration.test.ts"],
        },
      },
      {
        // workers 池：ExecutionOwner DO / service binding / Queue 只在真 workerd 里成立（ADR-0051）。
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.local.jsonc" },
            miniflare: {
              outboundService: fakeOutbound,
              // 按 staging 部署形态跑 CORS 白名单
              bindings: {
                SIGLA_ENV: "staging",
                // 最低客户端版本闸（ADR-0319 §6）：wrangler.local.jsonc 开着，集成用例不逐个带版本头；闸的挂载另有专测。
                CLIENT_VERSION_NETWORK: "off",
              },
              workers: [
                {
                  // apps/server 替身：`SessionRpc.verifySession` + 本 Worker 外发事件 Queue 的消费者（测试读回投出的事件）
                  name: "sigla-local-api",
                  modules: true,
                  scriptPath: "./tests/fakeServer.js",
                  compatibilityDate: "2026-07-20",
                  queueConsumers: {
                    "sigla-execution-events-local": { maxBatchTimeout: 0 },
                    "sigla-execution-strategy-events-local": { maxBatchTimeout: 0 },
                  },
                },
              ],
            },
          }),
        ],
        test: {
          name: "integration",
          include: ["src/**/*.integration.test.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
