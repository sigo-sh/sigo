import { describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import {
  resolveTpslAmountEdit,
  resolveTpslPriceEdit,
  resolveTpslUnitChange,
  type TpslBindingInputs,
  type TpslDraftBinding,
} from "./tpslBinding";

// long / entry 1000 / 10x / size 2 —— 据 TpslCalculator 公式：
//   tp%  = (px−entry)/entry × lev × 100；tp$ = (px−entry) × size
const inputs: TpslBindingInputs = { side: "buy", entry: "1000", leverage: 10, sizeAsset: "2" };
const officialInputs: TpslBindingInputs = {
  side: "buy",
  entry: "1900",
  leverage: 25,
  sizeAsset: "0.01",
};

function draft(over: Partial<TpslDraftBinding> = {}): TpslDraftBinding {
  return {
    tpTriggerPrice: "",
    tpGain: "",
    amountUnit: "%",
    slTriggerPrice: "",
    slLoss: "",
    tpInputSource: "trigger",
    slInputSource: "trigger",
    ...over,
  };
}

const eth = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

describe("resolveTpslPriceEdit", () => {
  it.each([
    ["1950", "0.5", "1"],
    ["2000", "1", "1"],
    ["2050", "1.5", "2"],
    ["1750", "-1.5", "-2"],
  ])(
    "tp «$»：触发价 %s 的原始金额 %s → %s（ROUND_HALF_UP 到整数）",
    (triggerPrice, raw, expected) => {
      expect(
        resolveTpslPriceEdit("tp", triggerPrice, draft({ amountUnit: "$" }), officialInputs),
      ).toEqual({
        tpTriggerPrice: triggerPrice,
        tpGain: expected,
        tpInputSource: "trigger",
      });
    },
  );

  it.each([
    ["2000", "131.57"],
    ["1950", "65.78"],
    ["1917", "22.36"],
    ["1800", "-131.58"],
  ])("tp 百分比：触发价 %s → ROE 按官方口径向下取整为 %s", (triggerPrice, expectedGain) => {
    expect(resolveTpslPriceEdit("tp", triggerPrice, draft(), officialInputs)).toEqual({
      tpTriggerPrice: triggerPrice,
      tpGain: expectedGain,
      tpInputSource: "trigger",
    });
  });

  it("tp «%»：触发价 1100 → 回填 ROE 100.00%", () => {
    expect(resolveTpslPriceEdit("tp", "1100", draft(), inputs)).toEqual({
      tpTriggerPrice: "1100",
      tpGain: "100.00",
      tpInputSource: "trigger",
    });
  });

  it("tp «$»：触发价 1100 → 回填 USD 200（=100×size2）", () => {
    expect(resolveTpslPriceEdit("tp", "1100", draft({ amountUnit: "$" }), inputs)).toEqual({
      tpTriggerPrice: "1100",
      tpGain: "200",
      tpInputSource: "trigger",
    });
  });

  it("tp «$»：四舍五入到整数且不补零", () => {
    expect(
      resolveTpslPriceEdit("tp", "2000.5", draft({ amountUnit: "$" }), officialInputs),
    ).toEqual({
      tpTriggerPrice: "2000.5",
      tpGain: "1",
      tpInputSource: "trigger",
    });
  });

  it("sl «%»：触发价 900 → 回填亏损 100.00%", () => {
    expect(resolveTpslPriceEdit("sl", "900", draft(), inputs)).toEqual({
      slTriggerPrice: "900",
      slLoss: "100.00",
      slInputSource: "trigger",
    });
  });

  it("sl «%»：非整值 loss 同样按官方口径向下取整", () => {
    expect(resolveTpslPriceEdit("sl", "1800", draft(), officialInputs)).toEqual({
      slTriggerPrice: "1800",
      slLoss: "131.57",
      slInputSource: "trigger",
    });
  });

  it("空串 → 清空对端 amount", () => {
    expect(
      resolveTpslPriceEdit("tp", "", draft({ tpTriggerPrice: "1100", tpGain: "100.00" }), inputs),
    ).toEqual({
      tpTriggerPrice: "",
      tpGain: "",
      tpInputSource: "trigger",
    });
  });
});

describe("resolveTpslAmountEdit", () => {
  it.each([
    ["tp", "500", "2280"],
    ["sl", "500", "1520"],
  ] as const)("%s «%%»：金额 500 回填 %s", (kind, value, expected) => {
    expect(resolveTpslAmountEdit(kind, value, draft(), officialInputs, eth)).toEqual(
      kind === "tp"
        ? { tpGain: value, tpTriggerPrice: expected, tpInputSource: "amount" }
        : { slLoss: value, slTriggerPrice: expected, slInputSource: "amount" },
    );
  });

  it("tp «%»：ROE 100 → 回填触发价 1100", () => {
    expect(resolveTpslAmountEdit("tp", "100", draft(), inputs, eth)).toEqual({
      tpGain: "100",
      tpTriggerPrice: "1100",
      tpInputSource: "amount",
    });
  });

  // 🔑 回填与提交必须同门同方向（ADR-0134 决策 1）：子单是**退出方向**的 reduce-only 单，
  // 与父单相反。父单 buy ⇒ 退出 sell ⇒ 非法价向上取；父单 sell ⇒ 退出 buy ⇒ 向下取。
  // 两例的派生触发价都是 1000.25（= entry + $0.5 / 2 ETH），ETH 的 5 sig figs 容不下它。
  it("方向锁：父单 buy 的 TP ⇒ 回填触发价按退出方向 sell 向上取", () => {
    expect(
      resolveTpslAmountEdit("tp", "0.5", draft({ amountUnit: "$" }), inputs, eth),
    ).toMatchObject({ tpTriggerPrice: "1000.3" });
  });

  it("方向锁：父单 sell 的 SL ⇒ 回填触发价按退出方向 buy 向下取", () => {
    expect(
      resolveTpslAmountEdit(
        "sl",
        "0.5",
        draft({ amountUnit: "$" }),
        { ...inputs, side: "sell" },
        eth,
      ),
    ).toMatchObject({ slTriggerPrice: "1000.2" });
  });

  it("空串 → 清空对端触发价", () => {
    expect(resolveTpslAmountEdit("tp", "", draft({ tpTriggerPrice: "1100" }), inputs, eth)).toEqual(
      {
        tpGain: "",
        tpTriggerPrice: "",
        tpInputSource: "amount",
      },
    );
  });
});

describe("resolveTpslUnitChange", () => {
  it("共享单位 %→$：一次 patch 按两腿当前触发价重算 Gain/Loss", () => {
    expect(
      resolveTpslUnitChange("$", draft({ tpTriggerPrice: "1100", slTriggerPrice: "900" }), inputs),
    ).toEqual({ amountUnit: "$", tpGain: "200", slLoss: "200" });
  });

  it("触发价为空时切单位 → 金额留空", () => {
    expect(
      resolveTpslUnitChange("$", draft({ tpTriggerPrice: "", slTriggerPrice: "" }), inputs),
    ).toEqual({
      amountUnit: "$",
      tpGain: "",
      slLoss: "",
    });
  });
});
