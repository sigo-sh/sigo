import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import type { PositionMarginView } from "../margin/MarginService";
import { buildPositionShareSnapshot } from "./positionShareSnapshot";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function position(signedSize: string, leverage = 20): Position {
  return new Position({
    coin: "BTC",
    signedSize,
    entryPrice: "64231.5",
    leverage,
    marginMode: "cross",
  });
}

function view(roe: string): PositionMarginView {
  return {
    notional: new BigNumber(0),
    initialMargin: new BigNumber(0),
    maintenanceMargin: new BigNumber(0),
    marginRatio: new BigNumber(0),
    unrealizedPnL: new BigNumber(0),
    returnOnEquity: new BigNumber(roe),
    liquidationPrice: null,
  };
}

describe("buildPositionShareSnapshot", () => {
  it("多头盈利：LONG 徽章 + 带 + 号 ROE + profit 口径", () => {
    const snap = buildPositionShareSnapshot({
      position: position("0.5"),
      market,
      markPrice: "65000",
      view: view("0.0512"),
    });
    expect(snap.directionText).toBe("LONG 20X");
    expect(snap.isLong).toBe(true);
    expect(snap.roeText).toBe("+5.1%");
    expect(snap.tone).toBe("profit");
    expect(snap.displayName).toBe("BTC-USDC");
  });

  it("空头亏损：SHORT 徽章 + 负号 ROE + loss 口径（亏损照样出卡，不隐藏）", () => {
    const snap = buildPositionShareSnapshot({
      position: position("-0.5", 10),
      market,
      markPrice: "65000",
      view: view("-0.2345"),
    });
    expect(snap.directionText).toBe("SHORT 10X");
    expect(snap.isLong).toBe(false);
    expect(snap.roeText).toBe("-23.5%");
    expect(snap.tone).toBe("loss");
  });

  it("ROE 恒 1 位小数（HALF_UP，零无 + 号）", () => {
    expect(
      buildPositionShareSnapshot({
        position: position("1"),
        market,
        markPrice: "65000",
        view: view("0.123456789"),
      }).roeText,
    ).toBe("+12.3%");
    expect(
      buildPositionShareSnapshot({
        position: position("1"),
        market,
        markPrice: "65000",
        view: view("0"),
      }).roeText,
    ).toBe("0.0%");
  });

  it("入场价 / 标记价走镜像权威值门（千分位 + 展示精度，半位 HALF_UP）", () => {
    const snap = buildPositionShareSnapshot({
      position: position("1"),
      market,
      markPrice: "65123.4",
      view: view("0.01"),
    });
    // 64231.5 是半位样本：镜像门 HALF_UP → 64,232（旧的 FLOOR 门会印 64,231，与官方差一分）。
    expect(snap.entryPriceText).toBe("64,232");
    expect(snap.markPriceText).toBe("65,123");
  });

  it("非零价格按展示精度舍入成 0 时降级为 —", () => {
    const snap = buildPositionShareSnapshot({
      position: new Position({
        coin: "BTC",
        signedSize: "1",
        entryPrice: "0.0001",
        leverage: 20,
        marginMode: "cross",
      }),
      market,
      markPrice: "0.0001",
      view: view("0.01"),
    });
    expect(snap.entryPriceText).toBe("—");
    expect(snap.markPriceText).toBe("—");
  });

  it('mark 未到（快照读回退 ""、无 view）：标记价与 ROE 降级为 —，卡面其余照常', () => {
    const snap = buildPositionShareSnapshot({
      position: position("1"),
      market,
      markPrice: "",
      view: undefined,
    });
    expect(snap.markPriceText).toBe("—");
    expect(snap.roeText).toBe("—");
    expect(snap.tone).toBe("unknown");
    expect(snap.directionText).toBe("LONG 20X");
    expect(snap.entryPriceText).toBe("64,232");
  });
});
