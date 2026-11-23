import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import type { OutcomePosition } from "@sigla/outcome";

import { sortOutcomePositionRows } from "./sortOutcomePositionRows";

function row(patch: Partial<OutcomePosition>): OutcomePosition {
  return {
    token: 0,
    coin: "+0",
    side: "yes",
    sideLabel: "Yes",
    marketKey: "market:outcome:0",
    activeGroupKey: "market:outcome:0",
    marketLabel: "Market",
    tradeSlug: undefined,
    market: null,
    browseMarket: null,
    size: new BigNumber(0),
    availableSize: new BigNumber(0),
    entryNotional: new BigNumber(0),
    entryPrice: null,
    markPrice: null,
    orderMid: null,
    positionValue: null,
    pnl: null,
    roePercent: null,
    pnlDisplay: null,
    payoutIfWin: new BigNumber(0),
    canClose: false,
    closeIssue: null,
    ...patch,
  };
}

describe("sortOutcomePositionRows", () => {
  it("positionValue desc（父票默认排序）", () => {
    const rows = [
      row({ token: 1, positionValue: new BigNumber(5) }),
      row({ token: 2, positionValue: new BigNumber(20) }),
      row({ token: 3, positionValue: new BigNumber(10) }),
    ];

    const sorted = sortOutcomePositionRows(rows, { column: "positionValue", direction: "desc" });

    expect(sorted.map((r) => r.token)).toEqual([2, 3, 1]);
  });

  it("market 按名称排序，不按数值", () => {
    const rows = [row({ token: 1, marketLabel: "Zebra" }), row({ token: 2, marketLabel: "Apple" })];

    const sorted = sortOutcomePositionRows(rows, { column: "market", direction: "asc" });

    expect(sorted.map((r) => r.token)).toEqual([2, 1]);
  });

  it("null 值恒置后，不随升降方向翻转（fallback 行数值列全空）", () => {
    const rows = [
      row({ token: 1, pnl: new BigNumber(-5) }),
      row({ token: 2, pnl: null }),
      row({ token: 3, pnl: new BigNumber(5) }),
    ];

    const asc = sortOutcomePositionRows(rows, { column: "pnl", direction: "asc" });
    const desc = sortOutcomePositionRows(rows, { column: "pnl", direction: "desc" });

    expect(asc.map((r) => r.token)).toEqual([1, 3, 2]);
    expect(desc.map((r) => r.token)).toEqual([3, 1, 2]);
  });

  it("size / availableSize 是恒在的 BigNumber（非 null 列），按数值排序", () => {
    const rows = [
      row({ token: 1, size: new BigNumber(100), availableSize: new BigNumber(1) }),
      row({ token: 2, size: new BigNumber(5), availableSize: new BigNumber(50) }),
    ];

    expect(
      sortOutcomePositionRows(rows, { column: "size", direction: "desc" }).map((r) => r.token),
    ).toEqual([1, 2]);
    expect(
      sortOutcomePositionRows(rows, { column: "availableSize", direction: "desc" }).map(
        (r) => r.token,
      ),
    ).toEqual([2, 1]);
  });

  it("同值稳定排序，原序不动", () => {
    const rows = [
      row({ token: 1, positionValue: new BigNumber(10) }),
      row({ token: 2, positionValue: new BigNumber(10) }),
      row({ token: 3, positionValue: new BigNumber(10) }),
    ];

    const sorted = sortOutcomePositionRows(rows, { column: "positionValue", direction: "desc" });

    expect(sorted.map((r) => r.token)).toEqual([1, 2, 3]);
  });
});
