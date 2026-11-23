import { describe, expect, it } from "vitest";

import { createOrderTicketReducer } from "./createOrderTicketReducer";
import type { OrderTicketReducerConfig } from "./types";

type TestOrderType = "limit" | "market" | "stopLimit" | "stopMarket" | "scale" | "twap";
type TestSizeBasis = "size" | "value" | "margin";
type TestTimeInForce = "Gtc" | "Ioc" | "Alo";

interface TestState {
  readonly side: "buy" | "sell";
  readonly orderType: TestOrderType;
  readonly orderBasis: TestSizeBasis;
  readonly sizeInputs: Readonly<Record<TestSizeBasis, string>>;
  readonly price: string;
  readonly timeInForce: TestTimeInForce;
  readonly twapAdvancedEnabled: boolean;
  readonly twapTriggerPrice: string;
  readonly twapMaxPrice: string;
  readonly twapMinPrice: string;
  readonly reduceOnly: boolean;
  readonly tpslEnabled: boolean;
}

type TestExtensionIntent =
  | { readonly type: "toggleReduceOnly"; readonly enabled: boolean }
  | { readonly type: "toggleAttachedTpsl"; readonly enabled: boolean }
  | { readonly type: "toggleTwapAdvanced"; readonly enabled: boolean };

interface TestBookLevel {
  readonly price: string;
  readonly size?: string;
}

interface TestPreferences {
  readonly timeInForce: TestTimeInForce;
}

const INITIAL: TestState = {
  side: "buy",
  orderType: "limit",
  orderBasis: "size",
  sizeInputs: { size: "", value: "", margin: "" },
  price: "",
  timeInForce: "Gtc",
  twapAdvancedEnabled: false,
  twapTriggerPrice: "",
  twapMaxPrice: "",
  twapMinPrice: "",
  reduceOnly: false,
  tpslEnabled: false,
};

const config: OrderTicketReducerConfig<
  TestState,
  TestOrderType,
  TestSizeBasis,
  TestTimeInForce,
  TestBookLevel,
  TestPreferences,
  TestExtensionIntent
> = {
  sizeBases: ["size", "value", "margin"],
  resolveSizeBasisInput: (_state, basis) => `converted-${basis}`,
  resolveSizeRatio: (_state, ratio) => ({ basis: "size", value: `ratio-${ratio}` }),
  resolveBookLevel: (_state, level) => ({
    price: level.price,
    ...(level.size === undefined ? {} : { size: { basis: "size", value: level.size } }),
  }),
  resolveTimeInForceForOrderType: (state) => state.timeInForce,
  limitOrderTypeFor: (orderType) =>
    orderType === "market" ? "limit" : orderType === "stopMarket" ? "stopLimit" : orderType,
  restorePreferences: (state, preferences) => ({
    ...state,
    timeInForce: preferences.timeInForce,
  }),
  clearAfterSubmit: (state) => ({
    ...state,
    price: "",
    sizeInputs: { size: "", value: "", margin: "" },
  }),
  isExtensionIntent: (intent): intent is TestExtensionIntent =>
    intent.type === "toggleReduceOnly" ||
    intent.type === "toggleAttachedTpsl" ||
    intent.type === "toggleTwapAdvanced",
  reduceExtension: (state, intent) => {
    switch (intent.type) {
      case "toggleReduceOnly":
        return { ...state, reduceOnly: intent.enabled };
      case "toggleAttachedTpsl":
        return { ...state, tpslEnabled: intent.enabled };
      case "toggleTwapAdvanced":
        return { ...state, twapAdvancedEnabled: intent.enabled };
    }
  },
  resetInvariants: [
    {
      shouldReset: (current, _intent, next) =>
        (current.orderType === "twap" && next.orderType !== "twap") ||
        (current.twapAdvancedEnabled && !next.twapAdvancedEnabled),
      reset: (state) => ({
        ...state,
        twapAdvancedEnabled: false,
        twapTriggerPrice: "",
        twapMaxPrice: "",
        twapMinPrice: "",
      }),
    },
  ],
  exclusiveInvariants: [
    {
      left: {
        isEnabled: (state) => state.reduceOnly,
        setEnabled: (state, enabled) => ({ ...state, reduceOnly: enabled }),
      },
      right: {
        isEnabled: (state) => state.tpslEnabled,
        setEnabled: (state, enabled) => ({ ...state, tpslEnabled: enabled }),
      },
      tieWinner: "right",
    },
  ],
};

