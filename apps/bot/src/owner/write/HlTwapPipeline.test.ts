import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput, ExecutedWithinPolicyOutput } from "@sigla/bot/server";
import { readTradingUsage, type HlTwapResult } from "@sigla/trade-execution/server";

import { setup, waitFor } from "../../../tests/testing/write/hlWriteHarness";

// 主缝（SIGLA-1838）：同下单的装配，HL 换成内存替身（`twapOrder` 回 twapId 并落一条 twapHistory，见 `__fixtures__/hlWriteHarness.ts`）。

const NOW = new Date("2026-10-31T00:10:00.000Z");
const resultOf = (answered: unknown) =>
  (answered as { approval: { result: HlTwapResult } }).approval.result;

describe("HlTwapPipeline", () => {
  it("按 mark 报价、批准后一个 twapOrder（无 cloid）→ running + twapId；总额计入当日累计", async () => {
    const t = await setup();
    const { twaps, approvals } = t.instance();
    const outcome = await twaps.request(
      { coin: "btc", side: "buy", notionalUsd: "300", minutes: 30, randomize: true },
      t.userContext(),
    );
    const output = outcome.output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      intent: {
        action: "twap",
        marketType: "perp",
        coin: "BTC",
        asset: 0,
        side: "buy",
        notionalUsd: "300",
        minutes: 30,
        randomize: true,
        reduceOnly: false,
      },
      preview: {
        markPx: "100000",
        size: "0.003",
        notionalUsd: "300.00",
        suborders: 61,
        leverage: 20,
      },
    });
    const result = resultOf(await approvals.answer(t.bot.botId, output.approvalId, true, "mobile"));
    expect(result).toMatchObject({ ok: true, status: "running", twapId: 9001 });
    expect(t.hl.twaps[0]!.wire).toEqual({
      asset: 0,
      isBuy: true,
      sz: "0.003",
      reduceOnly: false,
      minutes: 30,
      randomize: true,
    });
    expect(readTradingUsage(t.d.repos.executions, "testnet", NOW)).toMatchObject({
      dailyNotionalUsd: "300",
      dailyActions: 1,
    });
  });

  it("$100 下限：建意图即拒（reduce-only 也是），不建审批", async () => {
    const t = await setup();
    t.hl.positions.set("BTC", "0.01");
    const { twaps } = t.instance();
    for (const input of [
      { coin: "BTC", side: "buy", notionalUsd: "99", minutes: 10 },
      { coin: "BTC", side: "sell", size: "0.0009", minutes: 10, reduceOnly: true },
    ]) {
      const outcome = await twaps.request(input, t.userContext());
      expect(outcome).toMatchObject({ ok: false, output: { error: "below_min_notional" } });
      expect((outcome.output as { message: string }).message).toContain("$100 TWAP minimum");
    }
    expect(t.hl.twaps).toHaveLength(0);
  });

  it("入参：minutes 越界 / spot 带 reduceOnly 归 invalid_input", async () => {
    const t = await setup();
    const { twaps } = t.instance();
    for (const input of [
      { coin: "BTC", side: "buy", notionalUsd: "300", minutes: 4 },
      { coin: "BTC", side: "buy", notionalUsd: "300", minutes: 10081 },
      {
        coin: "PURR",
        marketType: "spot",
        side: "buy",
        notionalUsd: "300",
        minutes: 10,
        reduceOnly: false,
      },
    ])
      expect(await twaps.request(input, t.userContext())).toMatchObject({
        ok: false,
        output: { error: "invalid_input" },
      });
  });

  it("HL 拒（总额被价格压到 $100 以下）：回执带 below_min_notional，不计 notional", async () => {
    const t = await setup();
    t.hl.nextTwap = "too_small";
    const { twaps, approvals } = t.instance();
    const output = (
      await twaps.request({ coin: "BTC", side: "buy", size: "0.002", minutes: 5 }, t.userContext())
    ).output as AwaitingApprovalOutput;
    const result = resultOf(await approvals.answer(t.bot.botId, output.approvalId, true, "mobile"));
    expect(result).toMatchObject({ ok: false, error: "below_min_notional" });
    expect(readTradingUsage(t.d.repos.executions, "testnet", NOW)).toMatchObject({
      dailyNotionalUsd: "0",
      dailyActions: 1,
    });
  });

  it("结果未知：按 twapHistory（同币 / 方向 / 量 / 分钟、提交后起跑）回读出 twapId；回读不到 = unresolved", async () => {
    const t = await setup();
    t.hl.nextTwap = "unknown";
    const { twaps, approvals } = t.instance();
    const first = (
      await twaps.request(
        { coin: "BTC", side: "sell", size: "0.002", minutes: 15 },
        t.userContext(),
      )
    ).output as AwaitingApprovalOutput;
    expect(
      resultOf(await approvals.answer(t.bot.botId, first.approvalId, true, "mobile")),
    ).toMatchObject({ ok: true, status: "running", twapId: 9001 });
    t.hl.nextTwap = "unknown_not_received";
    const second = (
      await twaps.request(
        { coin: "BTC", side: "sell", size: "0.002", minutes: 20 },
        t.userContext("call_2"),
      )
    ).output as AwaitingApprovalOutput;
    expect(
      resultOf(await approvals.answer(t.bot.botId, second.approvalId, true, "mobile")),
    ).toMatchObject({ ok: false, error: "submission_unresolved" });
  });

  it("提交后被驱逐：新实例按 twapHistory 回读收口，永不重发", async () => {
    const t = await setup();
    t.hl.nextTwap = "hang";
    const first = t.instance();
    const { approvalId } = (
      await first.twaps.request(
        { coin: "BTC", side: "buy", size: "0.002", minutes: 5 },
        t.userContext(),
      )
    ).output as AwaitingApprovalOutput;
    void first.approvals.answer(t.bot.botId, approvalId, true, "mobile");
    await waitFor(() => t.hl.twaps.length === 1);
    const second = t.instance();
    await second.approvals.recoverInterrupted();
    expect(t.d.repos.approvals.get(approvalId)!.result).toMatchObject({
      ok: true,
      status: "running",
      twapId: 9001,
    });
    expect(t.hl.twaps).toHaveLength(1);
  });

  it("闸内自动档：额度内当场执行；kill switch 拒新 TWAP，但不撤在跑的（不碰链）", async () => {
    const t = await setup();
    t.autoMode({ maxOrderNotionalUsd: "500" });
    const { twaps } = t.instance();
    const auto = await twaps.request(
      { coin: "BTC", side: "buy", notionalUsd: "200", minutes: 10 },
      t.userContext(),
    );
    expect((auto.output as ExecutedWithinPolicyOutput).status).toBe("executed_within_policy");
    expect(t.hl.twapEvents.at(-1)).toMatchObject({ status: "activated", twapId: 9001 });
    t.d.repos.tradingPolicy.setKillSwitch(true, "web");
    expect(
      await twaps.request(
        { coin: "BTC", side: "buy", notionalUsd: "200", minutes: 10 },
        t.userContext("call_2"),
      ),
    ).toMatchObject({ ok: false, output: { error: "kill_switch" } });
    expect(t.hl.twapCancelled).toHaveLength(0);
    expect(t.hl.twapEvents.at(-1)).toMatchObject({ status: "activated", twapId: 9001 });
  });

  it("Routine 来源：开了「允许自动下单」且预算够 → 自动执行并扣预算口径；没开 → 转人审", async () => {
    const t = await setup();
    t.autoMode({ maxOrderNotionalUsd: "500" });
    const { twaps } = t.instance();
    const { run } = t.routineRun("1000");
    const ok = await twaps.request(
      { coin: "BTC", side: "buy", notionalUsd: "200", minutes: 10 },
      { ...t.userContext("call_r1"), runId: run.runId, source: "routine" },
    );
    expect((ok.output as ExecutedWithinPolicyOutput).status).toBe("executed_within_policy");
    const off = t.routineRun(null);
    const review = await twaps.request(
      { coin: "BTC", side: "buy", notionalUsd: "200", minutes: 10 },
      { ...t.userContext("call_r2"), runId: off.run.runId, source: "routine" },
    );
    expect(review.output).toMatchObject({ status: "awaiting_approval" });
    expect(t.routineApprovals.at(-1)?.reasons).toContain("routine_not_opted_in");
  });
});
