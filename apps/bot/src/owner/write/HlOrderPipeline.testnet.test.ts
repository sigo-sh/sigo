import { writeFileSync } from "node:fs";

import BigNumber from "bignumber.js";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput, ExecutedWithinPolicyOutput } from "@sigla/bot/server";
import { createInfoClient, type Address } from "@sigla/shared-kernel/server";
import {
  createHlAgentApprovalGateway,
  createHlOrderGateway,
  createHyperliquidReaders,
  DEFAULT_TRADING_POLICY,
  DelegationService,
  deriveDelegationKek,
  hlCloidOf,
  HlOrderPipeline,
  HlWriteLane,
  parseAttestationKey,
  readRoutineAutoTradeBudget,
  type HlOrderResult,
} from "@sigla/trade-execution/server";
import { signAgentApprovalForTest } from "@sigla/trade-execution/testing";

import { SCHEDULE, seedBot, setup } from "../../../tests/testing/ownerStoresHarness";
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

// 签名活路径真 testnet 实测（SIGLA-1832 AC6）：一次性 master（DEV_WALLET_PK 经 Core `sendAsset` 入金 + 自己批 builder fee）→
// 委托授权激活（真 approveAgent）→ 写管线 `request` 建审批 → 批准 → 委托 key 签名、注入 builder 下真单 → 链上按 cloid 回读核实；
// spot 买入后卖回，perp 开仓后 reduce-only 平掉（账户不留仓）。默认跳过；打真网要显式开：
//
//   BOT_TESTNET_LIVE=1 DEV_WALLET_PK=<资金钱包私钥> BOT_TESTNET_EVIDENCE=<证据 JSON> \
//     pnpm -F @sigla/bot exec vitest run src/application/write/HlOrderPipeline.testnet.test.ts
//
// 🔒 私钥只按变量名读，不打印；证据只有地址 / oid / cloid / 成交价与 HL 原文。

const LIVE = process.env["BOT_TESTNET_LIVE"] === "1";
const FUNDER_KEY = process.env["DEV_WALLET_PK"];

