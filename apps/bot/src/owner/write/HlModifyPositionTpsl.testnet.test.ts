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
  HlModifyPipeline,
  HlOrderPipeline,
  HlPositionTpslPipeline,
  HlWriteLane,
  parseAttestationKey,
  type HlCancelResult,
  type HlModifyResult,
  type HlOrderResult,
  type HlPositionTpslResult,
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

// 签名活路径真 testnet 实测（SIGLA-1837 AC3）：一次性 master（DEV_WALLET_PK 经 Core `sendAsset` 入金 + 自己批 builder fee）→ 委托授权
// 激活 → `hl__modify_order`（两笔一个 batchModify：一笔改价成功、一笔超保证金被拒，逐笔回执；按 cloid 再改）→
// `hl__set_position_tpsl`（tp + 固定 sl → 再设 trailing sl 替换旧 sl、保留 tp）→ 改整仓 TP 触发价 → trailing 不可改。全部经审批 +
// 委托 key 签名，链上按 frontendOpenOrders / orderStatus 核实；账户最后不留仓、不留单。默认跳过；打真网要显式开：
//
//   BOT_TESTNET_LIVE=1 DEV_WALLET_PK=<资金钱包私钥> BOT_TESTNET_EVIDENCE=<证据 JSON> \
//     pnpm -F @sigla/bot exec vitest run src/application/write/HlModifyPositionTpsl.testnet.test.ts
//
// 🔒 私钥只按变量名读，不打印；证据只有地址 / oid / cloid / HL 原文。

const LIVE = process.env["BOT_TESTNET_LIVE"] === "1";
const FUNDER_KEY = process.env["DEV_WALLET_PK"];
/** 每分钟 action 底线是 10：分段之间等滚动窗口过去。 */
const minute = () => new Promise((resolve) => setTimeout(resolve, 61_000));

interface FrontendOrder {
  readonly oid: number;
  readonly coin: string;
  readonly orderType: string;
  readonly triggerCondition: string;
  readonly triggerPx: string;
  readonly isPositionTpsl: boolean;
  readonly cloid: string | null;
  readonly sz: string;
  readonly tif: string | null;
}

