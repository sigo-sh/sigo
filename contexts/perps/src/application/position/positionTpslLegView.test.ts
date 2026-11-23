import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../domain/entities/PerpMarket";
import { Position } from "../../domain/entities/Position";
import {
  buildPositionTpslLegView,
  positionTpslCorrectRoeInput,
  positionTpslTriggerPriceFromAmount,
  positionTpslTriggerPriceFromRoe,
} from "./positionTpslLegView";

// BTC szDecimals=3 → 价格 5 sig figs、priceMaxDecimals=3；formatPrice("63000")==="63000"。
const market = new PerpMarket({
  coin: "BTC",
  assetIndex: 3,
  szDecimals: 3,
  maxLeverage: 50,
  onlyIsolated: false,
  isDelisted: false,
});

// entry 60000 / lev 10 / absSize 0.5：ROE% = (Δprice/entry)×lev×100 → 每 +6000 = +100%。
const longPosition = new Position({
  coin: "BTC",
  signedSize: "0.5",
  entryPrice: "60000",
  leverage: 10,
  marginMode: "cross",
});

const shortPosition = new Position({
  coin: "BTC",
  signedSize: "-0.5",
  entryPrice: "60000",
  leverage: 10,
  marginMode: "cross",
});

const size = new BigNumber("0.5");

describe("buildPositionTpslLegView", () => {
  it("long TP «%»：触发价 63000 → ROE 50 / slider 50 / amount 50 / 估算 ≥ +50%", () => {
    const view = buildPositionTpslLegView({
      kind: "tp",
      triggerPrice: "63000",
      position: longPosition,
      appliedSize: size,
      amountUnit: "%",
    });

    expect(view.sliderValue).toBe(50);
    expect(view.sliderMax).toBe(200);
    expect(view.amountValue).toBe("50");
    expect(view.estimate).toEqual({
      comparator: "≥",
      isGain: true,
      roeText: "+50.00%",
      pnlText: "+1,500.00", // signed move 3000 × size 0.5 = 1500
    });
  });

  it("long TP «$»：amount 显示按应用数量的 USD PnL（3000×0.5=1500.00）", () => {
    const view = buildPositionTpslLegView({
      kind: "tp",
      triggerPrice: "63000",
      position: longPosition,
      appliedSize: size,
      amountUnit: "$",
    });

    expect(view.amountValue).toBe("1500.00");
  });

  it("ROE 超 200 → slider 钳制到 200，amount«%» 与估算保留真实 ROE", () => {
    // 触发价 78000 → ROE 300；slider 有界，文本输入与估算表达真值。
    const view = buildPositionTpslLegView({
      kind: "tp",
      triggerPrice: "78000",
      position: longPosition,
      appliedSize: size,
      amountUnit: "%",
    });

    expect(view.sliderValue).toBe(200);
    expect(view.amountValue).toBe("300");
    expect(view.estimate?.roeText).toBe("+300.00%");
  });

  it("SL ROE 超 200 → 输入显示与估算一致，失焦纠正后 round-trip 不改触发价", () => {
    const originalTriggerPrice = "78000";
    const view = buildPositionTpslLegView({
      kind: "sl",
      triggerPrice: originalTriggerPrice,
      position: shortPosition,
      appliedSize: size,
      amountUnit: "%",
    });

    expect(view.sliderValue).toBe(200);
    expect(view.amountValue).toBe("300");
    expect(view.estimate?.roeText).toBe("−300.00%");

    const correctedRoe = positionTpslCorrectRoeInput(view.amountValue);
    expect(positionTpslTriggerPriceFromRoe(correctedRoe, "sl", shortPosition, market)).toBe(
      originalTriggerPrice,
    );
  });

  it("TP long 触发价低于 entry = 减亏出场（实亏）→ slider 归 0 / amount«%» 留空 / 估算诚实显 «−»", () => {
    // 砍掉 wrongSideOfEntry 后此单 HL 合法（涨到 57000 减亏出场）；符号按**实际**盈亏 → «−»，不再谎报 «+»。
    const view = buildPositionTpslLegView({
      kind: "tp",
      triggerPrice: "57000",
      position: longPosition,
      appliedSize: size,
      amountUnit: "%",
    });

    expect(view.sliderValue).toBe(0);
    expect(view.amountValue).toBe("");
    expect(view.estimate?.isGain).toBe(false);
    expect(view.estimate?.roeText).toBe("−50.00%");
  });

  it("空触发价 → slider 0 / amount 空 / 估算 undefined", () => {
    const view = buildPositionTpslLegView({
      kind: "tp",
      triggerPrice: "",
      position: longPosition,
      appliedSize: size,
      amountUnit: "%",
    });

    expect(view.sliderValue).toBe(0);
    expect(view.amountValue).toBe("");
    expect(view.estimate).toBeUndefined();
  });

  it("SL long：触发价 57000 低于 entry = 正常止损（实亏）→ 符号 «−» / 比较符 «≤»", () => {
    // 跌到 57000 触发止损、实亏 → isGain=false、符号 «−»。
    const view = buildPositionTpslLegView({
      kind: "sl",
      triggerPrice: "57000",
      position: longPosition,
      appliedSize: size,
      amountUnit: "%",
    });

    expect(view.sliderValue).toBe(50);
    expect(view.estimate).toEqual({
      comparator: "≤",
      isGain: false,
      roeText: "−50.00%",
      pnlText: "−1,500.00",
    });
  });

  it("SL long：触发价 63000 高于 entry = 锁利保护性止损（实盈）→ 符号 «+»（不再谎报 «−»）", () => {
    // 砍掉 wrongSideOfEntry 后此单 HL 合法（把止损上移到成本之上锁利）；符号按实际盈亏 → «+»。
    const view = buildPositionTpslLegView({
      kind: "sl",
      triggerPrice: "63000",
      position: longPosition,
      appliedSize: size,
      amountUnit: "%",
    });

    expect(view.estimate?.isGain).toBe(true);
    expect(view.estimate?.roeText).toBe("+50.00%");
    expect(view.estimate?.pnlText).toBe("+1,500.00");
  });

  it("validity：mark 已越过触发价 → immediateTrigger + needAbove 方向；无 mark → null（fail-open）", () => {
    // long TP 触发价 63000、mark 64000（已 ≥ 触发价）→ 立即成交；合法要求触发价高于当前价 → needAbove=true。
    const crossed = buildPositionTpslLegView({
      kind: "tp",
      triggerPrice: "63000",
      position: longPosition,
      appliedSize: size,
      amountUnit: "%",
      markPrice: "64000",
    });
    expect(crossed.validity).toEqual({ code: "immediateTrigger", needAbove: true });

    // mark 未越过（62000 < 63000）→ 合法。
    const ok = buildPositionTpslLegView({
      kind: "tp",
      triggerPrice: "63000",
      position: longPosition,
      appliedSize: size,
      amountUnit: "%",
      markPrice: "62000",
    });
    expect(ok.validity).toBeNull();

    // 无 mark → 不判定。
    const noMark = buildPositionTpslLegView({
      kind: "tp",
      triggerPrice: "63000",
      position: longPosition,
      appliedSize: size,
      amountUnit: "%",
    });
    expect(noMark.validity).toBeNull();
  });

  it("SL 真值 ROE 233% → amount«%» 与估算 roeText 不分叉（同面板同口径）", () => {
    // short entry 60000 / lev 10，SL 触发价 74000 → Δ14000/60000×10×100 = 233.33% 亏损。
    const view = buildPositionTpslLegView({
      kind: "sl",
      triggerPrice: "74000",
      position: shortPosition,
      appliedSize: size,
      amountUnit: "%",
    });

    expect(view.estimate?.roeText).toBe("−233.33%");
    expect(view.amountValue).toBe("233");
    // slider 仍钳制在上限（有界控件，行为不回退）。
    expect(view.sliderValue).toBe(200);
    expect(view.sliderMax).toBe(200);
  });

  it("short 持仓：TP 触发价低于 entry → 比较符 «≤»", () => {
    const view = buildPositionTpslLegView({
      kind: "tp",
      triggerPrice: "54000",
      position: shortPosition,
      appliedSize: size,
      amountUnit: "%",
    });

    expect(view.sliderValue).toBe(100); // Δ6000/60000×10×100
    expect(view.estimate?.comparator).toBe("≤");
  });
});

