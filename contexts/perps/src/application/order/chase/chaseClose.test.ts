import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { Position } from "../../../domain/entities/Position";
import { buildChaseCloseInput, resolveChaseCloseDraft } from "./chaseClose";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

describe("buildChaseCloseInput", () => {
  it("long 平仓取 sell、按比例格式化 size，并强制 reduce-only", () => {
    const position = new Position({
      coin: "BTC",
      signedSize: "0.5",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    expect(buildChaseCloseInput({ position, market, pct: 50 })).toEqual({
      market,
      side: "sell",
      size: "0.25",
      reduceOnly: true,
    });
  });

  it("selected size 直接进入启动 payload，不按整数 percentage 反算", () => {
    const position = new Position({
      coin: "BTC",
      signedSize: "0.5929",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    expect(buildChaseCloseInput({ position, market, size: "0.01" })).toEqual({
      market,
      side: "sell",
      size: "0.01",
      reduceOnly: true,
    });
  });

  it("flat 或零比例不可启动", () => {
    const flat = new Position({
      coin: "BTC",
      signedSize: "0",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    expect(buildChaseCloseInput({ position: flat, market, pct: 100 })).toBeNull();
  });

  it("平仓方向决定 maker 首价与距离边界", () => {
    const position = new Position({
      coin: "BTC",
      signedSize: "0.5",
      entryPrice: "50000",
      leverage: 10,
      marginMode: "cross",
    });
    const draft = resolveChaseCloseDraft({
      position,
      market,
      bbo: { bid: new BigNumber("49990"), ask: new BigNumber("50010") },
      boundaryEnabled: true,
      boundaryUnit: "percent",
      boundaryValue: "5",
    });
    expect(draft.currentPrice?.toFixed()).toBe("50009");
    expect(draft.boundary).toEqual({
      boundaryPrice: "47510",
      distanceExceeded: false,
      valid: true,
    });
  });
});