describe.skipIf(!LIVE)("HlModifyPipeline / HlPositionTpslPipeline × HL testnet", () => {
  it("一次性 master：batchModify 逐笔回执、cloid 改单；整仓 tp/sl → trailing 替换 sl；改整仓 TP；trailing 不可改", async () => {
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
        hl__modify_order: (approval) => modifies.execute(approval),
        hl__set_position_tpsl: (approval) => positionTpsl.execute(approval),
      },
      recoverers: {
        hl__place_order: (approval) => orders.recover(approval),
        hl__close_position: (approval) => orders.recover(approval),
        hl__cancel_orders: (approval) => cancels.recover(approval),
        hl__modify_order: (approval) => modifies.recover(approval),
        hl__set_position_tpsl: (approval) => positionTpsl.recover(approval),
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
    const modifies = new HlModifyPipeline(deps);
    const positionTpsl = new HlPositionTpslPipeline(deps);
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
    const pipelines = { place: orders, cancel: cancels, modify: modifies, tpsl: positionTpsl };
    const propose = async (
      label: string,
      tool: keyof typeof pipelines,
      input: Record<string, unknown>,
    ): Promise<AwaitingApprovalOutput> => {
      const requested = await pipelines[tool].request(input, context());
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
    const openOrders = async () =>
      (
        (await post("info", { type: "frontendOpenOrders", user: master })) as FrontendOrder[]
      ).filter((order) => order.coin === "ETH");

    // —— 开多 ETH $24，挂两笔 $11 买单（mark −5%）——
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
    const mark = new BigNumber((opened.ok ? opened.quote : (null as never)).markPx);
    const restBuy = async (label: string) => {
      const output = await propose(label, "place", {
        coin: "ETH",
        side: "buy",
        notionalUsd: "11",
        orderType: "limit",
        limitPx: mark.times("0.95").toFixed(1),
      });
      const result = await approve<HlOrderResult>(label, output);
      if (!result.ok || result.status !== "resting") throw new Error(label);
      return { oid: result.oid, cloid: await hlCloidOf(output.approvalId) };
    };
    const a = await restBuy("restA");
    const b = await restBuy("restB");

    // —— batchModify 两笔：A 改价（成功）、B 改成远超保证金的数量（逐笔被拒）——
    const batch = await propose("modifyBatch", "modify", {
      orders: [
        { oid: a.oid, limitPx: mark.times("0.94").toFixed(1) },
        { oid: b.oid, size: "5" },
      ],
    });
    const batchResult = await approve<HlModifyResult>("modifyBatch", batch);
    expect(batchResult).toMatchObject({ ok: true });
    if (!batchResult.ok) throw new Error("batch");
    const [rowA, rowB] = [...batchResult.targets].sort((x, y) =>
      x.oid === a.oid ? -1 : y.oid === a.oid ? 1 : 0,
    );
    expect(rowA).toMatchObject({ oid: a.oid, status: "modified" });
    expect(["rejected_kept", "rejected_cancelled"]).toContain(rowB!.status);
    evidence["afterBatch"] = await openOrders();
    const newA = (evidence["afterBatch"] as FrontendOrder[]).find(
      (order) => order.oid === rowA!.newOid,
    );
    // 新单沿用下单时的 cloid，tif 被 HL 改成 Alo（实测）
    expect(newA).toMatchObject({ cloid: a.cloid, tif: "Alo" });

    // —— 按 cloid 再改 A 的数量 ——
    const byCloid = await approve<HlModifyResult>(
      "modifyByCloid",
      await propose("modifyByCloid", "modify", { orders: [{ cloid: a.cloid, size: "0.006" }] }),
    );
    expect(byCloid).toMatchObject({ ok: true, targets: [{ status: "modified" }] });
    await minute();

    // —— 仓位止盈止损：tp +10% + 固定 sl −10% ——
    const first = await propose("tpslFirst", "tpsl", {
      coin: "ETH",
      tp: { triggerPx: mark.times("1.1").toFixed(1) },
      sl: { triggerPx: mark.times("0.9").toFixed(1) },
    });
    const firstResult = await approve<HlPositionTpslResult>("tpslFirst", first);
    expect(firstResult).toMatchObject({
      ok: true,
      legs: [
        { slot: "tp", kind: "trigger", status: "placed" },
        { slot: "sl", kind: "trigger", status: "placed" },
      ],
    });
    evidence["afterTpslFirst"] = await openOrders();
    const wholeSl = (evidence["afterTpslFirst"] as FrontendOrder[]).find(
      (order) => order.isPositionTpsl && order.orderType.startsWith("Stop"),
    );
    expect(wholeSl).toBeDefined();

    // —— 再设 trailing sl（2%，激活价 +5%）：换掉旧 sl、tp 不动 ——
    const trailing = await propose("tpslTrailing", "tpsl", {
      coin: "ETH",
      sl: { trailing: { pct: "2" }, activationPx: mark.times("1.05").toFixed(1) },
    });
    expect(trailing.intent).toMatchObject({ replaces: [{ oid: wholeSl!.oid, slot: "sl" }] });
    const trailingResult = await approve<HlPositionTpslResult>("tpslTrailing", trailing);
    expect(trailingResult).toMatchObject({
      ok: true,
      legs: [{ slot: "sl", kind: "trailing", status: "placed" }],
      replaced: [{ oid: wholeSl!.oid, status: "cancelled" }],
    });
    evidence["afterTrailing"] = await openOrders();
    const trailingOrder = (evidence["afterTrailing"] as FrontendOrder[]).find((order) =>
      order.orderType.startsWith("Trailing"),
    );
    expect(trailingOrder?.triggerCondition).toMatch(/^Activation above /);

    // —— 改整仓 TP 的触发价（仍是整仓）；trailing 不可改 ——
    const wholeTp = (evidence["afterTrailing"] as FrontendOrder[]).find(
      (order) => order.isPositionTpsl && order.orderType.startsWith("Take Profit"),
    )!;
    const tpModified = await approve<HlModifyResult>(
      "modifyWholeTp",
      await propose("modifyWholeTp", "modify", {
        orders: [{ oid: wholeTp.oid, triggerPx: mark.times("1.15").toFixed(1) }],
      }),
    );
    expect(tpModified).toMatchObject({ ok: true, targets: [{ status: "modified" }] });
    evidence["afterModifyTp"] = await openOrders();
    expect(
      (evidence["afterModifyTp"] as FrontendOrder[]).find(
        (order) => tpModified.ok && order.oid === tpModified.targets[0]!.newOid,
      ),
    ).toMatchObject({ isPositionTpsl: true });
    expect(
      await modifies.request(
        { orders: [{ oid: trailingOrder!.oid, triggerPx: "1000" }] },
        context(),
      ),
    ).toMatchObject({ ok: false, output: { error: "order_not_modifiable" } });
    await minute();

    // —— 收尾：撤光、平仓 ——
    const cleanup = await approve<HlCancelResult>(
      "cleanupCancel",
      await propose("cleanupCancel", "cancel", { all: true, coin: "ETH" }),
    );
    expect(cleanup).toMatchObject({ ok: true });
    const flatten = await approve<HlOrderResult>(
      "flatten",
      (await orders.requestClose({ coin: "ETH" }, context())).output as AwaitingApprovalOutput,
    );
    expect(flatten).toMatchObject({ ok: true, status: "filled" });
    evidence["finalOpenOrders"] = await post("info", { type: "frontendOpenOrders", user: master });
    evidence["finalState"] = await post("info", { type: "clearinghouseState", user: master });

    const out = process.env["BOT_TESTNET_EVIDENCE"];
    if (out !== undefined) writeFileSync(out, JSON.stringify(evidence, null, 2));
  }, 420_000);
});
