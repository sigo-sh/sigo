import { cloudflareTest } from "@cloudflare/vitest-pool-workers";
import { defineConfig } from "vitest/config";

import { handleFakeHyperliquidRequest } from "@sigla/strategy/testing";

/**
 * 🔒 测试不打真网：Worker / DO 的全部出站 fetch 落到这里。HL mainnet `/info` 回预录替身（行情归档采集，SIGLA-1871），
 * testnet 只为 SIG-221 的 CAROL 测试地址返回统一账户数据，
 * 别的主机一律 599（回测只读归档，本来就不该出站）。service binding（SERVER）不经过这里。
 */
async function fakeOutbound(request: Request): Promise<Response> {
  if (request.url === "https://api.hyperliquid-testnet.xyz/info" && request.method === "POST") {
    const { type, user } = (await request.json()) as { type?: string; user?: string };
    if (user !== `0x${"c".repeat(40)}`) return new Response(null, { status: 599 });
    switch (type) {
      case "userAbstraction":
        return Response.json("unifiedAccount");
      case "clearinghouseState":
        return Response.json({ assetPositions: [], withdrawable: "0" });
      case "openOrders":
      case "userFillsByTime":
      case "userFunding":
        return Response.json([]);
      case "spotClearinghouseState":
        return Response.json({ balances: [{ coin: "USDC", token: 0, total: "20000", hold: "0" }] });
    }
  }
  return (
    (await handleFakeHyperliquidRequest(request)) ??
    new Response("outbound network is disabled in tests", { status: 599 })
  );
}

/**
 * `SENTRY_REGRESSION=1`（SIG-56）：给 Worker 与 DO 配一个假 DSN（ingest 主机经 outboundService 落空，不出网），按「DO 已经 Sentry 包裹」
 * 把集成测再跑一遍做回归。平时不开：接线测试要求文件里第一次初始化的 Sentry client 是它的记录 transport。
 */
const sentryRegressionBindings =
  process.env["SENTRY_REGRESSION"] === "1"
    ? { SENTRY_DSN: "https://publickey@o0.ingest.sentry.io/1" }
    : {};

export default defineConfig({
  test: {
    projects: [
      {
        // node 池：DO 迁移快照闸（只增不改）。
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: ["src/**/*.integration.test.ts"],
        },
      },
      {
        // workers 池：StrategyOwner DO / service binding 只在真 workerd 里成立（ADR-0051）。
        plugins: [
          cloudflareTest({
            wrangler: { configPath: "./wrangler.local.jsonc" },
            miniflare: {
              outboundService: fakeOutbound,
              // 按 staging 部署形态跑 CORS 白名单；采集 DO 按 production 角色跑（staging 只读由入口用例单独覆盖）。
              bindings: {
                // 最低客户端版本闸（ADR-0319 §6）：wrangler.local.jsonc 开着，集成用例不逐个带版本头；闸与本 Worker 的挂载另有专测。
                CLIENT_VERSION_NETWORK: "off",
                SIGLA_ENV: "staging",
                ARCHIVE_ROLE: "collector",
                ...sentryRegressionBindings,
              },
              workers: [
                {
                  name: "sigla-local-api",
                  modules: true,
                  scriptPath: "./tests/fakeServer.js",
                  compatibilityDate: "2026-07-20",
                  // 推送 Queue（与 wrangler.local.jsonc 的两条推送车道同名）的消费者替身：测试读回模拟部署投的意图。
                  queueConsumers: {
                    "sigla-push-txn-local": { maxBatchTimeout: 0 },
                    "sigla-push-social-local": { maxBatchTimeout: 0 },
                  },
                },
                // apps/execution 的 `TradeExecutionRpc` 替身（SIG-90）：wrangler.local.jsonc 的 EXECUTION binding 指向它
                {
                  name: "sigla-local-execution",
                  modules: true,
                  scriptPath: "./tests/fakeExecution.js",
                  compatibilityDate: "2026-07-20",
                },
              ],
            },
          }),
        ],
        test: {
          name: "integration",
          include: ["src/**/*.integration.test.ts"],
          testTimeout: 15_000,
        },
      },
    ],
  },
});
