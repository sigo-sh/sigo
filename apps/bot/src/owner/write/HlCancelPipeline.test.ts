import { describe, expect, it } from "vitest";

import type { AwaitingApprovalOutput, ExecutedWithinPolicyOutput } from "@sigla/bot/server";
import { COMPUTER_EXEC_TOOL } from "@sigla/execution-target/server";
import {
  readTradingUsage,
  type HlCancelResult,
  type WriteSigning,
} from "@sigla/trade-execution/server";
import { DELEGATE_ADDRESS } from "@sigla/trade-execution/testing";

import { setup, waitFor } from "../../../tests/testing/write/hlWriteHarness";

// 主缝（SIGLA-1836）：同 `HlOrderPipeline` 的装配（真 schema / 仓储 / 委托签名口 / 审批服务），HL 换成内存替身（挂单簿 /
// twapHistory / `cancel` / `twapCancel`），见 `__fixtures__/hlWriteHarness.ts`。

const NOW = new Date("2026-10-31T00:10:00.000Z");

describe("HlCancelPipeline", () => {
  it("all：建意图时展开成 oid 快照写进意图与预览；快照之后新挂的单批准时不被误撤", async () => {
    const t = await setup();
    const first = t.hl.rest("BTC", "0.001");
    const second = t.hl.rest("BTC", "0.002");
    const { cancels, approvals } = t.instance();
    const outcome = await cancels.request({ all: true }, t.userContext());
    const output = outcome.output as AwaitingApprovalOutput;
    expect(output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["per_trade_confirmation"],
      intent: {
        action: "cancel",
        selection: "all",
        targets: [
          { kind: "order", coin: "BTC", asset: 0, oid: first },
          { kind: "order", coin: "BTC", asset: 0, oid: second },
        ],
      },
      preview: {
        rows: [
          { id: first, size: "0.001" },
          { id: second, size: "0.002" },
        ],
      },
    });
    // 快照之后用户又挂了一笔
    const later = t.hl.rest("BTC", "0.003");
    const answered = await approvals.answer(t.bot.botId, output.approvalId, true, "mobile");
    expect(answered).toMatchObject({ ok: true, approval: { status: "executed" } });
    expect(t.hl.cancelled).toHaveLength(1);
    expect(t.hl.cancelled[0]!.cancels).toEqual([
      { asset: 0, oid: first },
      { asset: 0, oid: second },
    ]);
    expect(t.hl.cancelled[0]!.account.address.toLowerCase()).toBe(DELEGATE_ADDRESS);
    expect(t.hl.book.get(later)?.status).toBe("open");
  });

  it("来源标注（SIGLA-2208）：所有 venue 写共用骨架，用过云电脑的撤单意图也带 executionTargets", async () => {
    const t = await setup();
    t.hl.rest("BTC", "0.001");
    const context = t.userContext();
    t.d.repos.runs.appendToolCall(
      {
        runId: context.runId!,
        tool: COMPUTER_EXEC_TOOL,
        ok: true,
        errorCode: null,
        durationMs: 5,
        hlWeight: 0,
        sourceUrls: null,
      },
      { isSearch: false, taintSources: [{ kind: "web", ref: "example.com" }] },
    );
    const output = (
      await t
        .instance()
        .cancels.request(
          { all: true },
          { ...context, taintSources: [{ kind: "web", ref: "example.com" }] },
        )
    ).output as AwaitingApprovalOutput;
    expect(output.executionTargets).toEqual(["computer"]);
  });

  it("回执逐笔区分：撤掉 / 撤前部分成交 / 撤前已成交 / 撤前已被撤", async () => {
    const t = await setup();
    const clean = t.hl.rest("BTC", "0.002");
    const partial = t.hl.rest("BTC", "0.0006", { origSz: "0.002" });
    const filled = t.hl.rest("BTC", "0.002");
    const gone = t.hl.rest("BTC", "0.002");
    const { cancels, approvals } = t.instance();
    const { approvalId } = (
      await cancels.request(
        { orders: [clean, partial, filled, gone].map((oid) => ({ coin: "BTC", oid })) },
        t.userContext(),
      )
    ).output as AwaitingApprovalOutput;
    // 用户确认前：一笔被吃完、一笔被别处撤掉
    Object.assign(t.hl.book.get(filled)!, { status: "filled", sz: "0" });
    Object.assign(t.hl.book.get(gone)!, {
      status: "canceled",
      statusTimestamp: NOW.getTime() - 5_000,
    });
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    const result = (answered as { approval: { result: HlCancelResult } }).approval.result;
    expect(result).toMatchObject({
      ok: true,
      targets: [
        { id: clean, status: "cancelled", filledSize: "0" },
        { id: partial, status: "cancelled", filledSize: "0.0014" },
        { id: filled, status: "filled", filledSize: "0.002" },
        { id: gone, status: "already_cancelled", hlStatus: "canceled" },
      ],
    });
    expect(result.message).toBe(
      "2 cancelled (1 after a partial fill), 1 had already filled, 1 had already been cancelled. Per-order results are in targets.",
    );
  });

  it("点名的单此刻不在挂单（或 coin 对不上）→ order_not_open 列出哪几笔，不建审批", async () => {
    const t = await setup();
    const open = t.hl.rest("BTC", "0.001");
    const outcome = await t.instance().cancels.request(
      {
        orders: [
          { coin: "BTC", oid: open },
          { coin: "BTC", oid: 999 },
        ],
      },
      t.userContext(),
    );
    expect(outcome).toMatchObject({ ok: false, output: { error: "order_not_open" } });
    expect((outcome.output as { message: string }).message).toContain("oid 999");
    expect(
      await t
        .instance()
        .cancels.request({ all: true }, t.userContext("call_2"))
        .then((o) => o.ok),
    ).toBe(true);
    expect(
      await t.instance().cancels.request({ all: true, coin: "ETH" }, t.userContext("call_3")),
    ).toMatchObject({ ok: false, output: { error: "unknown_instrument" } });
  });

  it("cloid 点名在建意图时解析成 oid；TWAP 走 twapCancel（每个一个 L1 action，计入 action 预算）", async () => {
    const t = await setup();
    const cloid = "0x8000000000000000000000000000beef";
    const oid = t.hl.rest("BTC", "0.001", { cloid });
    t.hl.twapEvents.push({ time: 1, status: "activated", twapId: 42, coin: "BTC" });
    t.autoMode();
    const outcome = await t.instance().cancels.request(
      {
        orders: [
          { coin: "BTC", cloid },
          { coin: "BTC", twapId: 42 },
        ],
      },
      t.userContext(),
    );
    const output = outcome.output as ExecutedWithinPolicyOutput;
    expect(output).toMatchObject({
      status: "executed_within_policy",
      approvalStatus: "executed",
      intent: {
        targets: [
          { kind: "order", oid },
          { kind: "twap", twapId: 42 },
        ],
      },
      result: {
        ok: true,
        targets: [
          { kind: "order", id: oid, status: "cancelled" },
          { kind: "twap", id: 42, status: "cancelled", hlStatus: "terminated" },
        ],
      },
    });
    expect(t.hl.twapCancelled).toEqual([expect.objectContaining({ asset: 0, twapId: 42 })]);
    expect(readTradingUsage(t.d.repos.executions, "testnet", NOW)).toMatchObject({
      dailyActions: 2,
      dailyNotionalUsd: "0",
    });
  });

  it("无审批豁免：kill switch 下撤单也拒；Routine 来源没开「允许自动下单」转人审（进 inbox）", async () => {
    const t = await setup();
    t.hl.rest("BTC", "0.001");
    t.autoMode();
    const { run } = t.routineRun(null);
    const routine = await t
      .instance()
      .cancels.request(
        { all: true },
        { ...t.userContext("call_r"), runId: run.runId, source: "routine" },
      );
    expect(routine.output).toMatchObject({
      status: "awaiting_approval",
      reasonCodes: ["routine_not_opted_in"],
    });
    expect(t.routineApprovals).toHaveLength(1);
    t.d.repos.tradingPolicy.setKillSwitch(true, "web");
    expect(
      await t.instance().cancels.request({ all: true }, t.userContext("call_k")),
    ).toMatchObject({ ok: false, output: { error: "kill_switch" } });
    expect(t.hl.cancelled).toHaveLength(0);
  });

  it("结果未知：只按快照回读（不重发），回读到这次撤掉的照实报 cancelled", async () => {
    const t = await setup();
    const oid = t.hl.rest("BTC", "0.001");
    const { cancels, approvals } = t.instance();
    const { approvalId } = (await cancels.request({ all: true }, t.userContext()))
      .output as AwaitingApprovalOutput;
    t.hl.nextCancel = "unknown";
    const answered = await approvals.answer(t.bot.botId, approvalId, true, "mobile");
    expect(answered).toMatchObject({
      approval: {
        status: "executed",
        result: { ok: true, targets: [{ id: oid, status: "cancelled" }] },
      },
    });
    expect(t.hl.cancelled).toHaveLength(1);
  });

  it("驱逐发生在提交之后：新实例按快照回读收口，不重发", async () => {
    const t = await setup();
    const oid = t.hl.rest("BTC", "0.001");
    const first = t.instance();
    const { approvalId } = (await first.cancels.request({ all: true }, t.userContext()))
      .output as AwaitingApprovalOutput;
    t.hl.nextCancel = "hang";
    void first.approvals.answer(t.bot.botId, approvalId, true, "mobile");
    await waitFor(() => t.hl.cancelled.length === 1);
    const restarted = t.instance();
    expect(await restarted.approvals.recoverInterrupted()).toBe(1);
    expect(t.d.repos.approvals.get(approvalId)).toMatchObject({
      status: "executed",
      result: { ok: true, targets: [{ id: oid, status: "cancelled" }] },
    });
    expect(t.hl.cancelled).toHaveLength(1);
  });

  it("驱逐发生在提交之前（账本 pending）：收口为没撤，不补发", async () => {
    const t = await setup();
    t.hl.rest("BTC", "0.001");
    const stuck: WriteSigning = {
      signing: (venue) => t.d.service.signing(venue),
      withSigner: () => new Promise(() => undefined),
    };
    const first = t.instance(stuck);
    const { approvalId } = (await first.cancels.request({ all: true }, t.userContext()))
      .output as AwaitingApprovalOutput;
    void first.approvals.answer(t.bot.botId, approvalId, true, "mobile");
    await waitFor(() => t.d.repos.executions.listByApproval(approvalId)[0]?.status === "pending");
    expect(await t.instance().approvals.recoverInterrupted()).toBe(1);
    expect(t.d.repos.approvals.get(approvalId)).toMatchObject({
      status: "failed",
      result: { ok: false, error: "internal" },
    });
    expect(t.hl.cancelled).toHaveLength(0);
  });

  it("整单被拒（委托 key 已不被认）→ failed delegation_invalid，逐笔回读现状", async () => {
    const t = await setup();
    const oid = t.hl.rest("BTC", "0.001");
    const { cancels, approvals } = t.instance();
    const { approvalId } = (await cancels.request({ all: true }, t.userContext()))
      .output as AwaitingApprovalOutput;
    t.hl.nextCancel = "rejected";
    expect(await approvals.answer(t.bot.botId, approvalId, true, "mobile")).toMatchObject({
      approval: {
        status: "failed",
        result: {
          ok: false,
          error: "delegation_invalid",
          targets: [{ id: oid, status: "still_open" }],
        },
      },
    });
  });

  it("没有 active 委托授权 → delegation_required；没有挂单 → no_open_orders", async () => {
    const t = await setup();
    const none: WriteSigning = { signing: () => null, withSigner: async () => null };
    expect(await t.instance(none).cancels.request({ all: true }, t.userContext())).toMatchObject({
      ok: false,
      output: { error: "delegation_required" },
    });
    expect(await t.instance().cancels.request({ all: true }, t.userContext())).toMatchObject({
      ok: false,
      output: { error: "no_open_orders" },
    });
  });
});
