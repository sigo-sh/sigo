import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseTwapRunningTime } from "@sigla/trading-kernel";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { TradeCapacity } from "../../../domain/entities/TradeCapacity";
import type { OrderDraft } from "../../../domain/value-objects/orderDraftTypes";
import { orderDraftTestDriver, seedOrderDraft } from "../../../testing";
import {
  createPerpsOrderTicketTransitionContext,
  reducePerpsOrderTicket,
  resetPerpsOrderTicketForMarket,
} from "./perpsOrderTicketReducer";

const market = new PerpMarket({
  coin: "ETH",
  assetIndex: 1,
  szDecimals: 4,
  maxLeverage: 25,
  onlyIsolated: false,
  isDelisted: false,
});

const INITIAL: OrderDraft = {
  side: "buy",
  tab: "limit",
  orderBasis: "size",
  sizeInput: "",
  valueInput: "",
  marginInput: "",
  price: "",
  triggerPrice: "",
  tif: "Gtc",
  reduceOnly: false,
  tpsl: {
    enabled: false,
    tpTriggerPrice: "",
    slTriggerPrice: "",
    tpGain: "",
    slLoss: "",
    amountUnit: "%",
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
};

const context = createPerpsOrderTicketTransitionContext({
  canUseTradingMode: true,
  market,
  leverage: 25,
  marginMode: "cross",
  mid: "2400",
  mark: "2400",
});

describe("reducePerpsOrderTicket", () => {
  beforeEach(() => seedOrderDraft());

  it("切换 basis 一律清空新档输入、且只发一次 emission", () => {
    seedOrderDraft({ tab: "limit", price: "2400", sizeInput: "0.01" });
    const listener = vi.fn();
    const unsubscribe = orderDraftTestDriver.subscribe(listener);

    expect(
      orderDraftTestDriver.dispatch({ type: "switchSizeBasis", basis: "value" }, context),
    ).toEqual({ status: "accepted", changed: true, inputFields: [] });

    expect(orderDraftTestDriver.read()).toMatchObject({
      orderBasis: "value",
      sizeInput: "",
      valueInput: "",
      marginInput: "",
    });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it.each([
    ["market", "limit"],
    ["stopMarket", "stopLimit"],
  ] as const)("点击盘口会把 %s 原子切成 %s 并回填价格", (tab, expectedTab) => {
    const next = reducePerpsOrderTicket(
      { ...INITIAL, tab },
      {
        type: "takeBookLevel",
        level: {
          level: { px: "2400", total: "0.05", totalQuote: "120" },
          side: "ask",
          column: "price",
          unit: "base",
        },
      },
      context,
    );

    expect(next).toMatchObject({ tab: expectedTab, price: "2400" });
  });

  it.each(["size", "total"] as const)(
    "quote %s 以一次 transition 写价格、真实累计 quote 与互斥 basis",
    (column) => {
      const current = {
        ...INITIAL,
        tab: "market" as const,
        sizeInput: "1",
        marginInput: "20",
      };
      const next = reducePerpsOrderTicket(
        current,
        {
          type: "takeBookLevel",
          level: {
            level: { px: "98", total: "4", totalQuote: "394" },
            side: "bid",
            column,
            unit: "quote",
          },
        },
        context,
      );

      expect(next).toMatchObject({
        tab: "limit",
        price: "98",
        orderBasis: "value",
        sizeInput: "",
        valueInput: "394",
        marginInput: "",
        side: "buy",
      });
    },
  );

  it("草稿方向决定盘口 cap，bid/ask 行不会翻转方向", () => {
    const directionalContext = createPerpsOrderTicketTransitionContext({
      canUseTradingMode: true,
      market,
      leverage: 25,
      marginMode: "cross",
      mid: "2400",
      mark: "2400",
      capacity: new TradeCapacity({
        tradingMode: { marginMode: "cross", leverage: 25 },
        coin: "ETH",
        availableToTrade: ["4800", "7200"],
        maxTradeSzs: ["2", "3"],
        markPx: "2400",
      }),
    });
    const filledDrafts = (["buy", "sell"] as const).flatMap((orderSide) => {
      const selectedDraft = reducePerpsOrderTicket(
        INITIAL,
        { type: "chooseSide", side: orderSide },
        directionalContext,
      );
      return (["bid", "ask"] as const).map((bookSide) =>
        reducePerpsOrderTicket(
          selectedDraft,
          {
            type: "takeBookLevel",
            level: {
              level: { px: "2400", total: "5", totalQuote: "12000" },
              side: bookSide,
              column: "size",
              unit: "base",
            },
          },
          directionalContext,
        ),
      );
    });

    expect(filledDrafts).toMatchObject([
      { side: "buy", sizeInput: "2" },
      { side: "buy", sizeInput: "2" },
      { side: "sell", sizeInput: "3" },
      { side: "sell", sizeInput: "3" },
    ]);
  });

  it("非法档位保持同一草稿引用，Market 也不降级", () => {
    const current = { ...INITIAL, tab: "market" as const, price: "90", sizeInput: "1" };
    const next = reducePerpsOrderTicket(
      current,
      {
        type: "takeBookLevel",
        level: {
          level: { px: "Infinity", total: "4", totalQuote: "394" },
          side: "ask",
          column: "size",
          unit: "base",
        },
      },
      context,
    );

    expect(next).toBe(current);
  });

  it("取消勾选再勾选、twap → limit → twap：勾选态与三个价格都保留（SIGLA-1134）", () => {
    const advanced = {
      ...INITIAL,
      tab: "twap" as const,
      twapAdvancedEnabled: true,
      twapTriggerPrice: "2300",
      twapMaxPrice: "2500",
      twapMinPrice: "2200",
    };
    const kept = {
      twapAdvancedEnabled: true,
      twapTriggerPrice: "2300",
      twapMaxPrice: "2500",
      twapMinPrice: "2200",
    };

    const off = reducePerpsOrderTicket(
      advanced,
      { type: "toggleTwapAdvanced", enabled: false },
      context,
    );
    expect(off).toMatchObject({ ...kept, twapAdvancedEnabled: false });
    expect(
      reducePerpsOrderTicket(off, { type: "toggleTwapAdvanced", enabled: true }, context),
    ).toMatchObject(kept);

    const limit = reducePerpsOrderTicket(
      advanced,
      { type: "switchOrderType", orderType: "limit" },
      context,
    );
    expect(limit).toMatchObject(kept);
    expect(
      reducePerpsOrderTicket(limit, { type: "switchOrderType", orderType: "twap" }, context),
    ).toMatchObject(kept);
  });

  it("clearAfterSubmit：勾选态是偏好保留，三个价格清空", () => {
    const advanced = {
      ...INITIAL,
      tab: "twap" as const,
      twapAdvancedEnabled: true,
      twapTriggerPrice: "2300",
      twapMaxPrice: "2500",
      twapMinPrice: "2200",
    };
    expect(reducePerpsOrderTicket(advanced, { type: "clearAfterSubmit" }, context)).toMatchObject({
      twapAdvancedEnabled: true,
      twapTriggerPrice: "",
      twapMaxPrice: "",
      twapMinPrice: "",
    });
  });

  it("resetPerpsOrderTicketForMarket：勾选态保留，三个价格清空", () => {
    expect(
      resetPerpsOrderTicketForMarket({
        ...INITIAL,
        tab: "twap",
        twapAdvancedEnabled: true,
        twapTriggerPrice: "2300",
        twapMaxPrice: "2500",
        twapMinPrice: "2200",
      }),
    ).toMatchObject({
      twapAdvancedEnabled: true,
      twapTriggerPrice: "",
      twapMaxPrice: "",
      twapMinPrice: "",
    });
  });

  it("resetPerpsOrderTicketForMarket：TWAP Running Time 与 Randomize 保留（SIGLA-1135）", () => {
    expect(
      resetPerpsOrderTicketForMarket({
        ...INITIAL,
        tab: "twap",
        twapRunningDays: "1",
        twapRunningHours: "2",
        twapRunningMinutes: "45",
        twapRandomize: true,
      }),
    ).toMatchObject({
      twapRunningDays: "1",
      twapRunningHours: "2",
      twapRunningMinutes: "45",
      twapRandomize: true,
    });
  });

  describe("carryTwapRunningTime（组级失焦进位，SIGLA-907）", () => {
    const carry = { type: "carryTwapRunningTime" } as const;
    const withFields = (days: string, hours: string, minutes: string): OrderDraft => ({
      ...INITIAL,
      tab: "twap",
      twapRunningDays: days,
      twapRunningHours: hours,
      twapRunningMinutes: minutes,
    });
    const total = (draft: OrderDraft) =>
      parseTwapRunningTime({
        days: draft.twapRunningDays,
        hours: draft.twapRunningHours,
        minutes: draft.twapRunningMinutes,
      });

    it.each([
      [
        ["", "", "99"],
        ["", "1", "39"],
      ],
      [
        ["", "100", ""],
        ["4", "4", ""],
      ],
      [
        ["1", "23", "60"],
        ["2", "", ""],
      ],
      [
        ["", "", ""],
        ["", "", ""],
      ],
    ] as const)("%j 进位为 %j，总分钟数与合法性不变", (before, after) => {
      const current = withFields(before[0], before[1], before[2]);
      const next = reducePerpsOrderTicket(current, carry, context);

      expect([next.twapRunningDays, next.twapRunningHours, next.twapRunningMinutes]).toEqual(after);
      expect(total(next).totalMinutes).toBe(total(current).totalMinutes);
      expect(total(next).valid).toBe(total(current).valid);
    });

    it("非法值（10000h）同样拆分、仍非法", () => {
      const current = withFields("", "10000", "");
      const next = reducePerpsOrderTicket(current, carry, context);

      expect(next).toMatchObject({
        twapRunningDays: "416",
        twapRunningHours: "16",
        twapRunningMinutes: "",
      });
      expect(total(next)).toMatchObject({ totalMinutes: 600_000, valid: false });
    });

    it("已是规范形时保持同一草稿引用（不发 emission）", () => {
      const current = withFields("", "1", "39");
      expect(reducePerpsOrderTicket(current, carry, context)).toBe(current);
    });
  });

  it("切入限价类订单时由 controller 原子预填 mid", () => {
    const next = reducePerpsOrderTicket(
      { ...INITIAL, tab: "market", price: "" },
      { type: "switchOrderType", orderType: "limit" },
      context,
    );

    expect(next).toMatchObject({ tab: "limit", price: "2400" });
  });

  it("reduce-only 与 attached TP/SL 始终互斥，当前 intent 获胜", () => {
    const reduceOnly = reducePerpsOrderTicket(
      { ...INITIAL, tpsl: { ...INITIAL.tpsl, enabled: true } },
      { type: "toggleReduceOnly", enabled: true },
      context,
    );
    expect(reduceOnly).toMatchObject({ reduceOnly: true, tpsl: { enabled: false } });

    const tpsl = reducePerpsOrderTicket(
      { ...INITIAL, reduceOnly: true },
      { type: "toggleAttachedTpsl", enabled: true },
      context,
    );
    expect(tpsl).toMatchObject({ reduceOnly: false, tpsl: { enabled: true } });
  });

  describe("附带 TP/SL 细粒度 intent（换算归 ticket）", () => {
    const market$ = { ...INITIAL, tab: "market" as const, sizeInput: "1" };

    it("editTpslLeg price：按标记价入场回填 gain（%=ROE）", () => {
      const next = reducePerpsOrderTicket(
        market$,
        { type: "editTpslLeg", kind: "tp", field: "price", value: "2496" },
        context,
      );
      expect(next.tpsl).toMatchObject({
        tpTriggerPrice: "2496",
        tpGain: "100.00",
        tpInputSource: "trigger",
      });
    });

    it("editTpslLeg price：限价类以已填限价为入场参考价", () => {
      const next = reducePerpsOrderTicket(
        { ...INITIAL, price: "2000", sizeInput: "1" },
        { type: "editTpslLeg", kind: "sl", field: "price", value: "1920" },
        context,
      );
      expect(next.tpsl).toMatchObject({ slTriggerPrice: "1920", slLoss: "100.00" });
    });

    it("editTpslLeg amount：gain 反推触发价并过协议量化门", () => {
      const next = reducePerpsOrderTicket(
        market$,
        { type: "editTpslLeg", kind: "tp", field: "amount", value: "50" },
        context,
      );
      expect(next.tpsl).toMatchObject({
        tpGain: "50",
        tpTriggerPrice: "2448",
        tpInputSource: "amount",
      });
    });

    it("editTpslLeg 空串清空对端", () => {
      const next = reducePerpsOrderTicket(
        { ...market$, tpsl: { ...INITIAL.tpsl, tpTriggerPrice: "2496", tpGain: "100.00" } },
        { type: "editTpslLeg", kind: "tp", field: "price", value: "" },
        context,
      );
      expect(next.tpsl).toMatchObject({ tpTriggerPrice: "", tpGain: "" });
    });

    it("setTpslUnit：按当前触发价重算两腿金额", () => {
      const next = reducePerpsOrderTicket(
        {
          ...market$,
          tpsl: { ...INITIAL.tpsl, tpTriggerPrice: "2496", slTriggerPrice: "2352" },
        },
        { type: "setTpslUnit", unit: "$" },
        context,
      );
      expect(next.tpsl).toMatchObject({ amountUnit: "$", tpGain: "96", slLoss: "48" });
    });

    it("提交后清空只清腿，开关与单位是偏好、保留", () => {
      const next = reducePerpsOrderTicket(
        {
          ...market$,
          tpsl: { ...INITIAL.tpsl, enabled: true, amountUnit: "$", tpTriggerPrice: "2496" },
        },
        { type: "clearAfterSubmit" },
        context,
      );
      expect(next.tpsl).toMatchObject({ enabled: true, amountUnit: "$", tpTriggerPrice: "" });
    });

    it("换 market 重置保留开关与单位", () => {
      const next = resetPerpsOrderTicketForMarket({
        ...market$,
        tpsl: { ...INITIAL.tpsl, enabled: true, amountUnit: "$", tpTriggerPrice: "2496" },
      });
      expect(next.tpsl).toMatchObject({ enabled: true, amountUnit: "$", tpTriggerPrice: "" });
    });
  });

  describe("附带 TP/SL 随父单 size / side 联动（SIGLA-1145）", () => {
    const base: OrderDraft = {
      ...INITIAL,
      price: "2000",
      sizeInput: "1",
      tpsl: {
        ...INITIAL.tpsl,
        enabled: true,
        amountUnit: "$",
        tpTriggerPrice: "2100",
        tpGain: "100",
        slTriggerPrice: "1950",
        slLoss: "50",
        tpInputSource: "trigger",
        slInputSource: "trigger",
      },
    };
    const enterSize = (draft: OrderDraft, value: string) =>
      reducePerpsOrderTicket(draft, { type: "enterSize", value }, context);

    it("$ + trigger 源：Size 1→15→1，触发价不动、Gain/Loss 跟着重算", () => {
      const big = enterSize(base, "15");
      expect(big.tpsl).toMatchObject({
        tpTriggerPrice: "2100",
        tpGain: "1500",
        slTriggerPrice: "1950",
        slLoss: "750",
      });
      expect(enterSize(big, "1").tpsl).toMatchObject({
        tpTriggerPrice: "2100",
        tpGain: "100",
        slTriggerPrice: "1950",
        slLoss: "50",
      });
    });

    it("$ + amount 源：Size 1→2 触发价按新 size 重算，Gain/Loss 不动", () => {
      const next = enterSize(
        {
          ...base,
          tpsl: { ...base.tpsl, tpInputSource: "amount", slInputSource: "amount" },
        },
        "2",
      );
      expect(next.tpsl).toMatchObject({
        tpTriggerPrice: "2050",
        tpGain: "100",
        slTriggerPrice: "1975",
        slLoss: "50",
      });
    });

    it("$ 清空 Size 清四框并复位 inputSource，开关与单位保留，再填不恢复", () => {
      const cleared = enterSize({ ...base, tpsl: { ...base.tpsl, tpInputSource: "amount" } }, "");
      expect(cleared.tpsl).toEqual({
        enabled: true,
        amountUnit: "$",
        tpTriggerPrice: "",
        tpGain: "",
        slTriggerPrice: "",
        slLoss: "",
        tpInputSource: "trigger",
        slInputSource: "trigger",
      });
      expect(enterSize(cleared, "3").tpsl).toEqual(cleared.tpsl);
    });

    it("% 单位改 / 清 Size 不动四框", () => {
      const pct = { ...base, tpsl: { ...base.tpsl, amountUnit: "%" as const } };
      expect(enterSize(pct, "15").tpsl).toEqual(pct.tpsl);
      expect(enterSize(pct, "").tpsl).toEqual(pct.tpsl);
    });

    it("Buy→Sell 不分单位清四框，勾选与单位保留，切回不恢复", () => {
      for (const unit of ["%", "$"] as const) {
        const draft = { ...base, tpsl: { ...base.tpsl, amountUnit: unit } };
        const sell = reducePerpsOrderTicket(draft, { type: "chooseSide", side: "sell" }, context);
        expect(sell.tpsl).toMatchObject({
          enabled: true,
          amountUnit: unit,
          tpTriggerPrice: "",
          tpGain: "",
          slTriggerPrice: "",
          slLoss: "",
        });
        const back = reducePerpsOrderTicket(sell, { type: "chooseSide", side: "buy" }, context);
        expect(back.tpsl.tpTriggerPrice).toBe("");
      }
    });

    it("改限价不动四框（官方不重算）", () => {
      const next = reducePerpsOrderTicket(base, { type: "enterPrice", value: "2050" }, context);
      expect(next.tpsl).toEqual(base.tpsl);
    });

    it("value 口径下改 Value 导致 base size 变化，同样重算", () => {
      const value = { ...base, orderBasis: "value" as const, sizeInput: "", valueInput: "2000" };
      const next = reducePerpsOrderTicket(value, { type: "enterSize", value: "4000" }, context);
      expect(next.tpsl).toMatchObject({ tpTriggerPrice: "2100", tpGain: "200" });
      expect(
        reducePerpsOrderTicket(value, { type: "enterSize", value: "" }, context).tpsl,
      ).toMatchObject({ tpTriggerPrice: "", tpGain: "" });
    });

    it("行情未就绪：清空 Size 照常清腿，非空改 Size 不重派生", () => {
      expect(
        reducePerpsOrderTicket(base, { type: "enterSize", value: "" }, null).tpsl,
      ).toMatchObject({ tpTriggerPrice: "", tpGain: "" });
      expect(reducePerpsOrderTicket(base, { type: "enterSize", value: "15" }, null).tpsl).toEqual(
        base.tpsl,
      );
    });
  });

  describe("restorePreferences", () => {
    const preferences = {
      orderType: "limit",
      timeInForce: "Gtc",
      reduceOnly: false,
      sizeUnit: "base",
      attachedTpslEnabled: false,
      twapAdvancedEnabled: false,
      tpslAmountUnit: "%",
    } as const;

    it("恢复 twapAdvancedEnabled 进草稿", () => {
      expect(
        reducePerpsOrderTicket(
          INITIAL,
          {
            type: "restorePreferences",
            preferences: { ...preferences, twapAdvancedEnabled: true },
          },
          null,
        ).twapAdvancedEnabled,
      ).toBe(true);
    });

    it("与草稿一致时保持同一引用", () => {
      expect(
        reducePerpsOrderTicket(INITIAL, { type: "restorePreferences", preferences }, null),
      ).toBe(INITIAL);
    });

    it("数量单位走切档同一路径（清空输入）；margin 档不动", () => {
      expect(
        reducePerpsOrderTicket(
          { ...INITIAL, sizeInput: "1" },
          { type: "restorePreferences", preferences: { ...preferences, sizeUnit: "quote" } },
          null,
        ),
      ).toMatchObject({ orderBasis: "value", sizeInput: "", valueInput: "" });
      const margin = { ...INITIAL, orderBasis: "margin" as const, marginInput: "10" };
      expect(
        reducePerpsOrderTicket(
          margin,
          { type: "restorePreferences", preferences: { ...preferences, sizeUnit: "quote" } },
          null,
        ),
      ).toBe(margin);
    });

    it("恢复 TP/SL 开关受 reduce-only 互斥约束（TP/SL 胜）", () => {
      expect(
        reducePerpsOrderTicket(
          INITIAL,
          {
            type: "restorePreferences",
            preferences: { ...preferences, reduceOnly: true, attachedTpslEnabled: true },
          },
          null,
        ),
      ).toMatchObject({ reduceOnly: false, tpsl: { enabled: true } });
    });

    it("无行情上下文换算不了已填腿：金额单位保持原样", () => {
      const draft = {
        ...INITIAL,
        tpsl: { ...INITIAL.tpsl, tpTriggerPrice: "2496", tpGain: "100" },
      };
      expect(
        reducePerpsOrderTicket(
          draft,
          { type: "restorePreferences", preferences: { ...preferences, tpslAmountUnit: "$" } },
          null,
        ).tpsl,
      ).toBe(draft.tpsl);
    });
  });

  it("无 context 时切换 basis 仍一律清空（不做换算，故不依赖 context）", () => {
    seedOrderDraft({ sizeInput: "0.01" });
    const listener = vi.fn();
    const unsubscribe = orderDraftTestDriver.subscribe(listener);

    expect(orderDraftTestDriver.dispatch({ type: "switchSizeBasis", basis: "value" })).toEqual({
      status: "accepted",
      changed: true,
      inputFields: [],
    });
    expect(orderDraftTestDriver.read()).toMatchObject({
      orderBasis: "value",
      sizeInput: "",
      valueInput: "",
      marginInput: "",
    });
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it.each([
    {
      intent: { type: "enterPrice", value: "2400.12" },
      rejection: { code: "invalidPricePrecision", field: "price" },
    },
    {
      intent: { type: "enterSize", value: "0.12345" },
      rejection: { code: "invalidSizePrecision", field: "size" },
    },
    {
      draft: { ...INITIAL, orderBasis: "value" },
      intent: { type: "enterSize", value: "2323.223" },
      rejection: { code: "invalidSizePrecision", field: "size" },
    },
    {
      draft: { ...INITIAL, orderBasis: "margin" },
      intent: { type: "enterSize", value: "100.001" },
      rejection: { code: "invalidSizePrecision", field: "size" },
    },
    {
      intent: { type: "enterTriggerPrice", value: "2400.12" },
      rejection: { code: "invalidPricePrecision", field: "triggerPrice" },
    },
    {
      intent: { type: "editTpslLeg", kind: "tp", field: "price", value: "2400.12" },
      rejection: { code: "invalidPricePrecision", field: "attachedTpsl" },
    },
    {
      intent: { type: "editScaleLadder", patch: { scaleStartPrice: "2400.12" } },
      rejection: { code: "invalidPricePrecision", field: "scaleStartPrice" },
    },
    {
      intent: { type: "editScaleLadder", patch: { scaleEndPrice: "2400.12" } },
      rejection: { code: "invalidPricePrecision", field: "scaleEndPrice" },
    },
    {
      intent: { type: "editTwapBounds", patch: { twapTriggerPrice: "2400.12" } },
      rejection: { code: "invalidPricePrecision", field: "twapTriggerPrice" },
    },
    {
      intent: { type: "editTwapBounds", patch: { twapMaxPrice: "2400.12" } },
      rejection: { code: "invalidPricePrecision", field: "twapMaxPrice" },
    },
    {
      intent: { type: "editTwapBounds", patch: { twapMinPrice: "2400.12" } },
      rejection: { code: "invalidPricePrecision", field: "twapMinPrice" },
    },
  ] as const)(
    "$intent.type 的非法 tick / lot 返回 typed rejection 且不改草稿",
    ({ intent, rejection, draft }) => {
      seedOrderDraft(draft ?? INITIAL);
      const before = orderDraftTestDriver.read();
      const listener = vi.fn();
      const unsubscribe = orderDraftTestDriver.subscribe(listener);

      expect(orderDraftTestDriver.dispatch(intent, context)).toEqual({
        status: "rejected",
        rejection,
      });
      expect(orderDraftTestDriver.read()).toBe(before);
      expect(listener).not.toHaveBeenCalled();
      unsubscribe();
    },
  );

  it("同字段下一次合法输入被接纳，供壳清除 input rejection", () => {
    expect(orderDraftTestDriver.dispatch({ type: "enterPrice", value: "2400" }, context)).toEqual({
      status: "accepted",
      changed: true,
      inputFields: ["price"],
    });
  });

  // SIGLA-1140：szDecimals=0 币逐键 1 . 5 ⇒ draft 1 → 1（. 被拒）→ 15；`1.` 这类尾随点值到不了提交。
  it("szDecimals=0 的币逐键敲 1 . 5：小数点被拒，草稿得 15", () => {
    const whole = new PerpMarket({
      coin: "DOGE",
      assetIndex: 3,
      szDecimals: 0,
      maxLeverage: 10,
      onlyIsolated: false,
      isDelisted: false,
    });
    const wholeContext = createPerpsOrderTicketTransitionContext({
      canUseTradingMode: true,
      market: whole,
      leverage: 10,
      marginMode: "cross",
      mid: "0.2",
      mark: "0.2",
    });
    seedOrderDraft(INITIAL);
    const typed = ["1", ".", "5"].map((key) => {
      const before = orderDraftTestDriver.read().sizeInput;
      orderDraftTestDriver.dispatch({ type: "enterSize", value: `${before}${key}` }, wholeContext);
      return orderDraftTestDriver.read().sizeInput;
    });
    expect(typed).toEqual(["1", "1", "15"]);
  });
});
