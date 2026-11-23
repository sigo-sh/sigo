import type { Address } from "@sigla/shared-kernel/server";
import {
  DEFAULT_TRADING_POLICY,
  HlCancelPipeline,
  HlIsolatedMarginPipeline,
  HlLeveragePipeline,
  HlModifyPipeline,
  HlOrderPipeline,
  HlOrdersPipeline,
  HlPositionTpslPipeline,
  HlStrategyWrites,
  HlTwapPipeline,
  HlWriteLane,
  type Delegation,
  type HlWritePipelineDeps,
  type VenueWriteApproval,
  type WriteApprovalReason,
  type WriteSigning,
} from "@sigla/trade-execution/server";
import {
  activated,
  delegationHarness,
  FAKE_MASTER_ADDRESS,
  FakeHl,
} from "@sigla/trade-execution/testing";

import { setup as ownerDb, SCHEDULE, seedBot } from "../ownerStoresHarness";
import { executionApprovals, executionClaims, withTradeExecution } from "./tradeExecutionStores";

// 主缝（SIGLA-1832）：trade-execution 的写管线 + 执行环境的审批结算权威（`ExecutionApprovals`，SIG-88）+ bot 申报的来源事实（Run /
// Routine 现读）+ 真 schema（两个命名空间同库）+ 真仓储 + 真委托签名口（信封解密），只把 HL 换成内存替身（`FakeHl`，`@sigla/trade-execution/testing`）
//（行情 / orderStatus / `/exchange`）。「DO 驱逐」= 执行卡在途中永不返回，再在同一份存储上起新的服务实例（内存里的在途登记随旧实例消失）。

export const OWNER = FAKE_MASTER_ADDRESS as Address;

export { FakeHl, statuses } from "@sigla/trade-execution/testing";

