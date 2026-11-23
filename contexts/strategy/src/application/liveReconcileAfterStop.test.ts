import { describe, expect, it } from "vitest";

import type { LiveAccountFill } from "../domain/live/account";
import { afterClose } from "./__fixtures__/deploymentHarness";
import { startLiveHarness } from "./__fixtures__/liveDeploymentHarness";
import { deploymentPerformanceView } from "./deployment/performance";
import { deploymentEvents, nextDeploymentWake, type SequencedDeploymentEvent } from "./deployments";

// 实盘部署停止后补一次对账（SIGLA-2322，spec §11.5「手续费修正」）：停止时市价平掉（或停止前刚成交）的那笔，回执手续费是暂记数，
// 停止后不在活跃部署里、没有分钟对账。改成从停止后的下一次分钟对账起每分钟拉一次成交明细，对上 HL 实收就结束；只认停止前的成交
//（没对上的回执本身除外：HL 时钟可能比 Worker 快几秒），不判偏差、不发写、不推送；过了 5 分钟还没对上就放弃并报一条失败
//（DO 记日志），晚醒也照样放弃一次。

const MASTER = `0x${"a".repeat(40)}`;
const MINUTE = 60_000;

const hlFill = (overrides: Partial<LiveAccountFill>): LiveAccountFill => ({
  tid: 1,
  oid: 1,
  coin: "BTC",
  px: "80000",
  sz: "0.01",
  side: "buy",
  time: 0,
  fee: "0.36",
  builderFee: "0.04",
  ...overrides,
});

/** 停止后第一次补对账：停止后的下一次分钟对账（下一个整分钟后 5 秒）。 */
const firstSettle = (stoppedAt: number) => stoppedAt - (stoppedAt % MINUTE) + MINUTE + 5_000;

/** 成交 / 交易条目展示的手续费（交易另带净盈亏）与回执成交的结算状态。 */
function shown(item: SequencedDeploymentEvent) {
  if (item.kind === "trade") {
    const { hlFee, builderFee, netPnl } = item.trade;
    return [item.kind, { hlFee, builderFee, netPnl }, undefined];
  }
  if (item.kind === "fill") {
    const { hlFee, builderFee } = item.fill;
    return [item.kind, { hlFee, builderFee }, item.settlement];
  }
  return [item.kind];
}

/** 第 1 根收盘市价开多 0.01 @80000（回执不带手续费）；HL 成交明细里开仓那笔已到。 */
async function holding(
  source = "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
) {
  const h = await startLiveHarness(source);
  h.gateway.outcomes = [
    { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "80000" },
  ];
  await h.advance(1);
  h.accounts.position = "0.01";
  h.accounts.accountFills = [hlFill({ time: afterClose(1) })];
  h.gateway.requests.length = 0;
  return h;
}

/** 用户停止选平仓：市价平掉 0.01 @81000（回执不带手续费，暂记 0）。 */
async function stoppedWithClose() {
  const h = await holding();
  const stoppedAt = afterClose(1) + 30_000;
  h.at(stoppedAt);
  h.gateway.outcomes = [
    { status: "filled", cloid: "c2", oid: 2, filledSize: "0.01", avgPx: "81000" },
  ];
  expect(await h.runner.stop(h.id)).toMatchObject({ ok: true });
  h.accounts.position = "0";
  h.gateway.requests.length = 0;
  return { h, stoppedAt };
}

const closeFill = (time: number) =>
  hlFill({ tid: 2, oid: 2, px: "81000", side: "sell", time, fee: "0.4", builderFee: "0.05" });

