import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import type { PositionMarginView } from "../margin/MarginService";
import { fundingCellDisplay, pnlCellDisplay } from "./positionCellSelectors";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 0,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

function view(pnl: string, roe: string): PositionMarginView {
  return {
    notional: new BigNumber(0),
    initialMargin: new BigNumber(0),
    maintenanceMargin: new BigNumber(0),
    marginRatio: new BigNumber(0),
    unrealizedPnL: new BigNumber(pnl),
    returnOnEquity: new BigNumber(roe),
    liquidationPrice: null,
  };
}

describe("pnlCellDisplay", () => {
  it("持仓 PnL 金额按 ROUND_HALF_UP 展示", () => {
    const d = pnlCellDisplay(view("1135.755", "0"));

    expect(d.text).toBe("+$1,135.76");
  });

  it("盈利：+$abs (+roe%) 绿色", () => {
    const d = pnlCellDisplay(view("123.456", "0.1396"));
    expect(d.text).toMatch(/^\+\$/);
    expect(d.roeText).toBe("(+14.0%)");
    expect(d.className).toBe("text-long");
  });

  it("亏损：-$abs (-roe%) 红色（abs 后再格式化，符号不进数字）", () => {
    const d = pnlCellDisplay(view("-9.5", "-0.0234"));
    expect(d.text).toMatch(/^-\$/);
    expect(d.text).not.toContain("--");
    expect(d.roeText).toBe("(-2.3%)");
    expect(d.className).toBe("text-short");
  });

  it("零 PnL 按非负处理（+ 号、绿色，与现行 UI 行为一致）", () => {
    const d = pnlCellDisplay(view("0", "0"));
    expect(d.text).toMatch(/^\+\$/);
    expect(d.roeText).toBe("(+0.0%)");
    expect(d.className).toBe("text-long");
  });

  it("ROE 从精确值直接 ROUND_HALF_UP 到 1 位小数，不受全局舍入配置影响", () => {
    const previousRoundingMode = BigNumber.config().ROUNDING_MODE;
    BigNumber.config({ ROUNDING_MODE: BigNumber.ROUND_DOWN });
    try {
      expect(pnlCellDisplay(view("1", "0.0015")).roeText).toBe("(+0.2%)");
    } finally {
      if (previousRoundingMode !== undefined) {
        BigNumber.config({ ROUNDING_MODE: previousRoundingMode });
      }
    }
  });
});

describe("fundingCellDisplay（HL 正值=已付 → UI 取负）", () => {
  it("已付资金费（HL 正）→ UI 负、红色", () => {
    const d = fundingCellDisplay(new BigNumber("12.345"));
    expect(d.text).toBe("-$12.35");
    expect(d.className).toBe("text-short");
  });

  it("已收资金费（HL 负）→ UI 正、绿色，官方口径不加 `+`", () => {
    const d = fundingCellDisplay(new BigNumber("-3.2"));
    expect(d.text).toBe("$3.20");
    expect(d.className).toBe("text-long");
  });

  it("零 → 灰色", () => {
    const d = fundingCellDisplay(new BigNumber(0));
    expect(d.className).toBe("text-muted-foreground");
  });

  it("符号按 HL 原值判：已付 0.004 → -$0.00（down），已收 0.004 → $0.00（up）", () => {
    expect(fundingCellDisplay(new BigNumber("0.004")).text).toBe("-$0.00");
    expect(fundingCellDisplay(new BigNumber("-0.004")).text).toBe("$0.00");
  });
});

describe("fundingCellDisplay 的 shell-neutral tone（跨壳消费口）", () => {
  it("已付资金费（HL 正）→ tone=down", () => {
    expect(fundingCellDisplay(new BigNumber("12.345")).tone).toBe("down");
  });

  it("已收资金费（HL 负）→ tone=up", () => {
    expect(fundingCellDisplay(new BigNumber("-3.2")).tone).toBe("up");
  });

  it("零 → tone=neutral 且印 -$0.00（官方 -0 口径）", () => {
    const d = fundingCellDisplay(new BigNumber(0));
    expect(d.tone).toBe("neutral");
    expect(d.text).toBe("-$0.00");
  });

  it("wire 缺 cumFunding → 实体归一化为 0 → 与显式零同解（不出 — / NaN）", () => {
    const position = new Position({
      coin: "SOL",
      signedSize: "1",
      entryPrice: "100",
      leverage: 10,
      marginMode: "cross",
    });
    const d = fundingCellDisplay(position.cumFunding.sinceOpen);
    expect(d.text).toBe("-$0.00");
    expect(d.tone).toBe("neutral");
  });
});
