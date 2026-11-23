import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput, ExecutedWithinPolicyOutput } from "@sigla/bot/server";
import type { HlIsolatedMarginResult, HlLeverageResult } from "@sigla/trade-execution/server";

import { setup, waitFor } from "../../../tests/testing/write/hlWriteHarness";

// 主缝（SIGLA-1838）：`hl__adjust_isolated_margin` / `hl__set_leverage`，同下单的装配，HL 换成内存替身（逐仓仓位的
// marginUsed / 强平价 / rawUsd 随 `updateIsolatedMargin` 变，`updateLeverage` 改 `activeAssetData`）。

const resultOf = <T>(answered: unknown) =>
  (answered as { approval: { result: T } }).approval.result;

/** 逐仓多 0.01 BTC（mark 100000，仓位价值 $1000），保证金 $100（10x），强平价 90900（maxLeverage 40）。 */
async function isolatedLong() {
  const t = await setup();
  t.hl.positions.set("BTC", "0.01");
  t.hl.isolated.set("BTC", { marginUsed: "100", liq: "90900", rawUsd: "-900" });
  t.hl.leverageMode = { leverage: 10, marginMode: "isolated" };
  return t;
}

describe("HlIsolatedMarginPipeline", () => {
  it("加保证金：报价带新保证金 / 强平价位移；批准后一个 updateIsolatedMargin（ntli 微 USDC）→ 回读新保证金", async () => {
    const t = await isolatedLong();
    const { margins, approvals } = t.instance();
    const output = (await margins.request({ coin: "btc", amountUsd: "50" }, t.userContext()))
      .output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      intent: { action: "isolated_margin", coin: "BTC", positionSide: "long", amountUsd: "50" },
      preview: {
        amountUsd: "50.00",
        marginUsd: "100.00",
        newMarginUsd: "150.00",
        effectiveLeverage: "10.00",
        newEffectiveLeverage: "6.67",
      },
    });
    // Δliq = −50 ÷ (0.01 × (1 − 1/80)) ≈ −5063.29
    expect((output.preview as { newLiquidationPx: string }).newLiquidationPx).toBe("85836.7");
    const result = resultOf<HlIsolatedMarginResult>(
      await approvals.answer(t.bot.botId, output.approvalId, true, "mobile"),
    );
    expect(t.hl.margins[0]).toMatchObject({ asset: 0, isBuy: true, ntli: "50000000" });
    expect(result).toMatchObject({ ok: true, marginUsd: "150.00" });
  });

  it("目标杠杆换算成金额（批准时按现价重算）；减到 HL 地板以下 / 全仓 / 无仓位即拒", async () => {
    const t = await isolatedLong();
    const { margins } = t.instance();
    expect(
      (await margins.request({ coin: "BTC", targetLeverage: "4" }, t.userContext())).output,
    ).toMatchObject({ preview: { amountUsd: "150.00", newMarginUsd: "250.00" } });
    expect(
      await margins.request({ coin: "BTC", amountUsd: "-95" }, t.userContext("c2")),
    ).toMatchObject({ ok: false, output: { error: "invalid_input" } });
    t.hl.isolated.delete("BTC");
    expect(
      await margins.request({ coin: "BTC", amountUsd: "10" }, t.userContext("c3")),
    ).toMatchObject({ ok: false, output: { error: "not_isolated" } });
    t.hl.positions.delete("BTC");
    expect(
      await margins.request({ coin: "BTC", amountUsd: "10" }, t.userContext("c4")),
    ).toMatchObject({ ok: false, output: { error: "no_position" } });
  });

  it("闸内自动档：加保证金当场执行；减保证金后强平距离 < 10% → 转人审（liquidation_distance_low）", async () => {
    const t = await isolatedLong();
    t.autoMode();
    const { margins } = t.instance();
    const add = await margins.request({ coin: "BTC", amountUsd: "20" }, t.userContext());
    expect((add.output as ExecutedWithinPolicyOutput).status).toBe("executed_within_policy");
    // 保证金 120 → 减 60 后 60（6% 名义价值 > 2.5% 维持、< 10% 地板？地板 = max(12.5, 100) = 100 → 只能减 20）
    const tooFar = await margins.request({ coin: "BTC", amountUsd: "-60" }, t.userContext("c2"));
    expect(tooFar).toMatchObject({ ok: false, output: { error: "invalid_input" } });
    const remove = await margins.request({ coin: "BTC", amountUsd: "-15" }, t.userContext("c3"));
    expect(remove.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: expect.arrayContaining(["liquidation_distance_low"]) as unknown,
    });
  });

  it("HL 拒（保证金不够减）→ insufficient_margin；结果未知按 rawUsd 回读判生效", async () => {
    const t = await isolatedLong();
    // 地板 = max(维持 12.5, 10% 名义 100)：先留出可减的余量，让「HL 拒」出自 HL 而不是建意图预检
    t.hl.isolated.set("BTC", { marginUsed: "150", liq: "85836.7", rawUsd: "-850" });
    const { margins, approvals } = t.instance();
    t.hl.nextMargin = "insufficient";
    const rejected = (await margins.request({ coin: "BTC", amountUsd: "-5" }, t.userContext()))
      .output as AwaitingApprovalOutput;
    expect(
      resultOf<HlIsolatedMarginResult>(
        await approvals.answer(t.bot.botId, rejected.approvalId, true, "mobile"),
      ),
    ).toMatchObject({ ok: false, error: "insufficient_margin" });
    t.hl.nextMargin = "unknown";
    const unknown = (await margins.request({ coin: "BTC", amountUsd: "5" }, t.userContext("c2")))
      .output as AwaitingApprovalOutput;
    expect(
      resultOf<HlIsolatedMarginResult>(
        await approvals.answer(t.bot.botId, unknown.approvalId, true, "mobile"),
      ),
    ).toMatchObject({ ok: true, marginUsd: "155.00" });
  });

  it("提交后被驱逐：新实例按 rawUsd 回读收口，永不重发", async () => {
    const t = await isolatedLong();
    t.hl.nextMargin = "hang";
    const first = t.instance();
    const { approvalId } = (
      await first.margins.request({ coin: "BTC", amountUsd: "30" }, t.userContext())
    ).output as AwaitingApprovalOutput;
    void first.approvals.answer(t.bot.botId, approvalId, true, "mobile");
    await waitFor(() => t.hl.margins.length === 1);
    await t.instance().approvals.recoverInterrupted();
    expect(t.d.repos.approvals.get(approvalId)!.result).toMatchObject({ ok: true });
    expect(t.hl.margins).toHaveLength(1);
  });
});