describe("positionTpslTriggerPriceFromRoe", () => {
  it("«%» ROE → 触发价（long TP：50% → 63000）", () => {
    expect(positionTpslTriggerPriceFromRoe("50", "tp", longPosition, market)).toBe("63000");
  });

  it("ROE 超 200 不钳制（long TP：300% → 78000）", () => {
    expect(positionTpslTriggerPriceFromRoe("300", "tp", longPosition, market)).toBe("78000");
  });

  it("SL long：50% → entry 下方 57000", () => {
    expect(positionTpslTriggerPriceFromRoe("50", "sl", longPosition, market)).toBe("57000");
  });

  it("非法 ROE → clamp 到 0 → 触发价 = entry（60000）", () => {
    expect(positionTpslTriggerPriceFromRoe("abc", "tp", longPosition, market)).toBe("60000");
  });

  it("ROE 框回填不静默改触发价（>200% 不被夹到 200% 对应价）", () => {
    // 用户填 SL 触发价 74000（ROE 233%）→ 碰一下 ROE 框（值未改）回填 → 触发价必须仍在 233% 档。
    const view = buildPositionTpslLegView({
      kind: "sl",
      triggerPrice: "74000",
      position: shortPosition,
      appliedSize: size,
      amountUnit: "%",
    });
    const roundTripped = positionTpslTriggerPriceFromRoe(
      view.amountValue,
      "sl",
      shortPosition,
      market,
    );
    // 233% 取整后的最近价，绝不能是 72000（200% 夹后值）。
    expect(roundTripped).toBe("73980");
  });
});

describe("positionTpslTriggerPriceFromAmount", () => {
  it("«$» amount → 触发价（1500 / size 0.5 = Δ3000 → 63000）", () => {
    expect(positionTpslTriggerPriceFromAmount("1500", "tp", longPosition, size, market)).toBe(
      "63000",
    );
  });

  it("空串 → 留空", () => {
    expect(positionTpslTriggerPriceFromAmount("", "tp", longPosition, size, market)).toBe("");
  });

  it("«$» 不钳制：大额直接换算（6000 / 0.5 = Δ12000 → 72000）", () => {
    expect(positionTpslTriggerPriceFromAmount("6000", "tp", longPosition, size, market)).toBe(
      "72000",
    );
  });
});

describe("positionTpslCorrectRoeInput", () => {
  it("保留无上限的非负 ROE 并取整", () => {
    expect(positionTpslCorrectRoeInput("250")).toBe("250");
    expect(positionTpslCorrectRoeInput("-5")).toBe("0");
    expect(positionTpslCorrectRoeInput("abc")).toBe("0");
    expect(positionTpslCorrectRoeInput("49.6")).toBe("50");
  });
});