const reduce = createOrderTicketReducer(config);

describe("createOrderTicketReducer", () => {
  it("切换 size basis 原子清空另两个输入", () => {
    const state = {
      ...INITIAL,
      sizeInputs: { size: "1", value: "50000", margin: "5000" },
    };

    const next = reduce(state, { type: "switchSizeBasis", basis: "value" });

    expect(next.orderBasis).toBe("value");
    expect(next.sizeInputs).toEqual({ size: "", value: "converted-value", margin: "" });
  });

  it.each([
    ["market", "limit"],
    ["stopMarket", "stopLimit"],
  ] as const)("点击盘口把 %s 原子降级为 %s", (orderType, expectedType) => {
    const next = reduce(
      { ...INITIAL, orderType },
      { type: "takeBookLevel", level: { price: "50000", size: "2" } },
    );

    expect(next).toMatchObject({
      orderType: expectedType,
      price: "50000",
      orderBasis: "size",
      sizeInputs: { size: "2", value: "", margin: "" },
    });
  });

  it("切档时允许 adapter 恢复目标档独立的 TIF", () => {
    const reduceWithIndependentTif = createOrderTicketReducer({
      ...config,
      resolveTimeInForceForOrderType: (_state, orderType) =>
        orderType === "scale" ? "Alo" : "Ioc",
    });

    const next = reduceWithIndependentTif(INITIAL, {
      type: "switchOrderType",
      orderType: "scale",
    });

    expect(next).toMatchObject({ orderType: "scale", timeInForce: "Alo" });
  });

  it("关闭 TWAP advanced 时清空全部隐藏价格", () => {
    const state = {
      ...INITIAL,
      orderType: "twap" as const,
      twapAdvancedEnabled: true,
      twapTriggerPrice: "51000",
      twapMaxPrice: "52000",
      twapMinPrice: "49000",
    };

    const next = reduce(state, { type: "toggleTwapAdvanced", enabled: false });

    expect(next).toMatchObject({
      twapAdvancedEnabled: false,
      twapTriggerPrice: "",
      twapMaxPrice: "",
      twapMinPrice: "",
    });
  });

  it("离开 TWAP 档时关闭 advanced 并清空全部隐藏价格", () => {
    const state = {
      ...INITIAL,
      orderType: "twap" as const,
      twapAdvancedEnabled: true,
      twapTriggerPrice: "51000",
      twapMaxPrice: "52000",
      twapMinPrice: "49000",
    };

    const next = reduce(state, { type: "switchOrderType", orderType: "limit" });

    expect(next).toMatchObject({
      orderType: "limit",
      twapAdvancedEnabled: false,
      twapTriggerPrice: "",
      twapMaxPrice: "",
      twapMinPrice: "",
    });
  });

  it("开启 reduce-only 时关闭已开启的 TP/SL", () => {
    const next = reduce(
      { ...INITIAL, tpslEnabled: true },
      { type: "toggleReduceOnly", enabled: true },
    );

    expect(next).toMatchObject({ reduceOnly: true, tpslEnabled: false });
  });

  it("开启 TP/SL 时关闭已开启的 reduce-only", () => {
    const next = reduce(
      { ...INITIAL, reduceOnly: true },
      { type: "toggleAttachedTpsl", enabled: true },
    );

    expect(next).toMatchObject({ reduceOnly: false, tpslEnabled: true });
  });

  it("同一 transition 两侧同时开启时由 TP/SL 赢平局", () => {
    const tieConfig = {
      ...config,
      restorePreferences: (state: TestState) => ({
        ...state,
        reduceOnly: true,
        tpslEnabled: true,
      }),
    };
    const reduceTie = createOrderTicketReducer(tieConfig);

    const next = reduceTie(INITIAL, {
      type: "restorePreferences",
      preferences: { timeInForce: "Gtc" },
    });

    expect(next).toMatchObject({ reduceOnly: false, tpslEnabled: true });
  });

  it("clearAfterSubmit 统一走 context adapter 清理输入", () => {
    const next = reduce(
      { ...INITIAL, price: "50000", sizeInputs: { size: "1", value: "", margin: "" } },
      { type: "clearAfterSubmit" },
    );

    expect(next).toMatchObject({
      price: "",
      sizeInputs: { size: "", value: "", margin: "" },
    });
  });
});
