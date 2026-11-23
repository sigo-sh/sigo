import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { Position } from "../../../domain/entities/Position";
import { computeClosePlan, pctFromSize } from "./closePlan";

// 最小桩：computeClosePlan 只读 absSize / isLong / entryPrice + roundSizeToLot。
// roundSizeToLot 这里用恒等（不截断），lot 圆整本身在 PerpMarket.test 已覆盖。
function stub(
  absSize: string,
  isLong: boolean,
  entry: string,
): {
  position: Position;
  market: PerpMarket;
} {
  return {
    position: {
      absSize: new BigNumber(absSize),
      isLong,
      entryPrice: new BigNumber(entry),
    } as Position,
    market: {
      roundSizeToLot: (v: BigNumber) => v,
      // 镜像真实 PerpMarket：notional = price × size ≥ $10。
      isAboveMinNotional: (p: BigNumber.Value, s: BigNumber.Value) =>
        new BigNumber(p).times(s).gte(10),
    } as PerpMarket,
  };
}

describe("computeClosePlan", () => {
  it("pct=100 → 全仓 size，long 平仓 estPnl = (fill − entry) × size", () => {
    const { position, market } = stub("2", true, "1000");
    const plan = computeClosePlan(position, market, 100, "1100");
    expect(plan.lotSize.toFixed()).toBe("2");
    expect(plan.sizeStr).toBe("2");
    expect(plan.estPnl?.toFixed()).toBe("200"); // (1100−1000)×2
  });

  it("pct=50 → 半仓 size，short 平仓 estPnl = (entry − fill) × size", () => {
    const { position, market } = stub("4", false, "1000");
    const plan = computeClosePlan(position, market, 50, "900");
    expect(plan.lotSize.toFixed()).toBe("2"); // 4×0.5
    expect(plan.estPnl?.toFixed()).toBe("200"); // (1000−900)×2
  });

  it("fillPrice 缺省 → estPnl null（size 仍算）", () => {
    const { position, market } = stub("3", true, "1000");
    const plan = computeClosePlan(position, market, 100, undefined);
    expect(plan.lotSize.toFixed()).toBe("3");
    expect(plan.estPnl).toBeNull();
  });

  it("pct=0 → sub-lot 0，sizeStr '0'，estPnl null（即便有 fillPrice）", () => {
    const { position, market } = stub("3", true, "1000");
    const plan = computeClosePlan(position, market, 0, "1100");
    expect(plan.sizeStr).toBe("0");
    expect(plan.estPnl).toBeNull();
  });

  it("部分平仓且名义价值 < $10 → belowMinNotional true（HL 会拒，弹窗据此置灰）", () => {
    const { position, market } = stub("1", true, "1000");
    // pct=50 → lotSize 0.5，notional = 5×0.5 = 2.5 < $10，且非全平
    const plan = computeClosePlan(position, market, 50, "5");
    expect(plan.belowMinNotional).toBe(true);
  });

  it("全平即便名义价值 < $10 → belowMinNotional false（不锁死 dust 仓）", () => {
    const { position, market } = stub("1", true, "1000");
    // pct=100 → lotSize 1，notional = 5×1 = 5 < $10，但全平不拦
    const plan = computeClosePlan(position, market, 100, "5");
    expect(plan.belowMinNotional).toBe(false);
  });

  it("部分平仓但名义价值 ≥ $10 → belowMinNotional false", () => {
    const { position, market } = stub("4", true, "1000");
    const plan = computeClosePlan(position, market, 50, "1100"); // 2×1100 ≫ $10
    expect(plan.belowMinNotional).toBe(false);
  });
});

describe("pctFromSize", () => {
  it("按官方整数展示舍入 size/|持仓|×100", () => {
    expect(pctFromSize(new BigNumber("4"), "1")).toBe(25);
    expect(pctFromSize(new BigNumber("4"), "4")).toBe(100);
    expect(pctFromSize(new BigNumber("0.5929"), "0.001")).toBe(0);
    expect(pctFromSize(new BigNumber("0.5929"), "0.01")).toBe(2);
  });

  it("超出 |持仓| → 收敛到 100", () => {
    expect(pctFromSize(new BigNumber("4"), "10")).toBe(100);
  });

  it("NaN / 空串 → 0", () => {
    expect(pctFromSize(new BigNumber("4"), "abc")).toBe(0);
    expect(pctFromSize(new BigNumber("4"), "")).toBe(0);
  });

  it("空仓（absSize ≤ 0）→ 0（除零守卫）", () => {
    expect(pctFromSize(new BigNumber("0"), "1")).toBe(0);
  });
});