export async function setup() {
  const d = delegationHarness(withTradeExecution(ownerDb("2026-10-31T00:00:00.000Z")));
  await activated(d);
  // 仓储时钟（执行账本的 submitted_at）与写管线时钟对齐到同一刻：用量窗口按它算
  d.tick(Date.parse("2026-10-31T00:10:00.000Z") - d.now().getTime());
  const bot = seedBot(d.repos);
  const hl = new FakeHl();
  const resolved: string[] = [];
  /** Routine 来源转人审时投的 inbox + 推送。 */
  const routineApprovals: {
    approval: VenueWriteApproval;
    reasons: readonly WriteApprovalReason[];
  }[] = [];
  /** KV `computer.placeOrdersMax` 的现值（批量下单笔数上限）。 */
  let maxOrders = 10;
  const setMaxOrders = (value: number) => {
    maxOrders = value;
  };
  /** 一个「所有者 DO 实例」：审批服务 + 写管线（重启 = 再调一次，存储不变）。 */
  const instance = (signing: WriteSigning = d.service) => {
    const approvals = executionApprovals({
      repository: d.repos.executionApprovals,
      routineOf: (runId) => (runId === null ? null : (d.repos.runs.get(runId)?.routineId ?? null)),
      executors: {
        hl__place_order: (approval) => pipeline.execute(approval),
        hl__close_position: (approval) => pipeline.execute(approval),
        hl__cancel_orders: (approval) => cancels.execute(approval),
        hl__modify_order: (approval) => modifies.execute(approval),
        hl__set_position_tpsl: (approval) => positionTpsl.execute(approval),
        hl__place_twap: (approval) => twaps.execute(approval),
        hl__adjust_isolated_margin: (approval) => margins.execute(approval),
        hl__set_leverage: (approval) => leverages.execute(approval),
        hl__place_orders: (approval) => batches.execute(approval),
      },
      recoverers: {
        hl__place_order: (approval) => pipeline.recover(approval),
        hl__close_position: (approval) => pipeline.recover(approval),
        hl__cancel_orders: (approval) => cancels.recover(approval),
        hl__modify_order: (approval) => modifies.recover(approval),
        hl__set_position_tpsl: (approval) => positionTpsl.recover(approval),
        hl__place_twap: (approval) => twaps.recover(approval),
        hl__adjust_isolated_margin: (approval) => margins.recover(approval),
        hl__set_leverage: (approval) => leverages.recover(approval),
        hl__place_orders: (approval) => batches.recover(approval),
      },
      onResolved: (approval) => resolved.push(approval.id),
      now: () => new Date("2026-10-31T00:10:00.000Z"),
    });
    const deps: HlWritePipelineDeps = {
      executions: d.repos.executions,
      audit: d.repos.audit,
      approvals: () => approvals.authority,
      readers: async () => hl.readers(),
      signing,
      gateway: hl,
      claims: executionClaims(d.repos),
      settings: () => d.repos.tradingPolicy.get(),
      deploymentNetwork: "testnet",
      onRoutineApproval: async (approval, reasons) => {
        routineApprovals.push({ approval, reasons });
      },
      lane: new HlWriteLane(() => new Date("2026-10-31T00:10:00.000Z")),
      now: () => new Date("2026-10-31T00:10:00.000Z"),
      readBackDelayMs: 0,
    };
    const pipeline = new HlOrderPipeline(deps);
    const cancels = new HlCancelPipeline(deps);
    const modifies = new HlModifyPipeline(deps);
    const positionTpsl = new HlPositionTpslPipeline(deps);
    const twaps = new HlTwapPipeline(deps);
    const margins = new HlIsolatedMarginPipeline(deps);
    const leverages = new HlLeveragePipeline(deps);
    const batches = new HlOrdersPipeline({ ...deps, maxOrders: async () => maxOrders });
    /** strategy 实盘部署的写入口（SIGLA-2041）；`delegations` 换掉委托现状（续签在途 / 没有委托）。 */
    const strategyWith = (
      delegations: () => readonly Delegation[] = () => d.service.view().delegations,
    ) =>
      new HlStrategyWrites({
        approvals: () => approvals.authority,
        lane: deps.lane,
        delegations,
        settings: deps.settings,
        deploymentNetwork: "testnet",
        // 名册闸（SIG-90）不是这组测试的对象：一律放行（名册本身的用例在 contexts/trade-execution 与 apps/execution）
        liveRoster: () => ({ kind: "allow" }),
        now: deps.now,
        orders: pipeline,
        positionTpsl,
        cancels,
        leverages,
      });
    return {
      strategy: strategyWith(),
      strategyWith,
      pipeline,
      cancels,
      modifies,
      positionTpsl,
      twaps,
      margins,
      leverages,
      batches,
      approvals,
    };
  };
  /** 聊天来源的 Run；缺省预设服务商，闸按 Run 的模型来源判（ADR-0241 §5）。 */
  const chatRun = (provider = "deepseek") =>
    d.repos.runs.start({
      botId: bot.botId,
      source: "user",
      routineId: null,
      modelSlot: "chat",
      modelAccess: "byok",
      provider,
      modelId: "fake",
      hits: null,
      firstMessageId: null,
    });
  const presetRunId = chatRun().runId;
  const place = async (
    pipeline: HlOrderPipeline,
    input: Record<string, unknown> = {
      coin: "btc",
      side: "buy",
      notionalUsd: "300",
      orderType: "market",
    },
  ) =>
    pipeline.request(input, {
      botId: bot.botId,
      owner: OWNER,
      runId: presetRunId,
      source: "user",
      toolCallId: "call_1",
      taintSources: [],
      customEndpointContext: false,
    });
  const autoMode = (patch: Partial<typeof DEFAULT_TRADING_POLICY> = {}) =>
    d.repos.tradingPolicy.savePolicy({ ...DEFAULT_TRADING_POLICY, mode: "auto", ...patch });
  /** 一条 Routine + 它触发的一个 Run；`budgetUsd` = 「允许自动下单」的预算（null = 没开）。 */
  const routineRun = (budgetUsd: string | null, provider = "deepseek") => {
    const routine = d.repos.routines.create({
      botId: bot.botId,
      name: "DCA",
      task: "buy BTC",
      trigger: SCHEDULE,
      modelSlot: "chat",
      enabled: true,
      nextFireAt: null,
    });
    // 「允许自动下单」住执行环境的授权表（SIG-91）
    if (budgetUsd !== null) d.repos.routineGrants.set(routine.routineId, budgetUsd);
    const run = d.repos.runs.start({
      botId: bot.botId,
      source: "routine",
      routineId: routine.routineId,
      modelSlot: "chat",
      modelAccess: "byok",
      provider,
      modelId: "fake",
      hits: null,
      firstMessageId: "m_routine",
    });
    return { routine, run };
  };
  /** 用户来源的写 tool 调用上下文。 */
  const userContext = (toolCallId = "call_1") => ({
    botId: bot.botId,
    owner: OWNER,
    runId: presetRunId,
    source: "user" as const,
    toolCallId,
    taintSources: [],
    customEndpointContext: false,
  });
  const placeFromRoutine = (
    pipeline: HlOrderPipeline,
    runId: string,
    input: Record<string, unknown>,
    tainted = false,
  ) =>
    pipeline.request(input, {
      botId: bot.botId,
      owner: OWNER,
      runId,
      source: "routine",
      toolCallId: `call_${String(Math.random())}`,
      taintSources: tainted ? [{ kind: "web" as const, ref: "example.com" }] : [],
      customEndpointContext: false,
    });
  return {
    d,
    bot,
    hl,
    instance,
    place,
    resolved,
    autoMode,
    chatRun,
    routineRun,
    placeFromRoutine,
    routineApprovals,
    userContext,
    setMaxOrders,
  };
}

export async function waitFor(done: () => boolean): Promise<void> {
  for (let i = 0; i < 200; i += 1) {
    if (done()) return;
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
  throw new Error("timed out waiting");
}
