import { describe, expect, it } from "vitest";

import { DEFAULT_MAX_SLIPPAGE_BPS } from "@sigla/trading-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import { assessOrderDraft, type AssessOrderContext } from "./assessOrderDraft";
import { attachedTpslEntryPrice, editTpslLeg } from "./tpslBinding";

/** SIGLA-1144：附带 TP/SL 的入场参考价单一源——Market=盘口 mid、Limit=已填限价，缺失不回退 mark。 */

const sol = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

function draft(over: Partial<OrderDraft> = {}): OrderDraft {
  return {
    side: "buy",
    tab: "market",
    orderBasis: "size",
    sizeInput: "0.5",
    valueInput: "",
    marginInput: "",
    price: "",
    triggerPrice: "",
    tif: "Gtc",
    reduceOnly: false,
    tpsl: {
      enabled: true,
      tpTriggerPrice: "",
      slTriggerPrice: "",
      tpGain: "",
      slLoss: "",
      amountUnit: "%",
      tpInputSource: "trigger",
      slInputSource: "trigger",
    },
    twapRunningDays: "",
    twapRunningHours: "",
    twapRunningMinutes: "30",
    twapRandomize: false,
    twapAdvancedEnabled: false,
    twapTriggerPrice: "",
    twapMaxPrice: "",
    twapMinPrice: "",
    scaleStartPrice: "",
    scaleEndPrice: "",
    scaleTotalOrders: "",
    scaleSizeSkew: "1",
    trailingRetracement: "",
    trailingRetracementUnit: "percent",
    trailingActivationEnabled: false,
    trailingActivationPrice: "",
    ...over,
  };
}

function ctx(over: Partial<AssessOrderContext> = {}): AssessOrderContext {
  return {
    market: sol,
    leverage: 10,
    marginMode: "cross",
    canUseTradingMode: true,
    maxSlippageBps: DEFAULT_MAX_SLIPPAGE_BPS,
    mark: "100",
    mid: "102",
    ...over,
  };
}

function noMidCtx(): AssessOrderContext {
  const { mid: _mid, ...rest } = ctx();
  return rest;
}

describe("attachedTpslEntryPrice", () => {
  it("market 取 mid；缺 mid 为空串，不回退 mark", () => {
    expect(attachedTpslEntryPrice(draft(), "102")).toBe("102");
    expect(attachedTpslEntryPrice(draft(), undefined)).toBe("");
  });

  it("limit 取已填限价；未填为空串", () => {
    expect(attachedTpslEntryPrice(draft({ tab: "limit", price: "90" }), "102")).toBe("90");
    expect(attachedTpslEntryPrice(draft({ tab: "limit", price: "" }), "102")).toBe("");
  });
});

describe("editTpslLeg 入场参考价", () => {
  it("market：TP 价回填 Gain% 按 mid 算（mark≠mid）", () => {
    // mid 102：(112.2−102)/102×10×100 = 100%；若按 mark 100 则 122%
    const patch = editTpslLeg(draft(), { kind: "tp", field: "price", value: "112.2" }, ctx());
    expect(patch.tpGain).toBe("100.00");
  });

  it("market 无 mid：编辑 Gain 不回填触发价，不用 mark", () => {
    const patch = editTpslLeg(draft(), { kind: "tp", field: "amount", value: "10" }, noMidCtx());
    expect(patch.tpTriggerPrice).toBe("");
  });

  it("limit 未填价：编辑 Gain 不回填触发价", () => {
    const patch = editTpslLeg(
      draft({ tab: "limit", price: "" }),
      { kind: "tp", field: "amount", value: "10" },
      ctx(),
    );
    expect(patch.tpTriggerPrice).toBe("");
  });

  it("limit：仍取已填限价", () => {
    const patch = editTpslLeg(
      draft({ tab: "limit", price: "90" }),
      { kind: "tp", field: "price", value: "99" },
      ctx(),
    );
    // (99−90)/90×10×100 = 100%
    expect(patch.tpGain).toBe("100.00");
  });
});

describe("显示回填 == 提交 trigger", () => {
  it("market amount 源：回显触发价与 buildVars 子单 trigger 逐字相等", () => {
    const base = draft();
    const patch = editTpslLeg(base, { kind: "tp", field: "amount", value: "10" }, ctx());
    expect(patch.tpTriggerPrice).not.toBe("");
    const next = draft({ tpsl: { ...base.tpsl, ...patch } });
    const result = assessOrderDraft(next, ctx());
    expect(result.canSubmit).toBe(true);
    const vars = result.vars;
    if (vars === null || vars.kind !== "market") throw new Error("expected market vars");
    expect(vars.attachedTpsl?.[0]?.triggerPrice).toBe(patch.tpTriggerPrice);
  });
});
