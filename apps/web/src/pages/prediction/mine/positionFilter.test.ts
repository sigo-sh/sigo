import { describe, expect, it } from "vitest";

import { type PredictionPositionFields } from "@sigla/prediction";
import { PredictionPosition } from "@sigla/prediction/testing";

import { filterPositions } from "./positionFilter";

function position(cashPnl: number, asset = `0x${cashPnl}`): PredictionPosition {
  return new PredictionPosition({
    asset,
    conditionId: "0xc",
    size: 1,
    avgPrice: 0,
    initialValue: 1,
    currentValue: 1,
    cashPnl,
    percentPnl: 0,
    totalBought: 1,
    realizedPnl: 0,
    curPrice: 0,
    redeemable: false,
    title: "t",
    icon: null,
    eventSlug: null,
    outcome: "Yes",
  } satisfies PredictionPositionFields);
}

const POSITIONS = [position(10), position(-5), position(0), position(-20)];

describe("filterPositions", () => {
  it("All → 原样返回全集", () => {
    expect(filterPositions(POSITIONS, "All")).toHaveLength(4);
  });

  it("Profit / Loss 是全集的**划分**（不重不漏——加起来必须等于全集）", () => {
    const profit = filterPositions(POSITIONS, "Profit");
    const loss = filterPositions(POSITIONS, "Loss");
    expect(profit).toHaveLength(2); // +10 与持平的 0
    expect(loss).toHaveLength(2);
    // 任何一行都必须恰好落进一边——漏掉的行 = 用户的钱凭空消失。
    expect(profit.length + loss.length).toBe(POSITIONS.length);
  });

  it("持平（cashPnl = 0）归 Profit（与行内盈亏配色的 `>= 0` 判据同源，两处口径不打架）", () => {
    expect(filterPositions([position(0)], "Profit")).toHaveLength(1);
    expect(filterPositions([position(0)], "Loss")).toHaveLength(0);
  });

  it("筛在全集上跑：空结果是「筛没了」而非「没持仓」（两者的空态文案不同）", () => {
    expect(filterPositions([position(10)], "Loss")).toEqual([]);
  });

  it("空集不炸", () => {
    expect(filterPositions([], "Profit")).toEqual([]);
  });
});
