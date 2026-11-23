import { writeFileSync } from "node:fs";

import BigNumber from "bignumber.js";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput } from "@sigla/bot/server";
import { createInfoClient, type Address } from "@sigla/shared-kernel/server";
import {
  createHlAgentApprovalGateway,
  createHlOrderGateway,
  createHyperliquidReaders,
  DelegationService,
  deriveDelegationKek,
  HlCancelPipeline,
  hlCloidOf,
  HlOrdersPipeline,
  HlWriteLane,
  parseAttestationKey,
  type HlOrdersResult,
  type HlWritePipelineDeps,
} from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { seedBot, setup } from "../../../tests/testing/ownerStoresHarness";
import {
  approveBuilderFee,
  TESTNET_CONFIG as config,
  fund,
  post,
  toPerp,
} from "../../../tests/testing/write/hlTestnetHarness";
import {
  executionApprovals,
  executionClaims,
  withTradeExecution,
} from "../../../tests/testing/write/tradeExecutionStores";

// 批量下单签名活路径真 testnet 实测（SIGLA-2209）：一次性 master（DEV_WALLET_PK 入金 + 自己批 builder fee）→ 委托授权激活 →
// `hl__place_orders` 建一张审批（3 笔 perp）→ 批准 → 委托 key 签一个 `order` action（grouping na、builder 注入）→ 逐笔回执：
// BTC 远离盘口的 GTC 挂上、ETH 越过盘口的 ALO 被拒、ETH 市价 IOC 成交 = 部分成功；链上按每笔 cloid 回读核实。收尾撤挂单、平仓。
// 默认跳过；打真网要显式开：
//
//   BOT_TESTNET_LIVE=1 DEV_WALLET_PK=<资金钱包私钥> BOT_TESTNET_EVIDENCE=<证据 JSON> \
//     pnpm -F @sigla/bot exec vitest run src/application/write/HlOrdersPipeline.testnet.test.ts
//
// 🔒 私钥只按变量名读，不打印；证据只有地址 / oid / cloid / 成交价与 HL 原文。

const LIVE = process.env["BOT_TESTNET_LIVE"] === "1";
const FUNDER_KEY = process.env["DEV_WALLET_PK"];

