import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput, ExecutedWithinPolicyOutput } from "@sigla/bot/server";
import { COMPUTER_EXEC_TOOL, DESKTOP_RUN_TOOL } from "@sigla/execution-target/server";
import {
  DEFAULT_TRADING_POLICY,
  hlCloidOf,
  readRoutineAutoTradeBudget,
  VENUE_WRITE_APPROVAL_TTL_MS,
  type HlOrderResult,
  type WriteSigning,
} from "@sigla/trade-execution/server";
import { DELEGATE_ADDRESS, FAKE_MASTER_ADDRESS } from "@sigla/trade-execution/testing";

import { OWNER, setup, waitFor } from "../../../tests/testing/write/hlWriteHarness";

// 主缝（SIGLA-1832）：真 schema + 真仓储 + 真委托签名口（信封解密）+ 真审批服务，只把 HL 换成内存替身（行情 / orderStatus /
// `/exchange`），替身与装配见 `__fixtures__/hlWriteHarness.ts`。

describe("HlOrderPipeline", () => {
  it("意图 → 报价 → 闸 → 审批：tool 只回 awaiting_approval + 报价预览，不碰签名、不发单", async () => {
    const t = await setup();
    const { pipeline } = t.instance();
    const outcome = await t.place(pipeline);
    expect(outcome.ok).toBe(true);
    const output = outcome.output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      kind: "venue_write",
      reasonCodes: ["per_trade_confirmation", "exceeds_order_notional"],
      intent: {
        venue: "hl",
        network: "testnet",
        account: FAKE_MASTER_ADDRESS,
        coin: "BTC",
        side: "buy",
        notionalUsd: "300",
        orderType: "market",
        tif: "Ioc",
      },
      preview: {
        markPx: "100000",
        price: "103000",
        size: "0.003",
        notionalUsd: "300.00",
        maxSize: "0.004",
      },
      deadline: new Date(
        Date.parse("2026-10-31T00:10:00.000Z") + VENUE_WRITE_APPROVAL_TTL_MS.user,
      ).toISOString(),
    });
    expect(t.hl.placed).toHaveLength(0);
    expect(t.d.repos.executions.listByApproval(output.approvalId)).toEqual([]);
  });

  it("批准 → 现价重报 → 委托 key 签名提交（cloid 由 approvalId 派生）→ 回执 executed + 审计六段", async () => {
    const t = await setup();
    const { pipeline, approvals } = t.instance();
    const { approvalId } = (await t.place(pipeline)).output as AwaitingApprovalOutput;
    t.hl.mark = "100100";
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(answered).toMatchObject({ ok: true, approval: { status: "executed" } });
    const result = (answered as { approval: { result: HlOrderResult } }).approval.result;
    const cloid = await hlCloidOf(approvalId);
    expect(result).toMatchObject({
      ok: true,
      status: "filled",
      cloid,
      filledSize: "0.00299",
      avgPx: "100120",
      quote: { markPx: "100100", size: "0.00299" },
    });
    expect(t.hl.placed).toHaveLength(1);
    expect(t.hl.placed[0]).toMatchObject({
      cloid,
      network: "testnet",
      wire: { asset: 0, grouping: "na" },
    });
    // 签名者是委托 key（不是 master）
    expect(t.hl.placed[0]!.account.address.toLowerCase()).toBe(DELEGATE_ADDRESS);
    expect(t.d.repos.executions.get(cloid)).toMatchObject({ status: "settled" });
    expect(t.d.repos.audit.listByApproval(approvalId).map((event) => event.stage)).toEqual([
      "intent_created",
      "quoted",
      "gated",
      "approved",
      "requoted",
      "submitted",
      "settled",
    ]);
  });

  it("驱逐发生在提交之后：新实例按 cloid 回读收口为 executed，不重发", async () => {
    const t = await setup();
    const first = t.instance();
    const { approvalId } = (await t.place(first.pipeline)).output as AwaitingApprovalOutput;
    t.hl.next = "hang";
    void first.approvals.answer(t.bot.botId, approvalId, true, "mobile");
    await waitFor(() => t.hl.placed.length === 1);

    const restarted = t.instance();
    expect(await restarted.approvals.recoverInterrupted()).toBe(1);
    const approval = t.d.repos.approvals.get(approvalId)!;
    expect(approval).toMatchObject({ status: "executed", result: { ok: true, status: "resting" } });
    expect(t.hl.placed).toHaveLength(1);
    expect(t.d.repos.executions.listByApproval(approvalId)[0]).toMatchObject({ status: "settled" });
  });

  it("驱逐发生在提交之前（账本 pending）：收口为 failed「没发出」，不补发", async () => {
    const t = await setup();
    const stuck: WriteSigning = {
      signing: (venue) => t.d.service.signing(venue),
      withSigner: () => new Promise(() => undefined),
    };
    const first = t.instance(stuck);
    const { approvalId } = (await t.place(first.pipeline)).output as AwaitingApprovalOutput;
    void first.approvals.answer(t.bot.botId, approvalId, true, "mobile");
    await waitFor(() => t.d.repos.executions.listByApproval(approvalId)[0]?.status === "pending");

    const restarted = t.instance();
    expect(await restarted.approvals.recoverInterrupted()).toBe(1);
    expect(t.d.repos.approvals.get(approvalId)).toMatchObject({
      status: "failed",
      result: { ok: false, error: "internal" },
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("结果未知：只按 cloid 回读；查不到即 unresolved（提示核实），不重发", async () => {
    const t = await setup();
    const { pipeline, approvals } = t.instance();
    const { approvalId } = (await t.place(pipeline)).output as AwaitingApprovalOutput;
    t.hl.next = "unknown_not_received";
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(answered).toMatchObject({
      ok: true,
      approval: { status: "failed", result: { ok: false, error: "submission_unresolved" } },
    });
    expect(t.hl.placed).toHaveLength(1);
    expect(t.d.repos.executions.listByApproval(approvalId)[0]).toMatchObject({
      status: "unresolved",
    });
    // 再次收口（如 deadline 到点）仍不重发，原样回结论
    expect(await t.instance().approvals.recoverInterrupted()).toBe(0);
    expect(t.hl.placed).toHaveLength(1);
  });

  it("HL 拒单 insufficient_margin → 可操作提示附该方向可开量", async () => {
    const t = await setup();
    const { pipeline, approvals } = t.instance();
    const { approvalId } = (await t.place(pipeline)).output as AwaitingApprovalOutput;
    t.hl.next = "insufficient_margin";
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    const result = (answered as { approval: { result: HlOrderResult } }).approval.result;
    expect(result).toMatchObject({ ok: false, error: "insufficient_margin", maxSize: "0.004" });
    expect(result.message).toContain("at most 0.004 BTC can be bought");
  });

  it("批准时价格已走出价格保护：重跑闸即 failed price_protection，不发单", async () => {
    const t = await setup();
    const { pipeline, approvals } = t.instance();
    const { approvalId } = (
      await t.place(pipeline, {
        coin: "BTC",
        side: "buy",
        size: "0.001",
        orderType: "limit",
        limitPx: "101000",
      })
    ).output as AwaitingApprovalOutput;
    t.hl.mark = "95000";
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(answered).toMatchObject({
      ok: true,
      approval: { status: "failed", result: { ok: false, error: "price_protection" } },
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("市价单批准时 mark 已不利漂移超价格保护：failed price_moved，不发单", async () => {
    const t = await setup();
    const { pipeline, approvals } = t.instance();
    const { approvalId } = (await t.place(pipeline)).output as AwaitingApprovalOutput;
    t.hl.mark = "106000";
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(answered).toMatchObject({
      ok: true,
      approval: { status: "failed", result: { ok: false, error: "price_moved" } },
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("没有 active 委托授权 → delegation_required，不建审批", async () => {
    const t = await setup();
    const none: WriteSigning = { signing: () => null, withSigner: async () => null };
    const outcome = await t.place(t.instance(none).pipeline);
    expect(outcome).toMatchObject({ ok: false, output: { error: "delegation_required" } });
  });

  it("闸 deny（开仓低于 $10）→ 直接回错误码，不建审批", async () => {
    const t = await setup();
    const outcome = await t.place(t.instance().pipeline, {
      coin: "BTC",
      side: "buy",
      notionalUsd: "5",
      orderType: "market",
    });
    expect(outcome).toMatchObject({ ok: false, output: { error: "below_min_notional" } });
  });
});

describe("HlOrderPipeline · 闸内自动档与不可关底线（SIGLA-1833）", () => {
  const SMALL = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };

  it("闸内自动档：额度内的意图不经人审直接执行（审批由 policy 放行；回执锚点归 bot 投影，SIG-88），tool 回结果", async () => {
    const t = await setup();
    t.autoMode();
    const outcome = await t.place(t.instance().pipeline, SMALL);
    const output = outcome.output as ExecutedWithinPolicyOutput;
    expect(output).toMatchObject({
      status: "executed_within_policy",
      approvalStatus: "executed",
      result: { ok: true, status: "filled" },
    });
    expect(t.hl.placed).toHaveLength(1);
    expect(t.d.repos.approvals.get(output.approvalId)).toMatchObject({
      status: "executed",
      decidedBy: "policy",
      reasonCodes: [],
    });
    expect(t.d.repos.audit.listByApproval(output.approvalId).map((e) => e.stage)).toEqual([
      "intent_created",
      "quoted",
      "gated",
      "approved",
      "requoted",
      "submitted",
      "settled",
    ]);
  });

  it("闸内自动档：超单笔额度转人审（不发单），确认后才执行", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline, approvals } = t.instance();
    const output = (await t.place(pipeline)).output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["exceeds_order_notional"],
    });
    expect(t.hl.placed).toHaveLength(0);
    await approvals.answer(t.bot.botId, output.approvalId, true, "mobile");
    expect(t.hl.placed).toHaveLength(1);
  });

  it("闸内自动档：当日累计 notional 越界转人审——已执行的自动单计入用量", async () => {
    const t = await setup();
    t.autoMode({ maxDailyNotionalUsd: "120" });
    const { pipeline } = t.instance();
    expect((await t.place(pipeline, SMALL)).output).toMatchObject({
      status: "executed_within_policy",
    });
    expect((await t.place(pipeline, { ...SMALL, notionalUsd: "60" })).output).toMatchObject({
      status: "executed_within_policy",
    });
    // 已用 ~110，再 50 越过 120
    expect((await t.place(pipeline, { ...SMALL, notionalUsd: "51" })).output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["exceeds_daily_notional"],
    });
    expect(t.hl.placed).toHaveLength(2);
  });

  it("闸内自动档：Routine 来源 / 污染上下文仍进审批", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    const base = {
      botId: t.bot.botId,
      owner: OWNER,
      runId: t.chatRun().runId,
      toolCallId: "call_r",
      customEndpointContext: false,
    };
    expect(
      (await pipeline.request(SMALL, { ...base, source: "routine", taintSources: [] })).output,
    ).toMatchObject({ status: "awaiting_approval", reasonCodes: ["routine_not_opted_in"] });
    expect(
      (
        await pipeline.request(
          { ...SMALL, notionalUsd: "51" },
          { ...base, source: "user", taintSources: [{ kind: "web", ref: "example.com" }] },
        )
      ).output,
    ).toMatchObject({ status: "awaiting_approval", reasonCodes: ["tainted_context"] });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("用过云电脑的 Run（SIGLA-2208）：来源标注服务端判定、不进 intentHash，自动档下仍转审批", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    const run = t.chatRun();
    // thinkRuntime 在 computer__* 落盘时一并打 readUntrusted / tainted（ADR-0256 §4）
    t.d.repos.runs.appendToolCall(
      {
        runId: run.runId,
        tool: COMPUTER_EXEC_TOOL,
        ok: true,
        errorCode: null,
        durationMs: 5,
        hlWeight: 0,
        sourceUrls: null,
      },
      { isSearch: false, taintSources: [{ kind: "computer", ref: COMPUTER_EXEC_TOOL }] },
    );
    const taintedRun = t.d.repos.runs.get(run.runId)!;
    expect(taintedRun.tainted).toBe(true);
    const context = {
      botId: t.bot.botId,
      owner: OWNER,
      runId: run.runId,
      source: "user" as const,
      toolCallId: "call_computer",
      taintSources: taintedRun.taintSources,
      customEndpointContext: false,
    };
    const output = (await pipeline.request(SMALL, context)).output as AwaitingApprovalOutput;
    // 自动档也不放行：污染 Run 的写意图恒需人审（ADR-0218 §7 / ADR-0256 §4）
    expect(output).toMatchObject({
      status: "awaiting_approval",
      executionTargets: ["computer"],
      reasonCodes: ["tainted_context"],
      // 资金写确认卡列「本次读过：…」（ADR-0292 §1）：来源随审批落库、进即时输出
      taintSources: [{ kind: "computer", ref: COMPUTER_EXEC_TOOL }],
    });
    expect(t.d.repos.approvals.get(output.approvalId)?.taintSources).toEqual([
      { kind: "computer", ref: COMPUTER_EXEC_TOOL },
    ]);
    expect(t.hl.placed).toHaveLength(0);
    const intentEvent = t.d.repos.audit
      .listByApproval(output.approvalId)
      .find((event) => event.stage === "intent_created");
    expect(intentEvent?.detail["executionTargets"]).toEqual(["computer"]);

    // 同一意图换个没用过云电脑的 Run 再提：哈希不含来源标注，复用同一张卡
    const clean = t.chatRun();
    const duplicate = (
      await pipeline.request(SMALL, { ...context, runId: clean.runId, taintSources: [] })
    ).output as AwaitingApprovalOutput;
    expect(duplicate).toMatchObject({ duplicate: true, executionTargets: [] });
    expect(duplicate.approvalId).toBe(output.approvalId);
    expect(t.d.repos.approvals.listUnresolved(t.bot.botId)).toHaveLength(1);

    // 同一轮并行发起、还没落 run_tool_calls 的 computer__exec 也要算进来（SIGLA-2208 staging 实测的竞态）
    const racing = t.chatRun();
    const inFlight = (
      await pipeline.request(
        { ...SMALL, notionalUsd: "51" },
        {
          ...context,
          runId: racing.runId,
          taintSources: [{ kind: "web", ref: "example.com" }],
          inFlightTools: [COMPUTER_EXEC_TOOL],
        },
      )
    ).output as AwaitingApprovalOutput;
    expect(inFlight.executionTargets).toEqual(["computer"]);
  });

  it("用过你的电脑（SIGLA-2258）：写意图 executionTargets 含 desktop、不进 intentHash，自动档下仍转审批", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    const run = t.chatRun();
    // `desktop__*` 恒为 untrusted 输出（ADR-0256 §4 / ADR-0261 §9），落盘时一并打 readUntrusted / tainted。
    t.d.repos.runs.appendToolCall(
      {
        runId: run.runId,
        tool: DESKTOP_RUN_TOOL,
        ok: true,
        errorCode: null,
        durationMs: 5,
        hlWeight: 0,
        sourceUrls: null,
      },
      { isSearch: false, taintSources: [{ kind: "desktop", ref: DESKTOP_RUN_TOOL }] },
    );
    const taintedRun = t.d.repos.runs.get(run.runId)!;
    expect(taintedRun.tainted).toBe(true);
    const context = {
      botId: t.bot.botId,
      owner: OWNER,
      runId: run.runId,
      source: "user" as const,
      toolCallId: "call_desktop",
      taintSources: taintedRun.taintSources,
      customEndpointContext: false,
    };
    const output = (await pipeline.request(SMALL, context)).output as AwaitingApprovalOutput;
    // 桌面输出产生的下单意图恒需人审（自动档也不放行）。
    expect(output).toMatchObject({
      status: "awaiting_approval",
      executionTargets: ["desktop"],
      reasonCodes: ["tainted_context"],
    });
    expect(t.hl.placed).toHaveLength(0);
    const intentEvent = t.d.repos.audit
      .listByApproval(output.approvalId)
      .find((event) => event.stage === "intent_created");
    expect(intentEvent?.detail["executionTargets"]).toEqual(["desktop"]);

    // 来源标注不进 intentHash：同一意图换个没用过你的电脑的 Run 再提，复用同一张卡。
    const clean = t.chatRun();
    const duplicate = (
      await pipeline.request(SMALL, { ...context, runId: clean.runId, taintSources: [] })
    ).output as AwaitingApprovalOutput;
    expect(duplicate).toMatchObject({ duplicate: true, executionTargets: [] });
    expect(duplicate.approvalId).toBe(output.approvalId);
  });

  it("kill switch：新写意图全拒（两档、含 reduce-only），批准已挂的卡也不执行；不碰链上已挂单", async () => {
    const t = await setup();
    const { pipeline, approvals } = t.instance();
    // 先挂一张单在簿上
    t.hl.next = "rest";
    const resting = (await t.place(pipeline)).output as AwaitingApprovalOutput;
    await approvals.answer(t.bot.botId, resting.approvalId, true, "mobile");
    const pending = (await t.place(pipeline, { ...SMALL, notionalUsd: "70" }))
      .output as AwaitingApprovalOutput;
    const onBook = [...t.hl.orders.values()];
    t.d.repos.tradingPolicy.setKillSwitch(true, "web");

    for (const input of [SMALL, { ...SMALL, side: "sell", reduceOnly: true }])
      expect(await t.place(pipeline, input)).toMatchObject({
        ok: false,
        output: { error: "kill_switch" },
      });
    t.autoMode();
    expect(await t.place(pipeline, SMALL)).toMatchObject({
      ok: false,
      output: { error: "kill_switch" },
    });
    expect(await approvals.answer(t.bot.botId, pending.approvalId, true, "mobile")).toMatchObject({
      ok: true,
      approval: { status: "failed", result: { ok: false, error: "kill_switch" } },
    });
    expect(t.hl.placed).toHaveLength(1);
    expect([...t.hl.orders.values()]).toEqual(onBook);
  });

  it("每分钟 action 上限：用满即拒（被 HL 拒掉的提交也算）", async () => {
    const t = await setup();
    t.autoMode({ perMinuteActionLimit: 2 });
    const { pipeline } = t.instance();
    t.hl.next = "insufficient_margin";
    await t.place(pipeline, SMALL);
    await t.place(pipeline, { ...SMALL, notionalUsd: "51" });
    expect(t.hl.placed).toHaveLength(2);
    expect(await t.place(pipeline, { ...SMALL, notionalUsd: "52" })).toMatchObject({
      ok: false,
      output: { error: "minute_action_limit" },
    });
    expect(t.hl.placed).toHaveLength(2);
  });

  it("每日 action 预算：用尽即拒（UTC 日内累计）", async () => {
    const t = await setup();
    t.autoMode({ dailyActionBudget: 2 });
    const { pipeline } = t.instance();
    await t.place(pipeline, SMALL);
    await t.place(pipeline, { ...SMALL, notionalUsd: "51" });
    expect(await t.place(pipeline, { ...SMALL, notionalUsd: "52" })).toMatchObject({
      ok: false,
      output: { error: "daily_action_budget" },
    });
    expect(t.hl.placed).toHaveLength(2);
  });

  it("闸内自动档：报价时在额度内、执行前现价重报越了单笔额度 → 不发单（超额必须人审）", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    // 0.00097 BTC：100000 时 $97（额度内），重报 104000 时 $100.88（越过 $100；漂移 4% 不触价格保护）
    t.hl.marks = ["100000", "104000"];
    const output = (
      await t.place(pipeline, { coin: "BTC", side: "buy", size: "0.00097", orderType: "market" })
    ).output as ExecutedWithinPolicyOutput;
    expect(output).toMatchObject({
      status: "executed_within_policy",
      approvalStatus: "failed",
      result: { ok: false, error: "price_moved" },
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("日亏上限：近 24 h 亏到线拒开仓、reduce-only 照常；读不到盈亏也拒开仓", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    t.hl.dayPnl = "-200";
    expect(await t.place(pipeline, SMALL)).toMatchObject({
      ok: false,
      output: { error: "daily_loss_limit" },
    });
    expect(
      (await t.place(pipeline, { ...SMALL, side: "sell", reduceOnly: true })).output,
    ).toMatchObject({ status: "executed_within_policy" });
    t.hl.dayPnl = null;
    expect(await t.place(pipeline, { ...SMALL, notionalUsd: "51" })).toMatchObject({
      ok: false,
      output: { error: "daily_loss_unknown" },
    });
  });
});

/** 等后台的 answer 跑到预期的一步（微任务里推进）。 */
describe("HlOrderPipeline · Routine 自动写四条件 + inbox 兜底（SIGLA-1835，ADR-0218 §5）", () => {
  const SMALL = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" };

  it("四条件全满足：Routine 单闸内自动执行，不进 inbox、不推送", async () => {
    const t = await setup();
    t.autoMode();
    const { run } = t.routineRun("200");
    const outcome = await t.placeFromRoutine(t.instance().pipeline, run.runId, SMALL);
    expect(outcome.output).toMatchObject({
      status: "executed_within_policy",
      result: { ok: true, status: "filled" },
    });
    expect(t.hl.placed).toHaveLength(1);
    expect(t.routineApprovals).toHaveLength(0);
  });

  it("缺 ①：没有 active 委托授权 → 照样报价建审批（部署网络），进 inbox + 推送，不发单", async () => {
    const t = await setup();
    t.autoMode();
    const { run } = t.routineRun("200");
    const { pipeline } = t.instance({ signing: () => null, withSigner: async () => null });
    const output = (await t.placeFromRoutine(pipeline, run.runId, SMALL))
      .output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["delegation_inactive"],
      intent: { network: "testnet" },
    });
    expect(t.hl.placed).toHaveLength(0);
    expect(t.routineApprovals.map((entry) => entry.reasons)).toEqual([["delegation_inactive"]]);
    expect(t.routineApprovals[0]!.approval.id).toBe(output.approvalId);
  });

  it("聊天来源没有委托授权仍直接拒（不建审批）", async () => {
    const t = await setup();
    const { pipeline } = t.instance({ signing: () => null, withSigner: async () => null });
    expect(await t.place(pipeline, SMALL)).toMatchObject({
      ok: false,
      output: { error: "delegation_required" },
    });
  });

  it("缺 ②：所有者在每笔确认档 → 进 inbox + 推送", async () => {
    const t = await setup();
    const { run } = t.routineRun("200");
    expect(
      (await t.placeFromRoutine(t.instance().pipeline, run.runId, SMALL)).output,
    ).toMatchObject({ status: "awaiting_approval", reasonCodes: ["per_trade_confirmation"] });
    expect(t.hl.placed).toHaveLength(0);
    expect(t.routineApprovals.map((entry) => entry.reasons)).toEqual([["per_trade_confirmation"]]);
  });

  it("缺 ③：Routine 没开「允许自动下单」→ 进 inbox + 推送", async () => {
    const t = await setup();
    t.autoMode();
    const { run } = t.routineRun(null);
    expect(
      (await t.placeFromRoutine(t.instance().pipeline, run.runId, SMALL)).output,
    ).toMatchObject({ status: "awaiting_approval", reasonCodes: ["routine_not_opted_in"] });
    expect(t.hl.placed).toHaveLength(0);
    expect(t.routineApprovals.map((entry) => entry.reasons)).toEqual([["routine_not_opted_in"]]);
  });

  it("缺 ④：Run 被污染 → 进 inbox + 推送", async () => {
    const t = await setup();
    t.autoMode();
    const { run } = t.routineRun("200");
    expect(
      (await t.placeFromRoutine(t.instance().pipeline, run.runId, SMALL, true)).output,
    ).toMatchObject({ status: "awaiting_approval", reasonCodes: ["tainted_context"] });
    expect(t.hl.placed).toHaveLength(0);
    expect(t.routineApprovals.map((entry) => entry.reasons)).toEqual([["tainted_context"]]);
  });

  it("预算耗尽：自动执行的单花预算，余额不够下一笔即停自动写——转人审进 inbox + 推送；人审批准的不花预算", async () => {
    const t = await setup();
    t.autoMode();
    const { routine, run } = t.routineRun("120");
    const { pipeline, approvals } = t.instance();
    expect((await t.placeFromRoutine(pipeline, run.runId, SMALL)).output).toMatchObject({
      status: "executed_within_policy",
    });
    expect(
      (await t.placeFromRoutine(pipeline, run.runId, { ...SMALL, notionalUsd: "60" })).output,
    ).toMatchObject({ status: "executed_within_policy" });
    // 已花 110，余 10：再 50 不够
    const output = (await t.placeFromRoutine(pipeline, run.runId, SMALL))
      .output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["routine_budget_exhausted"],
    });
    expect(t.hl.placed).toHaveLength(2);
    expect(t.routineApprovals.map((entry) => entry.reasons)).toEqual([
      ["routine_budget_exhausted"],
    ]);
    // 用户在 inbox 批准：照常执行，但不花 Routine 预算
    await approvals.answer(t.bot.botId, output.approvalId, true, "mobile");
    expect(t.hl.placed).toHaveLength(3);
    const autoTrade = t.d.repos.routineGrants.get(routine.routineId);
    expect(autoTrade).toMatchObject({ budgetUsd: "120" });
    expect(
      readRoutineAutoTradeBudget(t.d.repos.executions, { routineId: routine.routineId, autoTrade }),
    ).toEqual({
      budgetUsd: "120",
      spentUsd: "110",
      remainingUsd: "10",
      exhausted: false,
    });
  });

  it("复用同一意图的待确认卡不重复推送", async () => {
    const t = await setup();
    const { run } = t.routineRun(null);
    const { pipeline } = t.instance();
    await t.placeFromRoutine(pipeline, run.runId, SMALL);
    await t.placeFromRoutine(pipeline, run.runId, SMALL);
    expect(t.routineApprovals).toHaveLength(1);
  });
});

describe("HlOrderPipeline · hl__close_position（SIGLA-1836）", () => {
  it("全平：reduce-only 市价 IOC，方向 = 仓位反向，数量 = |仓位|；建审批不发单", async () => {
    const t = await setup();
    t.hl.positions.set("BTC", "0.0042");
    const { pipeline } = t.instance();
    const outcome = await pipeline.requestClose({ coin: "btc" }, t.userContext());
    expect(outcome.output).toMatchObject({
      status: "awaiting_approval",
      intent: {
        coin: "BTC",
        side: "sell",
        size: null,
        notionalUsd: null,
        orderType: "market",
        tif: "Ioc",
        reduceOnly: true,
        closeFraction: "1",
      },
      preview: { size: "0.0042", price: "97000" },
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("部分平仓：批准时按现仓位 × 比例重算数量（仓位变了照样平当时的这一比例），只发 reduce-only", async () => {
    const t = await setup();
    t.hl.positions.set("BTC", "-0.01");
    const { pipeline, approvals } = t.instance();
    const { approvalId } = (
      await pipeline.requestClose({ coin: "BTC", fraction: "0.5" }, t.userContext())
    ).output as AwaitingApprovalOutput;
    t.hl.positions.set("BTC", "-0.008");
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(answered).toMatchObject({ ok: true, approval: { status: "executed" } });
    expect(t.hl.placed[0]!.wire.legs).toEqual([
      expect.objectContaining({
        isBuy: true,
        sz: "0.004",
        reduceOnly: true,
        type: { limit: { tif: "Ioc" } },
      }),
    ]);
    expect(t.d.repos.approvals.get(approvalId)?.action).toBe("hl__close_position");
  });

  it("批准前仓位长大了：只平确认卡上的数量（封顶），绝不多平；平仓不受市场白名单约束", async () => {
    const t = await setup();
    t.hl.positions.set("BTC", "0.002");
    t.d.repos.tradingPolicy.savePolicy({ ...DEFAULT_TRADING_POLICY, marketAllowlist: ["ETH"] });
    const { pipeline, approvals } = t.instance();
    const output = (await pipeline.requestClose({ coin: "BTC" }, t.userContext()))
      .output as AwaitingApprovalOutput;
    expect(output).toMatchObject({ status: "awaiting_approval", preview: { size: "0.002" } });
    t.hl.positions.set("BTC", "0.009");
    await approvals.answer(t.bot.botId, output.approvalId, true, "mobile");
    expect(t.hl.placed[0]!.wire.legs[0]).toMatchObject({
      isBuy: false,
      sz: "0.002",
      reduceOnly: true,
    });
  });

  it("没有仓位 → no_position，不建审批；批准前仓位没了 / 翻了方向 → failed no_position，不发单", async () => {
    const t = await setup();
    const { pipeline, approvals } = t.instance();
    expect(await pipeline.requestClose({ coin: "BTC" }, t.userContext())).toMatchObject({
      ok: false,
      output: { error: "no_position" },
    });
    t.hl.positions.set("BTC", "0.003");
    const { approvalId } = (await pipeline.requestClose({ coin: "BTC" }, t.userContext()))
      .output as AwaitingApprovalOutput;
    t.hl.positions.set("BTC", "-0.003");
    expect(await approvals.answer(t.bot.botId, approvalId, true, "mobile")).toMatchObject({
      approval: { status: "failed", result: { ok: false, error: "no_position" } },
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("无审批豁免：闸内自动档额度内才自动平；不是 perp 的入参被拒", async () => {
    const t = await setup();
    t.hl.positions.set("BTC", "0.0005");
    t.autoMode();
    const auto = await t.instance().pipeline.requestClose({ coin: "BTC" }, t.userContext());
    expect(auto.output).toMatchObject({
      status: "executed_within_policy",
      approvalStatus: "executed",
    });
    expect(
      await t.instance().pipeline.requestClose({ coin: "BTC", fraction: "1.5" }, t.userContext()),
    ).toMatchObject({ ok: false, output: { error: "invalid_input" } });
  });
});

describe("HlOrderPipeline · 模型来源（SIGLA-1988，ADR-0241 §5）", () => {
  const SMALL = { coin: "BTC", side: "buy", notionalUsd: "50", orderType: "market" } as const;

  it("聊天来源的 Run 跑在自定义端点上：闸内自动档也转人审，批准后才发单，重跑闸带上来源", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline, approvals } = t.instance();
    const output = (
      await pipeline.request(SMALL, { ...t.userContext(), runId: t.chatRun("custom").runId })
    ).output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["custom_endpoint"],
    });
    expect(t.hl.placed).toHaveLength(0);

    await approvals.answer(t.bot.botId, output.approvalId, true, "mobile");
    expect(t.hl.placed).toHaveLength(1);
    const requoted = t.d.repos.audit
      .listByApproval(output.approvalId)
      .find((event) => event.stage === "requoted");
    expect(requoted?.detail).toMatchObject({
      verdict: "needs_approval",
      reasons: ["custom_endpoint"],
    });
  });

  it("Routine 跑在自定义端点上：开了「允许自动下单」且预算够也转人审，进 inbox + 推送", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    const { run } = t.routineRun("1000", "custom");
    const { output } = await t.placeFromRoutine(pipeline, run.runId, SMALL);
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["custom_endpoint"],
    });
    expect(t.routineApprovals).toHaveLength(1);
    expect(t.hl.placed).toHaveLength(0);
  });

  it("预设服务商不受影响：聊天与 Routine 自动下单照常闸内执行", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    expect((await t.place(pipeline, SMALL)).output).toMatchObject({
      status: "executed_within_policy",
    });
    const { run } = t.routineRun("1000");
    expect(
      (await t.placeFromRoutine(pipeline, run.runId, { ...SMALL, notionalUsd: "20" })).output,
    ).toMatchObject({ status: "executed_within_policy" });
    expect(t.hl.placed).toHaveLength(2);
  });

  it("没有 Run：拿不到模型来源按自定义端点处理（fail-closed）", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    const { output } = await pipeline.request(SMALL, { ...t.userContext(), runId: null });
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["custom_endpoint"],
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("Run 调用过自定义端点后换回预设：来源不降级，仍转人审", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    const run = t.chatRun("custom");
    t.d.repos.runs.setServedModel(run.runId, "deepseek", "deepseek-v4-pro");
    expect(t.d.repos.runs.get(run.runId)).toMatchObject({
      provider: "deepseek",
      modelOrigin: "custom",
    });
    const { output } = await pipeline.request(SMALL, { ...t.userContext(), runId: run.runId });
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["custom_endpoint"],
    });
    expect(t.hl.placed).toHaveLength(0);
  });

  it("策略放行后、执行前 Run 转到自定义端点：重跑闸不再放行，不发单", async () => {
    const t = await setup();
    t.autoMode();
    const { pipeline } = t.instance();
    const run = t.chatRun();
    // 第 2 次读行情是执行前重报：此时闸已按 preset 放行，重跑闸要看到现值
    t.hl.onMarkRead = (reads) => {
      if (reads === 2) t.d.repos.runs.setServedModel(run.runId, "custom", "m");
    };
    const output = (await pipeline.request(SMALL, { ...t.userContext(), runId: run.runId }))
      .output as ExecutedWithinPolicyOutput;
    expect(output).toMatchObject({ approvalStatus: "failed" });
    expect(t.hl.placed).toHaveLength(0);
  });
});
