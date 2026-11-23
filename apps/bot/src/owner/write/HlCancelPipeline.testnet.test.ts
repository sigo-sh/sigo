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
  HlOrderPipeline,
  HlWriteLane,
  parseAttestationKey,
  type HlCancelResult,
  type HlOrderQuote,
  type HlOrderResult,
  type HlWritePipelineDeps,
} from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { seedBot, setup } from "../../../tests/testing/ownerStoresHarness";
import {
  approveBuilderFee,
  TESTNET_CONFIG as config,
  fund,
  placeTwapAsMaster,
  post,
  toPerp,
} from "../../../tests/testing/write/hlTestnetHarness";
import {
  executionApprovals,
  executionClaims,
  withTradeExecution,
} from "../../../tests/testing/write/tradeExecutionStores";

// 签名活路径真 testnet 实测（SIGLA-1836 AC3）：一次性 master（DEV_WALLET_PK 经 Core `sendAsset` 入金 + 自己批 builder fee）→
// 委托授权激活 → `hl__close_position` 部分平 + 全平、`hl__cancel_orders` 的 all 快照（之后新挂的单不被误撤）/ 已撤区分 / cloid
// 点名 / TWAP 撤单（撤前已部分执行），全部经审批 + 委托 key 签名，链上按 oid / cloid / twapHistory 核实；账户最后不留仓、不留单。
// 默认跳过；打真网要显式开：
//
//   BOT_TESTNET_LIVE=1 DEV_WALLET_PK=<资金钱包私钥> BOT_TESTNET_EVIDENCE=<证据 JSON> \
//     pnpm -F @sigla/bot exec vitest run src/application/write/HlCancelPipeline.testnet.test.ts
//
// 🔒 私钥只按变量名读，不打印；证据只有地址 / oid / cloid / twapId / 成交量与 HL 原文。

const LIVE = process.env["BOT_TESTNET_LIVE"] === "1";
const FUNDER_KEY = process.env["DEV_WALLET_PK"];
/** 每分钟 action 底线是 10：分段之间等滚动窗口过去。 */
const minute = () => new Promise((resolve) => setTimeout(resolve, 61_000));