describe("HlLeveragePipeline", () => {
  it("批准后一个 updateLeverage → 回读 activeAssetData", async () => {
    const t = await setup();
    const { leverages, approvals } = t.instance();
    const output = (
      await leverages.request({ coin: "btc", leverage: 5, marginMode: "isolated" }, t.userContext())
    ).output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      intent: { action: "leverage", coin: "BTC", leverage: 5, marginMode: "isolated" },
      preview: {
        maxLeverage: 40,
        currentLeverage: 20,
        currentMarginMode: "cross",
        positionSize: null,
      },
    });
    const result = resultOf<HlLeverageResult>(
      await approvals.answer(t.bot.botId, output.approvalId, true, "mobile"),
    );
    expect(t.hl.leverages[0]).toMatchObject({ asset: 0, isCross: false, leverage: 5 });
    expect(result).toMatchObject({ ok: true, leverage: 5, marginMode: "isolated" });
  });

  it("预检：超该币上限 / 有仓位换模式 / 与现设置相同即拒；所有者杠杆上限 → leverage_above_limit", async () => {
    const t = await setup();
    const { leverages } = t.instance();
    expect(
      await leverages.request({ coin: "BTC", leverage: 41, marginMode: "cross" }, t.userContext()),
    ).toMatchObject({ ok: false, output: { error: "invalid_input" } });
    expect(
      await leverages.request(
        { coin: "BTC", leverage: 20, marginMode: "cross" },
        t.userContext("c2"),
      ),
    ).toMatchObject({ ok: false, output: { error: "invalid_input" } });
    t.hl.positions.set("BTC", "0.01");
    expect(
      await leverages.request(
        { coin: "BTC", leverage: 5, marginMode: "isolated" },
        t.userContext("c3"),
      ),
    ).toMatchObject({ ok: false, output: { error: "margin_mode_locked" } });
    t.d.repos.tradingPolicy.savePolicy({
      ...t.d.repos.tradingPolicy.get().policy,
      maxLeverage: 10,
    });
    expect(
      await leverages.request(
        { coin: "BTC", leverage: 15, marginMode: "cross" },
        t.userContext("c4"),
      ),
    ).toMatchObject({ ok: false, output: { error: "leverage_above_limit" } });
  });

  it("Routine 来源一律拒（只 user，spec §6.2）", async () => {
    const t = await setup();
    const { leverages } = t.instance();
    const { run } = t.routineRun("1000");
    expect(
      await leverages.request(
        { coin: "BTC", leverage: 5, marginMode: "cross" },
        { ...t.userContext(), runId: run.runId, source: "routine" },
      ),
    ).toMatchObject({ ok: false, output: { error: "forbidden_action" } });
    expect(t.hl.leverages).toHaveLength(0);
  });

  it("HL 拒降杠杆（保证金不够）→ insufficient_margin，提示先加保证金", async () => {
    const t = await setup();
    t.hl.nextLeverage = "insufficient";
    const { leverages, approvals } = t.instance();
    const output = (
      await leverages.request({ coin: "BTC", leverage: 2, marginMode: "cross" }, t.userContext())
    ).output as AwaitingApprovalOutput;
    const result = resultOf<HlLeverageResult>(
      await approvals.answer(t.bot.botId, output.approvalId, true, "mobile"),
    );
    expect(result).toMatchObject({ ok: false, error: "insufficient_margin" });
    expect((result as { message: string }).message).toContain("hl__adjust_isolated_margin");
  });
});