describe.skipIf(!LIVE)("HlOrderPipeline × HL testnet", () => {
  it("一次性 master：spot 买入 → 卖回、perp 开仓 → reduce-only 平仓，全部经审批 + 委托 key 签名，链上按 cloid 核实", async () => {
    if (!FUNDER_KEY) throw new Error("DEV_WALLET_PK is required for the live testnet run");
    const masterKey = generatePrivateKey();
    const master = privateKeyToAccount(masterKey).address.toLowerCase() as Address;
    const evidence: Record<string, unknown> = { master };
    evidence["fund"] = await fund(FUNDER_KEY as `0x${string}`, master, "40");
    expect(evidence["fund"]).toMatchObject({ status: "ok" });
    evidence["builderFee"] = await approveBuilderFee(masterKey);
    expect(evidence["builderFee"]).toMatchObject({ status: "ok" });
    evidence["toPerp"] = await toPerp(masterKey, "20");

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
      executors: { hl__place_order: (approval) => pipeline.execute(approval) },
      recoverers: { hl__place_order: (approval) => pipeline.recover(approval) },
      onResolved: () => undefined,
      now: () => new Date(),
    });
    const pipeline = new HlOrderPipeline({
      executions: repos.executions,
      audit: repos.audit,
      claims: executionClaims(repos),
      approvals: () => approvals.authority,
      readers: async () => createHyperliquidReaders(createInfoClient(config)),
      signing: delegations,
      gateway: createHlOrderGateway(),
      settings: () => repos.tradingPolicy.get(),
      deploymentNetwork: "testnet",
      onRoutineApproval: async (approval, reasons) => {
        routineInbox.push({ approvalId: approval.id, reasons });
      },
      lane: new HlWriteLane(() => new Date()),
      now: () => new Date(),
    });
    const routineInbox: { approvalId: string; reasons: readonly string[] }[] = [];
    let call = 0;
    const placeAndApprove = async (label: string, input: Record<string, unknown>) => {
      call += 1;
      const requested = await pipeline.request(input, {
        botId: bot.botId,
        owner: master,
        runId: null,
        source: "user",
        toolCallId: `live_${String(call)}`,
        taintSources: [],
        customEndpointContext: false,
      });
      if (!requested.ok) throw new Error(`${label}: ${JSON.stringify(requested.output)}`);
      const { approvalId, preview } = requested.output as AwaitingApprovalOutput;
      const answered = await approvals.answer(bot.botId, approvalId, true, "mobile");
      if (!answered.ok) throw new Error(`${label}: ${answered.error}`);
      const result = answered.approval.result as HlOrderResult;
      const cloid = await hlCloidOf(approvalId);
      const onChain = await post("info", { type: "orderStatus", user: master, oid: cloid });
      evidence[label] = {
        approvalId,
        status: answered.approval.status,
        preview,
        result,
        orderStatus: onChain,
        audit: repos.audit.listByApproval(approvalId).map((event) => event.stage),
      };
      return { result, onChain, cloid };
    };

    // spot：PURR/USDC 市价买 18 USDC，再按成交量卖回。不用 HYPE：testnet 上它约 3124 USDC，szDecimals 2，最小一手就要 31 USDC，
    // 超过这里给 spot 的 20 USDC。PURR szDecimals 0、约 4.6 USDC，向下取整后仍高于 $10 下限。
    const spotBuy = await placeAndApprove("spotBuy", {
      coin: "PURR",
      marketType: "spot",
      side: "buy",
      notionalUsd: "18",
      orderType: "market",
    });
    expect(spotBuy.result).toMatchObject({ ok: true, status: "filled", cloid: spotBuy.cloid });
    expect(spotBuy.onChain).toMatchObject({ status: "order", order: { status: "filled" } });
    if (spotBuy.result.ok && spotBuy.result.status === "filled") {
      const spotSell = await placeAndApprove("spotSell", {
        coin: "PURR",
        marketType: "spot",
        side: "sell",
        size: spotBuy.result.filledSize,
        orderType: "market",
      });
      expect(spotSell.result).toMatchObject({ ok: true, status: "filled" });
    }

    // perp：ETH 市价开多 12 USDC，再 reduce-only 平掉
    const perpOpen = await placeAndApprove("perpOpen", {
      coin: "ETH",
      side: "buy",
      notionalUsd: "12",
      orderType: "market",
    });
    expect(perpOpen.result).toMatchObject({ ok: true, status: "filled" });
    if (perpOpen.result.ok && perpOpen.result.status === "filled") {
      const perpClose = await placeAndApprove("perpClose", {
        coin: "ETH",
        side: "sell",
        size: perpOpen.result.filledSize,
        orderType: "market",
        reduceOnly: true,
      });
      expect(perpClose.result).toMatchObject({ ok: true, status: "filled" });
    }

    // 远离市价的限价单被价格保护挡下（不建审批、不碰链）
    const guarded = await pipeline.request(
      { coin: "ETH", side: "buy", size: "0.01", orderType: "limit", limitPx: "999999" },
      {
        botId: bot.botId,
        owner: master,
        runId: null,
        source: "user",
        toolCallId: "live_guard",
        taintSources: [],
        customEndpointContext: false,
      },
    );
    evidence["priceProtection"] = guarded.output;
    expect(guarded).toMatchObject({ ok: false, output: { error: "price_protection" } });

    // SIGLA-1833：闸内自动档——额度内不经人审直接下单（策略放行），链上核实；再挂一张限价单后拉下 kill switch：新意图被拒、
    // 簿上的挂单原样还在（kill switch 不碰链）
    repos.tradingPolicy.savePolicy({ ...DEFAULT_TRADING_POLICY, mode: "auto" });
    // 闸内自动放行要求 Run 的模型来源是预设（ADR-0241 §5）
    const presetRun = repos.runs.start({
      botId: bot.botId,
      source: "user",
      routineId: null,
      modelSlot: "chat",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      hits: null,
      firstMessageId: null,
    });
    const auto = async (label: string, input: Record<string, unknown>) => {
      call += 1;
      const requested = await pipeline.request(input, {
        botId: bot.botId,
        owner: master,
        runId: presetRun.runId,
        source: "user",
        toolCallId: `live_${String(call)}`,
        taintSources: [],
        customEndpointContext: false,
      });
      if (!requested.ok) throw new Error(`${label}: ${JSON.stringify(requested.output)}`);
      const output = requested.output as ExecutedWithinPolicyOutput;
      const cloid = await hlCloidOf(output.approvalId);
      const onChain = await post("info", { type: "orderStatus", user: master, oid: cloid });
      evidence[label] = {
        status: output.status,
        approval: repos.approvals.get(output.approvalId),
        orderStatus: onChain,
        audit: repos.audit.listByApproval(output.approvalId).map((event) => event.stage),
      };
      return { output, onChain, cloid };
    };
    const autoOpen = await auto("autoPerpOpen", {
      coin: "ETH",
      side: "buy",
      notionalUsd: "12",
      orderType: "market",
    });
    expect(autoOpen.output).toMatchObject({
      status: "executed_within_policy",
      approvalStatus: "executed",
      result: { ok: true, status: "filled" },
    });
    expect(repos.approvals.get(autoOpen.output.approvalId)?.decidedBy).toBe("policy");
    expect(autoOpen.onChain).toMatchObject({ status: "order", order: { status: "filled" } });
    const opened = autoOpen.output.result as HlOrderResult;
    if (opened.ok && opened.status === "filled") {
      const autoClose = await auto("autoPerpClose", {
        coin: "ETH",
        side: "sell",
        size: opened.filledSize,
        orderType: "market",
        reduceOnly: true,
      });
      expect(autoClose.output).toMatchObject({ result: { ok: true, status: "filled" } });
    }
    // SIGLA-1835：Routine 自动写四条件——预算 $25 的 Routine：开仓 + 平仓两笔自动执行（花掉约 $24），余额不足 $10 ⇒ 第三笔停自动写、
    // 转人审进 inbox（推送回调），用户在 inbox 批准后才下单；最后 reduce-only 平掉
    const routine = repos.routines.create({
      botId: bot.botId,
      name: "Live DCA",
      task: "buy ETH",
      trigger: SCHEDULE,
      modelSlot: "chat",
      enabled: true,
      nextFireAt: null,
    });
    // 「允许自动下单」预算 $25：授权住执行环境（SIG-91）
    repos.routineGrants.set(routine.routineId, "25");
    const routineRun = repos.runs.start({
      botId: bot.botId,
      source: "routine",
      routineId: routine.routineId,
      modelSlot: "chat",
      modelAccess: "byok",
      provider: "deepseek",
      modelId: "deepseek-v4-flash",
      hits: null,
      firstMessageId: null,
    });
    const fromRoutine = async (label: string, input: Record<string, unknown>) => {
      call += 1;
      const requested = await pipeline.request(input, {
        botId: bot.botId,
        owner: master,
        runId: routineRun.runId,
        source: "routine",
        toolCallId: `live_${String(call)}`,
        taintSources: [],
        customEndpointContext: false,
      });
      if (!requested.ok) throw new Error(`${label}: ${JSON.stringify(requested.output)}`);
      return requested.output as ExecutedWithinPolicyOutput | AwaitingApprovalOutput;
    };
    const onChainOf = async (approvalId: string) =>
      post("info", { type: "orderStatus", user: master, oid: await hlCloidOf(approvalId) });
    const routineOpen = (await fromRoutine("routineAutoOpen", {
      coin: "ETH",
      side: "buy",
      notionalUsd: "12",
      orderType: "market",
    })) as ExecutedWithinPolicyOutput;
    expect(routineOpen).toMatchObject({
      status: "executed_within_policy",
      result: { ok: true, status: "filled" },
    });
    const routineOpened = routineOpen.result as HlOrderResult;
    if (!routineOpened.ok || routineOpened.status !== "filled") throw new Error("routine open");
    const routineClose = (await fromRoutine("routineAutoClose", {
      coin: "ETH",
      side: "sell",
      size: routineOpened.filledSize,
      orderType: "market",
      reduceOnly: true,
    })) as ExecutedWithinPolicyOutput;
    expect(routineClose).toMatchObject({
      status: "executed_within_policy",
      result: { ok: true, status: "filled" },
    });
    const budgetAfterAuto = readRoutineAutoTradeBudget(repos.executions, {
      routineId: routine.routineId,
      autoTrade: repos.routineGrants.get(routine.routineId),
    });
    const exhausted = (await fromRoutine("routineExhausted", {
      coin: "ETH",
      side: "buy",
      notionalUsd: "12",
      orderType: "market",
    })) as AwaitingApprovalOutput;
    expect(exhausted).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["routine_budget_exhausted"],
    });
    expect(routineInbox).toEqual([
      { approvalId: exhausted.approvalId, reasons: ["routine_budget_exhausted"] },
    ]);
    const beforeApprove = await onChainOf(exhausted.approvalId);
    const inboxApproved = await approvals.answer(bot.botId, exhausted.approvalId, true, "web");
    if (!inboxApproved.ok) throw new Error(inboxApproved.error);
    const inboxResult = inboxApproved.approval.result as HlOrderResult;
    expect(inboxResult).toMatchObject({ ok: true, status: "filled" });
    evidence["routine"] = {
      budgetUsd: "25",
      autoOpen: {
        approval: repos.approvals.get(routineOpen.approvalId),
        orderStatus: await onChainOf(routineOpen.approvalId),
      },
      autoClose: {
        approval: repos.approvals.get(routineClose.approvalId),
        orderStatus: await onChainOf(routineClose.approvalId),
      },
      budgetAfterAuto,
      exhausted: {
        output: exhausted,
        inbox: routineInbox,
        orderStatusBeforeApprove: beforeApprove,
      },
      inboxApproved: {
        approval: inboxApproved.approval,
        orderStatus: await onChainOf(exhausted.approvalId),
        audit: repos.audit.listByApproval(exhausted.approvalId).map((event) => event.stage),
      },
      budgetAfterInboxApproval: readRoutineAutoTradeBudget(repos.executions, {
        routineId: routine.routineId,
        autoTrade: repos.routineGrants.get(routine.routineId),
      }),
    };
    if (inboxResult.ok && inboxResult.status === "filled") {
      // 闸内自动档的聊天来源单：额度内直接执行
      const flatten = await auto("routineFlatten", {
        coin: "ETH",
        side: "sell",
        size: inboxResult.filledSize,
        orderType: "market",
        reduceOnly: true,
      });
      expect(flatten.output).toMatchObject({ result: { ok: true, status: "filled" } });
    }

    // 前面一分钟内已提交 10 个 L1 action：等滚动窗口过去，免得撞每分钟 action 底线
    await new Promise((resolve) => setTimeout(resolve, 61_000));
    // 挂单：mark 下方 3% 的限价买（有利方向，不触价格保护），挂在簿上
    const mark = new BigNumber((autoOpen.output.preview as { markPx: string }).markPx);
    const resting = await auto("autoRestingLimit", {
      coin: "ETH",
      side: "buy",
      notionalUsd: "12",
      orderType: "limit",
      limitPx: mark.times("0.97").toFixed(1),
    });
    expect(resting.output).toMatchObject({ result: { ok: true, status: "resting" } });
    repos.tradingPolicy.setKillSwitch(true, "web");
    const killed = await pipeline.request(
      { coin: "ETH", side: "buy", notionalUsd: "12", orderType: "market" },
      {
        botId: bot.botId,
        owner: master,
        runId: null,
        source: "user",
        toolCallId: "live_killed",
        taintSources: [],
        customEndpointContext: false,
      },
    );
    evidence["killSwitch"] = killed.output;
    expect(killed).toMatchObject({ ok: false, output: { error: "kill_switch" } });
    const afterKill = await post("info", { type: "orderStatus", user: master, oid: resting.cloid });
    evidence["restingAfterKillSwitch"] = afterKill;
    expect(afterKill).toMatchObject({ status: "order", order: { status: "open" } });

    const out = process.env["BOT_TESTNET_EVIDENCE"];
    if (out !== undefined) writeFileSync(out, JSON.stringify(evidence, null, 2));
  }, 180_000);
});