describe.skipIf(!LIVE)("HlCancelPipeline / close_position × HL testnet", () => {
  it("一次性 master：部分平 + 全平；all 快照撤单不误撤新单、已撤区分、cloid 点名、TWAP 撤单", async () => {
    if (!FUNDER_KEY) throw new Error("DEV_WALLET_PK is required for the live testnet run");
    const masterKey = generatePrivateKey();
    const master = privateKeyToAccount(masterKey).address.toLowerCase() as Address;
    const evidence: Record<string, unknown> = { master };
    evidence["fund"] = await fund(FUNDER_KEY as `0x${string}`, master, "60");
    expect(evidence["fund"]).toMatchObject({ status: "ok" });
    evidence["builderFee"] = await approveBuilderFee(masterKey);
    expect(evidence["builderFee"]).toMatchObject({ status: "ok" });
    evidence["toPerp"] = await toPerp(masterKey, "40");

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
        hl__place_order: (approval) => orders.execute(approval),
        hl__close_position: (approval) => orders.execute(approval),
        hl__cancel_orders: (approval) => cancels.execute(approval),
      },
      recoverers: {
        hl__place_order: (approval) => orders.recover(approval),
        hl__close_position: (approval) => orders.recover(approval),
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
    const orders = new HlOrderPipeline(deps);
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
    const propose = async (
      label: string,
      tool: "place" | "close" | "cancel",
      input: Record<string, unknown>,
    ): Promise<AwaitingApprovalOutput> => {
      const requested =
        tool === "place"
          ? await orders.request(input, context())
          : tool === "close"
            ? await orders.requestClose(input, context())
            : await cancels.request(input, context());
      if (!requested.ok) throw new Error(`${label}: ${JSON.stringify(requested.output)}`);
      return requested.output as AwaitingApprovalOutput;
    };
    const approve = async <T>(label: string, output: AwaitingApprovalOutput): Promise<T> => {
      const answered = await approvals.answer(bot.botId, output.approvalId, true, "mobile");
      if (!answered.ok) throw new Error(`${label}: ${answered.error}`);
      evidence[label] = {
        approvalId: output.approvalId,
        intent: output.intent,
        preview: output.preview,
        status: answered.approval.status,
        result: answered.approval.result,
        audit: repos.audit.listByApproval(output.approvalId).map((event) => event.stage),
      };
      return answered.approval.result as T;
    };
    const ethPosition = async () => {
      const state = (await post("info", { type: "clearinghouseState", user: master })) as {
        assetPositions: { position: { coin: string; szi: string } }[];
      };
      return (
        state.assetPositions.find((entry) => entry.position.coin === "ETH")?.position.szi ?? "0"
      );
    };
    const orderStatus = (oid: number | string) =>
      post("info", { type: "orderStatus", user: master, oid });

    // —— 平仓：开多 ETH $24 → 平一半 → 全平 ——
    const opened = await approve<HlOrderResult>(
      "open",
      await propose("open", "place", {
        coin: "ETH",
        side: "buy",
        notionalUsd: "24",
        orderType: "market",
      }),
    );
    expect(opened).toMatchObject({ ok: true, status: "filled" });
    const half = await propose("closeHalf", "close", { coin: "ETH", fraction: "0.5" });
    expect(half).toMatchObject({
      intent: { side: "sell", reduceOnly: true, closeFraction: "0.5", tif: "Ioc" },
    });
    const halfResult = await approve<HlOrderResult>("closeHalf", half);
    expect(halfResult).toMatchObject({ ok: true, status: "filled" });
    evidence["positionAfterHalf"] = await ethPosition();
    const rest = await approve<HlOrderResult>(
      "closeAll",
      await propose("closeAll", "close", { coin: "ETH" }),
    );
    expect(rest).toMatchObject({ ok: true, status: "filled" });
    evidence["positionAfterClose"] = await ethPosition();
    expect(new BigNumber(evidence["positionAfterClose"] as string).isZero()).toBe(true);
    expect(await orders.requestClose({ coin: "ETH" }, context())).toMatchObject({
      ok: false,
      output: { error: "no_position" },
    });

    // —— 撤单：挂 A / B → all 快照（待确认）→ 再挂 C；另起一张只撤 A 的卡 ——
    const mark = new BigNumber((half.preview as HlOrderQuote).markPx);
    const restBuy = async (label: string) => {
      const output = await propose(label, "place", {
        coin: "ETH",
        side: "buy",
        notionalUsd: "11",
        orderType: "limit",
        limitPx: mark.times("0.95").toFixed(1),
      });
      const result = await approve<HlOrderResult>(label, output);
      expect(result).toMatchObject({ ok: true, status: "resting" });
      if (!result.ok || result.status !== "resting") throw new Error(label);
      return { oid: result.oid, cloid: await hlCloidOf(output.approvalId) };
    };
    const a = await restBuy("restA");
    const b = await restBuy("restB");
    const all = await propose("cancelAll", "cancel", { all: true, coin: "ETH" });
    expect(all.intent).toMatchObject({
      selection: "all",
      targets: [
        { kind: "order", oid: Math.min(a.oid, b.oid) },
        { kind: "order", oid: Math.max(a.oid, b.oid) },
      ],
    });
    await minute();
    const c = await restBuy("restC");
    const onlyA = await propose("cancelOnlyA", "cancel", { orders: [{ coin: "ETH", oid: a.oid }] });
    const allResult = await approve<HlCancelResult>("cancelAll", all);
    expect(allResult).toMatchObject({
      ok: true,
      targets: [
        { status: "cancelled", filledSize: "0" },
        { status: "cancelled", filledSize: "0" },
      ],
    });
    evidence["restCAfterCancelAll"] = await orderStatus(c.oid);
    expect(evidence["restCAfterCancelAll"]).toMatchObject({ order: { status: "open" } });
    const onlyAResult = await approve<HlCancelResult>("cancelOnlyA", onlyA);
    expect(onlyAResult).toMatchObject({
      ok: true,
      targets: [{ id: a.oid, status: "already_cancelled", hlStatus: "canceled" }],
    });

    // —— cloid 点名撤 C ——
    const byCloid = await approve<HlCancelResult>(
      "cancelByCloid",
      await propose("cancelByCloid", "cancel", { orders: [{ coin: "ETH", cloid: c.cloid }] }),
    );
    expect(byCloid).toMatchObject({ ok: true, targets: [{ id: c.oid, status: "cancelled" }] });
    evidence["restCAfterCancel"] = await orderStatus(c.oid);
    await minute();

    // —— TWAP：master 自挂 $105 / 5 min，等首片执行后经 bot 撤掉（撤前已部分执行）——
    const assetId = (
      await createHyperliquidReaders(createInfoClient(config)).perpOrderMarkets()
    ).get("ETH")!.assetIndex;
    const twapSize = new BigNumber(105).div(mark).decimalPlaces(4, BigNumber.ROUND_UP).toFixed();
    const twap = (await placeTwapAsMaster(masterKey, {
      asset: assetId,
      isBuy: true,
      size: twapSize,
      minutes: 5,
    })) as { response?: { data?: { status?: { running?: { twapId: number } } } } };
    evidence["twapPlaced"] = twap;
    const twapId = twap.response?.data?.status?.running?.twapId;
    expect(twapId).toBeTypeOf("number");
    await new Promise((resolve) => setTimeout(resolve, 40_000));
    const twapCancel = await approve<HlCancelResult>(
      "cancelTwap",
      await propose("cancelTwap", "cancel", { orders: [{ coin: "ETH", twapId }] }),
    );
    expect(twapCancel).toMatchObject({
      ok: true,
      targets: [{ kind: "twap", id: twapId, status: "cancelled", hlStatus: "terminated" }],
    });
    evidence["twapHistory"] = await post("info", { type: "twapHistory", user: master });

    // 收尾：TWAP 执行过的仓位全平
    if (!new BigNumber(await ethPosition()).isZero()) {
      const flatten = await approve<HlOrderResult>(
        "flatten",
        await propose("flatten", "close", { coin: "ETH" }),
      );
      expect(flatten).toMatchObject({ ok: true, status: "filled" });
    }
    evidence["finalPosition"] = await ethPosition();
    evidence["finalOpenOrders"] = await post("info", { type: "frontendOpenOrders", user: master });

    const out = process.env["BOT_TESTNET_EVIDENCE"];
    if (out !== undefined) writeFileSync(out, JSON.stringify(evidence, null, 2));
  }, 420_000);
});
