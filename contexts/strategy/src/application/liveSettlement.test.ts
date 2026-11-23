import { describe, expect, it } from "vitest";

import type { LiveAccountFill } from "../domain/live/account";
import { afterClose } from "./__fixtures__/deploymentHarness";
import { startLiveHarness } from "./__fixtures__/liveDeploymentHarness";
import { deploymentPerformanceView } from "./deployment/performance";
import { deploymentEvents, type SequencedDeploymentEvent } from "./deployments";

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

/** 条目里展示用的手续费（交易另带净盈亏）与回执成交的结算状态。 */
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

describe("实盘部署页的手续费按 HL 实收结算（SIGLA-2054）：SQLite + fake Bot + fake HL 账户", () => {
  it("收盘市价开仓、下一根平仓：回执手续费先是暂记，对账后成交与交易换成实收，统计的净盈亏也按实收算", async () => {
    const h = await startLiveHarness(
      "if (n === 1) strategy.entry('L', 'long', { qty: 0.01, qty_type: 'fixed' }); if (n === 2) strategy.close('L');",
    );
    h.gateway.outcomes = [
      { status: "filled", cloid: "c1", oid: 1, filledSize: "0.01", avgPx: "80000" },
    ];
    await h.advance(1);
    h.accounts.position = "0.01";
    h.accounts.accountFills = [hlFill({ time: afterClose(1) })];
    h.gateway.outcomes = [
      { status: "filled", cloid: "c2", oid: 2, filledSize: "0.01", avgPx: "81000" },
    ];
    // 第 2 根收盘：先对账（开仓那笔换成实收、记进仓位），再平仓（平仓那笔回执暂记 0）
    await h.advance(2);

    const before = deploymentEvents(h.deps, h.id, { kind: ["fill", "trade"], limit: 10 })!;
    expect(before.items.map(shown)).toEqual([
      ["trade", { hlFee: "0.32", builderFee: "0.04", netPnl: "9.64" }, undefined],
      ["fill", { hlFee: "0", builderFee: "0" }, { provisional: true, requestedSize: null }],
      ["fill", { hlFee: "0.32", builderFee: "0.04" }, { provisional: false, requestedSize: null }],
    ]);

    h.accounts.position = "0";
    h.accounts.accountFills = [
      hlFill({ time: afterClose(1) }),
      hlFill({
        tid: 2,
        oid: 2,
        px: "81000",
        side: "sell",
        time: afterClose(2),
        fee: "0.4",
        builderFee: "0.05",
      }),
    ];
    // 第 3 根收盘对账：平仓那笔换成实收
    await h.advance(3);

    const after = deploymentEvents(h.deps, h.id, { kind: ["fill", "trade"], limit: 10 })!;
    expect(after.items.map(shown)).toEqual([
      ["trade", { hlFee: "0.67", builderFee: "0.09", netPnl: "9.24" }, undefined],
      ["fill", { hlFee: "0.35", builderFee: "0.05" }, { provisional: false, requestedSize: null }],
      ["fill", { hlFee: "0.32", builderFee: "0.04" }, { provisional: false, requestedSize: null }],
    ]);
    expect(deploymentPerformanceView(h.deps, h.id)?.stats).toMatchObject({
      tradeCount: 1,
      netPnl: "9.24",
    });
  });
});
