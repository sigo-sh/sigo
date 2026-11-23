import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import {
  assessPositionTpslDraft,
  positionTpslDefaultFixedSize,
  positionTpslFixedSizeFromPercent,
  positionTpslFixedSizeToPercent,
  type PositionTpslDraft,
} from "./PositionTpsl";

const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 3,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

const longPosition = new Position({
  coin: "BTC",
  signedSize: "0.5",
  entryPrice: "60000",
  leverage: 10,
  marginMode: "cross",
});

const shortPosition = new Position({
  coin: "BTC",
  signedSize: "-2",
  entryPrice: "60000",
  leverage: 10,
  marginMode: "cross",
});

function draft(patch: Partial<PositionTpslDraft>): PositionTpslDraft {
  return {
    mode: "entire",
    fixedSize: "",
    tp: { enabled: false, orderType: "market", triggerPrice: "", limitPrice: "" },
    sl: { enabled: false, orderType: "market", triggerPrice: "", limitPrice: "" },
    ...patch,
  };
}

describe("assessPositionTpslDraft", () => {
  it("整仓 long Market TP → positionTpsl + size=0 + 10% 市价保护价", () => {
    const result = assessPositionTpslDraft(
      draft({
        tp: { enabled: true, orderType: "market", triggerPrice: "66000", limitPrice: "" },
      }),
      {
        position: longPosition,
        market,
        markPrice: "61000",
      },
    );

    expect(result).toMatchObject({
      canSubmit: true,
      grouping: "positionTpsl",
      orders: [
        {
          side: "sell",
          size: "0",
          price: "59400",
          triggerPrice: "66000",
          isMarket: true,
          tpsl: "tp",
        },
      ],
    });
  });

  it("固定尺寸 short Limit SL → positionTpsl + 独立 trigger/limit price", () => {
    const result = assessPositionTpslDraft(
      draft({
        mode: "fixed",
        fixedSize: "0.5",
        sl: { enabled: true, orderType: "limit", triggerPrice: "66000", limitPrice: "66500" },
      }),
      {
        position: shortPosition,
        market,
        markPrice: "61000",
      },
    );

    expect(result).toMatchObject({
      canSubmit: true,
      grouping: "positionTpsl",
      orders: [
        {
          side: "buy",
          size: "0.5",
          price: "66500",
          triggerPrice: "66000",
          isMarket: false,
          tpsl: "sl",
        },
      ],
    });
  });

  it("固定尺寸 short Market SL → positionTpsl 仍按固定 10% 保护", () => {
    const result = assessPositionTpslDraft(
      draft({
        mode: "fixed",
        fixedSize: "0.5",
        sl: { enabled: true, orderType: "market", triggerPrice: "66000", limitPrice: "" },
      }),
      {
        position: shortPosition,
        market,
        markPrice: "61000",
      },
    );

    expect(result).toMatchObject({
      canSubmit: true,
      grouping: "positionTpsl",
      orders: [{ side: "buy", size: "0.5", price: "72600", isMarket: true, tpsl: "sl" }],
    });
  });

  it("未启用任一 TP/SL leg → missingLeg", () => {
    const result = assessPositionTpslDraft(draft({}), {
      position: longPosition,
      market,
      markPrice: "61000",
    });

    expect(result.canSubmit).toBe(false);
    expect(result.blockers).toContain("missingLeg");
    expect(result.orders).toEqual([]);
  });

  it("Limit leg 必须填独立 limit price", () => {
    const result = assessPositionTpslDraft(
      draft({
        tp: { enabled: true, orderType: "limit", triggerPrice: "66000", limitPrice: "" },
      }),
      {
        position: longPosition,
        market,
        markPrice: "61000",
      },
    );

    expect(result.canSubmit).toBe(false);
    expect(result.blockers).toContain("missingLimitPrice");
  });

  it("mark price 已越过触发条件时阻断 immediateTriggerRisk", () => {
    const result = assessPositionTpslDraft(
      draft({
        sl: { enabled: true, orderType: "market", triggerPrice: "61000", limitPrice: "" },
      }),
      {
        position: longPosition,
        market,
        markPrice: "60000",
      },
    );

    expect(result.canSubmit).toBe(false);
    expect(result.blockers).toContain("immediateTriggerRisk");
  });
});

describe("position TP/SL fixed-size percent helpers", () => {
  it("默认 fixed size = 整仓 size", () => {
    expect(positionTpslDefaultFixedSize({ position: longPosition, market })).toBe("0.5");
  });

  it("fixed size ↔ percent 双向换算", () => {
    expect(positionTpslFixedSizeToPercent("0.25", longPosition).toFixed(0)).toBe("50");
    expect(positionTpslFixedSizeFromPercent(50, { position: longPosition, market })).toBe("0.25");
  });

  it("percent 会 clamp 到 0-100，0 清空，超 100 回整仓", () => {
    expect(positionTpslFixedSizeFromPercent(0, { position: longPosition, market })).toBe("");
    expect(positionTpslFixedSizeFromPercent(150, { position: longPosition, market })).toBe("0.5");
  });
});