describe("实盘部署停止后补一次对账（SIGLA-2322）：SQLite + fake Bot + fake HL 账户", () => {
  it("用户停止选平仓：下一分钟拉成交明细，平仓那笔换成 HL 实收，交易净盈亏与运行表现跟着改；只读不写，补完不再醒来", async () => {
    const { h, stoppedAt } = await stoppedWithClose();
    const before = deploymentEvents(h.deps, h.id, { kind: ["fill"], limit: 10 })!;
    expect(before.items.map(shown)[0]).toEqual([
      "fill",
      { hlFee: "0", builderFee: "0" },
      { provisional: true, requestedSize: null },
    ]);
    expect(nextDeploymentWake(h.deps)).toBe(firstSettle(stoppedAt));

    // HL 时钟比 Worker 快几秒：平仓那笔的成交时刻晚于停止时刻，照样认（它是本部署没对上的回执）
    h.accounts.accountFills = [hlFill({ time: afterClose(1) }), closeFill(stoppedAt + 2_000)];
    h.accounts.calls.length = 0;
    const noticesBefore = h.notices.length;
    h.at(firstSettle(stoppedAt));
    expect(await h.runner.syncLive()).toEqual([]);

    expect(
      deploymentEvents(h.deps, h.id, { kind: ["fill", "trade"], limit: 10 })!.items.map(shown),
    ).toEqual([
      ["trade", { hlFee: "0.67", builderFee: "0.09", netPnl: "9.24" }, undefined],
      ["fill", { hlFee: "0.35", builderFee: "0.05" }, { provisional: false, requestedSize: null }],
      ["fill", { hlFee: "0.32", builderFee: "0.04" }, { provisional: false, requestedSize: null }],
    ]);
    expect(deploymentPerformanceView(h.deps, h.id)?.stats).toMatchObject({
      tradeCount: 1,
      netPnl: "9.24",
    });
    expect(h.accounts.calls.map((call) => call.method)).toEqual(["fills", "funding"]);
    expect(h.gateway.requests).toEqual([]);
    expect(h.notices).toHaveLength(noticesBefore);
    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "user" });
    expect(nextDeploymentWake(h.deps)).toBeNull();
  });

  it("回撤上限停止：平掉的那笔同样在下一分钟换成实收", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' });",
    );
    // 开仓价远高于行情：第 2 根收盘回撤远超默认的 30%，市价平仓并停止
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "150000" },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    h.accounts.accountFills = [hlFill({ px: "150000", time: afterClose(1) })];
    h.gateway.outcomes = [
      { status: "filled", cloid: "c2", oid: 2, filledSize: "0.01", avgPx: "84000" },
    ];
    await h.advance(2);
    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "drawdown" });
    const stoppedAt = afterClose(2);
    // 同一次 alarm 里紧接着的分钟对账不立刻补：成交明细多半还没到，等停止后的下一次分钟对账
    h.accounts.calls.length = 0;
    await h.runner.syncLive();
    expect(h.accounts.calls).toEqual([]);

    h.accounts.position = "0";
    h.accounts.accountFills = [
      hlFill({ px: "150000", time: afterClose(1) }),
      hlFill({ tid: 2, oid: 2, px: "84000", side: "sell", time: stoppedAt, fee: "0.42" }),
    ];
    h.at(firstSettle(stoppedAt));
    await h.runner.syncLive();

    expect(
      deploymentEvents(h.deps, h.id, { kind: ["fill"], limit: 10 })!.items.map(shown)[0],
    ).toEqual([
      "fill",
      { hlFee: "0.38", builderFee: "0.04" },
      { provisional: false, requestedSize: null },
    ]);
    expect(nextDeploymentWake(h.deps)).toBeNull();
  });

  it("只被强平一部分、剩下的平掉后停止：平掉的那笔同样在下一分钟换成实收", async () => {
    const h = await holding();
    const liquidatedAt = afterClose(1) + MINUTE;
    h.accounts.position = "0.006";
    h.accounts.accountFills = [
      hlFill({ time: afterClose(1) }),
      hlFill({
        tid: 9,
        oid: 900,
        side: "sell",
        sz: "0.004",
        px: "79500",
        time: liquidatedAt,
        liquidatedUser: MASTER,
      }),
    ];
    h.gateway.outcome = {
      status: "filled",
      cloid: "s",
      oid: 50,
      filledSize: "0.006",
      avgPx: "79400",
    };
    const stoppedAt = liquidatedAt + 5_000;
    h.at(stoppedAt);
    await h.runner.syncLive();
    expect(h.view().deployment).toMatchObject({ status: "stopped", stopReason: "liquidated" });

    h.accounts.position = "0";
    h.accounts.accountFills = [
      ...h.accounts.accountFills,
      hlFill({
        tid: 10,
        oid: 50,
        side: "sell",
        sz: "0.006",
        px: "79400",
        time: stoppedAt,
        fee: "0.25",
        builderFee: "0.03",
      }),
    ];
    h.gateway.requests.length = 0;
    h.at(firstSettle(stoppedAt));
    await h.runner.syncLive();

    expect(
      deploymentEvents(h.deps, h.id, { kind: ["fill"], limit: 10 })!.items.map(shown)[0],
    ).toEqual([
      "fill",
      { hlFee: "0.22", builderFee: "0.03" },
      { provisional: false, requestedSize: null },
    ]);
    expect(h.gateway.requests).toEqual([]);
    expect(nextDeploymentWake(h.deps)).toBeNull();
  });

  it("保留持仓停止：只认停止前的成交与资金费——开仓那笔补上实收，停止后所有者的手动成交、之后的资金费都不算进来，不判偏差", async () => {
    const h = await holding();
    // 停止时 HL 成交明细里开仓那笔还没到：回执仍是暂记
    h.accounts.accountFills = [];
    const stoppedAt = afterClose(1) + 30_000;
    h.at(stoppedAt);
    expect(await h.runner.stop(h.id, "keep")).toMatchObject({ ok: true });
    const ledgerBefore = h.snapshot().live!.ledger;
    expect(ledgerBefore.position).toMatchObject({ size: "0.01" });

    h.accounts.position = "0.03";
    h.accounts.accountFills = [
      hlFill({ time: afterClose(1) }),
      hlFill({ tid: 7, oid: 777, sz: "0.02", time: stoppedAt + 10_000 }),
    ];
    h.accounts.accountFunding = [
      { time: stoppedAt + 20_000, coin: "BTC", usdc: "-0.5", szi: "0.03" },
    ];
    h.at(firstSettle(stoppedAt));
    await h.runner.syncLive();

    expect(deploymentEvents(h.deps, h.id, { kind: ["fill"], limit: 10 })!.items.map(shown)).toEqual(
      [
        [
          "fill",
          { hlFee: "0.32", builderFee: "0.04" },
          { provisional: false, requestedSize: null },
        ],
      ],
    );
    const ledger = h.snapshot().live!.ledger;
    expect(ledger.position).toMatchObject({ size: "0.01" });
    expect(ledger.funding).toBe(ledgerBefore.funding);
    expect(h.view().events.map((event) => event.kind)).not.toContain("position_drift");
    expect(h.view().events.map((event) => event.kind)).not.toContain("funding");
    expect(h.gateway.requests).toEqual([]);
    expect(nextDeploymentWake(h.deps)).toBeNull();
  });

  it("成交明细一直不到：从停止后的下一次分钟对账起每分钟试一次，过了 5 分钟的那一次还没对上就报 LiveReconcileAfterStopTimeout，之后不再醒来", async () => {
    const { h } = await stoppedWithClose();
    h.accounts.calls.length = 0;
    const results: string[][] = [];
    for (let at = nextDeploymentWake(h.deps); at !== null; at = nextDeploymentWake(h.deps)) {
      h.at(at);
      const failures = await h.runner.syncLive();
      results.push(failures.map((failure) => (failure.error as Error).name));
    }

    expect(results).toEqual([[], [], [], [], [], ["LiveReconcileAfterStopTimeout"]]);
    expect(h.accounts.calls.filter((call) => call.method === "fills")).toHaveLength(6);
    expect(
      deploymentEvents(h.deps, h.id, { kind: ["fill"], limit: 10 })!.items.map(shown)[0],
    ).toEqual([
      "fill",
      { hlFee: "0", builderFee: "0" },
      { provisional: true, requestedSize: null },
    ]);
  });

  it("中间几分钟没醒（被节流跳过、DO 重启）：过了 5 分钟后第一次醒来照样补一次，还没对上就放弃并报一次", async () => {
    const { h, stoppedAt } = await stoppedWithClose();
    h.at(stoppedAt + 7 * MINUTE);

    const failures = await h.runner.syncLive();

    expect(failures.map((failure) => (failure.error as Error).name)).toEqual([
      "LiveReconcileAfterStopTimeout",
    ]);
    expect(nextDeploymentWake(h.deps)).toBeNull();
    expect(await h.runner.syncLive()).toEqual([]);
  });
});