describe.skipIf(!LIVE)("HlOrdersPipeline × HL testnet", () => {
  it("一个 order action 三笔：挂上 / 被拒 / 成交逐笔回执（部分成功），账本每笔一行，链上按 cloid 核实", async () => {
    if (!FUNDER_KEY) throw new Error("DEV_WALLET_PK is required for the live testnet run");
    const masterKey = generatePrivateKey();
    const master = privateKeyToAccount(masterKey).address.toLowerCase() as Address;
    const evidence: Record<string, unknown> = { master };
    evidence["fund"] = await fund(FUNDER_KEY as `0x${string}`, master, "40");
    expect(evidence["fund"]).toMatchObject({ status: "ok" });
    evidence["builderFee"] = await approveBuilderFee(masterKey);
    expect(evidence["builderFee"]).toMatchObject({ status: "ok" });
    evidence["toPerp"] = await toPerp(masterKey, "30");

    const { repos } = withTradeExecution(setup(new Date().toISOString()));
    const bot = seedBot(repos);
    const kekSecret = `1:${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`;
    const delegations = new DelegationService({
      repository: repos.delegations,
      ownerId: () => "live-testnet-owner",
      network: "testnet",
      keks: async () => ({ current: await deriveDelegationKek(kekSecret) }),
      attestation: async () => parseAttestationKey(generatePrivateKey()),
      gateway: createHlAgentApprovalGateway({ fetch, info: async () => createInfoClient(config) }),
      sweeps: { arm: async () => undefined, disarm: async () => undefined },
      notifyExpiring: async () => true,
      now: () => new Date(),
      newId: () => crypto.randomUUID(),
      reportVenueError: (stage) => {
        throw new Error(`venue ${stage} failed`);
      },
      confirmAttempts: 10,
      confirmIntervalMs: 1_500,
    });
    const issued = await delegations.issue({ venue: "hl", master });
    if (!issued.ok) throw new Error(issued.error);
    const activated = await delegations.submit({
      requestId: issued.request.request.requestId,
      master,
      body: await signAgentApprovalForTest(masterKey, issued.request.request),
    });
    expect(activated).toMatchObject({ ok: true, delegation: { status: "active" } });
    evidence["delegate"] = issued.delegation.delegateAddress;

    const approvals = executionApprovals({
      repository: repos.executionApprovals,
      routineOf: (runId) => (runId === null ? null : (repos.runs.get(runId)?.routineId ?? null)),
      executors: {
        hl__place_orders: (approval) => batches.execute(approval),
        hl__cancel_orders: (approval) => cancels.execute(approval),
      },
      recoverers: {
        hl__place_orders: (approval) => batches.recover(approval),
        hl__cancel_orders: (approval) => cancels.recover(approval),
      },
      onResolved: () => undefined,
      now: () => new Date(),
    });
    const deps: HlWritePipelineDeps = {
      executions: repos.executions,
      audit: repos.audit,
      claims: executionClaims(repos),
      approvals: () => approvals.authority,
      readers: async () => createHyperliquidReaders(createInfoClient(config)),
      signing: delegations,
      gateway: createHlOrderGateway(),
      settings: () => repos.tradingPolicy.get(),
      deploymentNetwork: "testnet",
      lane: new HlWriteLane(() => new Date()),
      now: () => new Date(),
    };
    const batches = new HlOrdersPipeline({ ...deps, maxOrders: async () => 10 });
    const cancels = new HlCancelPipeline(deps);
    let call = 0;
    const context = () => {
      call += 1;
      return {
        botId: bot.botId,
        owner: master,
        runId: null,
        source: "user" as const,
        toolCallId: `live_${String(call)}`,
        taintSources: [],
        customEndpointContext: false,
      };
    };
    const approve = async (label: string, outcome: Awaited<ReturnType<typeof batches.request>>) => {
      if (!outcome.ok) throw new Error(`${label}: ${JSON.stringify(outcome.output)}`);
      const { approvalId, preview } = outcome.output as AwaitingApprovalOutput;
      const answered = await approvals.answer(bot.botId, approvalId, true, "mobile");
      if (!answered.ok) throw new Error(`${label}: ${answered.error}`);
      return { approvalId, preview, approval: answered.approval };
    };

    const mids = (await post("info", { type: "allMids" })) as Record<string, string>;
    const btcMid = new BigNumber(mids["BTC"]!);
    const ethMid = new BigNumber(mids["ETH"]!);
    // BTC GTC 买单挂在 mid × 0.97（价格保护 5% 以内、不会成交）；ETH ALO 买单挂在 mid × 1.02（越过盘口 → post-only 被拒）；
    // ETH 市价买 12 USDC（成交）
    const batch = await approve(
      "batch",
      await batches.request(
        {
          orders: [
            {
              coin: "BTC",
              side: "buy",
              notionalUsd: "12",
              orderType: "limit",
              limitPx: btcMid.times("0.97").toFixed(0),
            },
            {
              coin: "ETH",
              side: "buy",
              notionalUsd: "12",
              orderType: "limit",
              limitPx: ethMid.times("1.02").toFixed(1),
              tif: "Alo",
            },
            { coin: "ETH", side: "buy", notionalUsd: "12", orderType: "market" },
          ],
        },
        context(),
      ),
    );
    const result = batch.approval.result as HlOrdersResult;
    const cloids = await Promise.all([0, 1, 2].map((leg) => hlCloidOf(batch.approvalId, leg)));
    const onChain = await Promise.all(
      cloids.map((cloid) => post("info", { type: "orderStatus", user: master, oid: cloid })),
    );
    evidence["batch"] = {
      approvalId: batch.approvalId,
      status: batch.approval.status,
      preview: batch.preview,
      result,
      cloids,
      orderStatus: onChain,
      ledger: repos.executions
        .listByApproval(batch.approvalId)
        .map((row) => ({ leg: row.leg, cloid: row.clientOrderId, status: row.status })),
      audit: repos.audit.listByApproval(batch.approvalId).map((event) => event.stage),
    };
    expect(batch.approval.status).toBe("executed");
    expect(result).toMatchObject({
      ok: true,
      orders: [
        { ok: true, status: "resting", cloid: cloids[0] },
        { ok: false, error: "post_only_would_match", cloid: cloids[1] },
        { ok: true, status: "filled", cloid: cloids[2] },
      ],
    });
    expect(onChain[0]).toMatchObject({ status: "order", order: { status: "open" } });
    expect(onChain[2]).toMatchObject({ status: "order", order: { status: "filled" } });
    expect(repos.executions.listByApproval(batch.approvalId).map((row) => row.leg)).toEqual([
      0, 1, 2,
    ]);

    // 收尾：撤掉 BTC 挂单；ETH 仓位 reduce-only 市价平掉（同样走批量：平仓 + 一笔 reduce-only 远离盘口的限价不会有）
    const cleanup = await approve(
      "cancel",
      await cancels.request({ all: true, coin: "BTC" }, context()),
    );
    evidence["cancel"] = { status: cleanup.approval.status, result: cleanup.approval.result };
    const filled = result.ok ? result.orders[2] : undefined;
    if (filled?.ok && filled.status === "filled") {
      const close = await approve(
        "close",
        await batches.request(
          {
            orders: [
              {
                coin: "ETH",
                side: "sell",
                size: filled.filledSize,
                orderType: "market",
                reduceOnly: true,
              },
              {
                coin: "ETH",
                side: "sell",
                size: filled.filledSize,
                orderType: "market",
                reduceOnly: true,
              },
            ],
          },
          context(),
        ),
      );
      evidence["close"] = { status: close.approval.status, result: close.approval.result };
      // 第一笔平掉仓位；第二笔 reduce-only 已无仓可减（HL 拒）——同一 action 内各笔独立结算
      expect(close.approval.result).toMatchObject({
        ok: true,
        orders: [{ ok: true, status: "filled" }, { ok: false }],
      });
    }
    const outPath = process.env["BOT_TESTNET_EVIDENCE"];
    if (outPath) writeFileSync(outPath, JSON.stringify(evidence, null, 2));
  }, 180_000);
});
