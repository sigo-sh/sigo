import BigNumber from "bignumber.js";
import { describe, expect, it } from "vitest";

import { parseTwapRunningTime } from "@sigla/trading-kernel";

import { SpotMarket } from "../../domain/entities/SpotMarket";
import type { SpotOrderDraft } from "./SpotOrderAssessment";
import {
  createSpotOrderTicketTransitionContext,
  reduceSpotOrderTicket,
  reduceSpotOrderTicketWithOutcome,
} from "./spotOrderTicketReducer";

const market = new SpotMarket({
  name: "HYPE",
  tokenIdx: 1,
  assetIndex: 1035,
  wsCoin: "@1035",
  szDecimals: 2,
  quote: "USDC",
  quoteTokenIdx: 0,
  tokenId: "0x7317beb7cceed72ef0b346074cc8e7ab",
  isCanonical: false,
  isStrict: false,
});

const initial: SpotOrderDraft = {
  side: "buy",
  orderType: "limit",
  orderBasis: "size",
  sizeInput: "1",
  valueInput: "",
  price: "20",
  tif: "Ioc",
  scaleTif: "Alo",
  scaleStartPrice: "10",
  scaleEndPrice: "12",
  scaleTotalOrders: "3",
  scaleSizeSkew: "1",
  twapRunningDays: "",
  twapRunningHours: "",
  twapRunningMinutes: "30",
  twapRandomize: false,
  twapAdvancedEnabled: false,
  twapTriggerPrice: "",
  twapMaxPrice: "",
  twapMinPrice: "",
};

const context = createSpotOrderTicketTransitionContext({
  market,
  availableBase: new BigNumber(100),
  availableQuote: new BigNumber(1000),
  maxSlippageBps: 800,
  mid: "20",
});

describe("reduceSpotOrderTicket", () => {
  it("切入 Scale 恢复独立 scaleTif，不污染 Limit tif", () => {
    const scale = reduceSpotOrderTicket(
      initial,
      { type: "switchOrderType", orderType: "scale" },
      context,
    );
    const changed = reduceSpotOrderTicket(
      scale,
      { type: "setTimeInForce", timeInForce: "Gtc" },
      context,
    );
    const limit = reduceSpotOrderTicket(
      changed,
      { type: "switchOrderType", orderType: "limit" },
      context,
    );

    expect(scale).toMatchObject({ tif: "Ioc", scaleTif: "Alo" });
    expect(changed).toMatchObject({ tif: "Ioc", scaleTif: "Gtc" });
    expect(limit).toMatchObject({ tif: "Ioc", scaleTif: "Gtc" });
  });

  it("切订单类型原子清空价格与两种数量输入", () => {
    expect(
      reduceSpotOrderTicket(
        { ...initial, valueInput: "20" },
        { type: "switchOrderType", orderType: "market" },
        context,
      ),
    ).toMatchObject({ orderType: "market", price: "", sizeInput: "", valueInput: "" });
  });

  it("盘口点击把 Market 降为 Limit 并按列回填", () => {
    const next = reduceSpotOrderTicket(
      { ...initial, orderType: "market" },
      {
        type: "takeBookLevel",
        level: {
          level: { px: "25", total: "3", totalQuote: "75" },
          side: "ask",
          column: "total",
          unit: "quote",
        },
      },
      context,
    );

    expect(next).toMatchObject({
      orderType: "limit",
      price: "25",
      orderBasis: "value",
      sizeInput: "",
      valueInput: "75",
    });
  });

  it("clearAfterSubmit 统一清理原手写的六个字段", () => {
    expect(reduceSpotOrderTicket(initial, { type: "clearAfterSubmit" }, context)).toMatchObject({
      sizeInput: "",
      valueInput: "",
      price: "",
      scaleStartPrice: "",
      scaleEndPrice: "",
      scaleTotalOrders: "",
      scaleSizeSkew: "1",
    });
  });

  it("basis 切换一律清空新档输入，不做换算", () => {
    expect(
      reduceSpotOrderTicket(initial, { type: "switchSizeBasis", basis: "value" }, context),
    ).toMatchObject({ orderBasis: "value", sizeInput: "", valueInput: "" });
  });

  it("TWAP 时长三格（天 / 时 / 分）原样写入草稿，不夹取", () => {
    const next = reduceSpotOrderTicket(
      initial,
      {
        type: "editTwapSchedule",
        patch: { twapRunningDays: "7", twapRunningHours: "100", twapRunningMinutes: "" },
      },
      context,
    );
    expect(next).toMatchObject({
      twapRunningDays: "7",
      twapRunningHours: "100",
      twapRunningMinutes: "",
    });
  });
});

// SIGLA-907：组级失焦进位——kernel 拆分结果替换三格，总分钟数与合法性不变。
describe("reduceSpotOrderTicket — carryTwapRunningTime", () => {
  const carry = { type: "carryTwapRunningTime" } as const;
  const withFields = (days: string, hours: string, minutes: string): SpotOrderDraft => ({
    ...initial,
    orderType: "twap",
    twapRunningDays: days,
    twapRunningHours: hours,
    twapRunningMinutes: minutes,
  });
  const total = (draft: SpotOrderDraft) =>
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
      ["7", "", "1"],
      ["7", "", "1"],
    ],
  ] as const)("%j 进位为 %j，总分钟数与合法性不变", (before, after) => {
    const current = withFields(before[0], before[1], before[2]);
    const next = reduceSpotOrderTicket(current, carry, context);

    expect([next.twapRunningDays, next.twapRunningHours, next.twapRunningMinutes]).toEqual(after);
    expect(total(next).totalMinutes).toBe(total(current).totalMinutes);
    expect(total(next).valid).toBe(total(current).valid);
  });

  it("非法值（10000h）同样拆分、仍非法", () => {
    const next = reduceSpotOrderTicket(withFields("", "10000", ""), carry, context);

    expect(next).toMatchObject({
      twapRunningDays: "416",
      twapRunningHours: "16",
      twapRunningMinutes: "",
    });
    expect(total(next)).toMatchObject({ totalMinutes: 600_000, valid: false });
  });

  it("已是规范形时保持同一草稿引用", () => {
    const current = withFields("", "1", "39");
    expect(reduceSpotOrderTicket(current, carry, context)).toBe(current);
  });
});

// SIGLA-808：输入期闸——非法 tick / lot 不进草稿，typed rejection 供壳做零可见反馈（ADR-0140 决策 1/3）。
describe("reduceSpotOrderTicketWithOutcome — 输入期闸", () => {
  it.each([
    {
      intent: { type: "enterPrice", value: "2400.12" },
      rejection: { code: "invalidPricePrecision", field: "price" },
    },
    {
      intent: { type: "enterSize", value: "0.123" },
      rejection: { code: "invalidSizePrecision", field: "size" },
    },
    {
      intent: { type: "editScaleLadder", patch: { scaleStartPrice: "2400.12" } },
      rejection: { code: "invalidPricePrecision", field: "scaleStartPrice" },
    },
    {
      intent: { type: "editScaleLadder", patch: { scaleEndPrice: "2400.12" } },
      rejection: { code: "invalidPricePrecision", field: "scaleEndPrice" },
    },
  ] as const)(
    "$intent.type 的非法 tick / lot 返回 typed rejection 且不改草稿",
    ({ intent, rejection }) => {
      const reduction = reduceSpotOrderTicketWithOutcome(initial, intent, context);
      expect(reduction.outcome).toEqual({ status: "rejected", rejection });
      expect(reduction.draft).toBe(initial);
    },
  );

  // SIGLA-1119：spot 小数位上限 8-2 = 6 位，尾随零计入；尾随点仅在还能接非零小数时保留。
  it.each([
    { intent: { type: "enterPrice", value: "0.0000000" }, field: "price" },
    { intent: { type: "enterPrice", value: "12345." }, field: "price" },
    {
      intent: { type: "editScaleLadder", patch: { scaleStartPrice: "99999999." } },
      field: "scaleStartPrice",
    },
    {
      intent: { type: "editScaleLadder", patch: { scaleEndPrice: "1.5000000" } },
      field: "scaleEndPrice",
    },
  ] as const)("键入串 $intent 被拒（SIGLA-1119）", ({ intent, field }) => {
    const reduction = reduceSpotOrderTicketWithOutcome(initial, intent, context);
    expect(reduction.outcome).toEqual({
      status: "rejected",
      rejection: { code: "invalidPricePrecision", field },
    });
    expect(reduction.draft).toBe(initial);
  });

  it.each(["0.000000", "1.500000", "1234."])(
    "键入串 %j 在 6 位小数内被接纳（SIGLA-1119）",
    (value) => {
      const reduction = reduceSpotOrderTicketWithOutcome(
        initial,
        { type: "enterPrice", value },
        context,
      );
      expect(reduction.outcome).toMatchObject({ status: "accepted" });
    },
  );

  it("合法 tick / lot 正常接纳并回报 accepted", () => {
    const reduction = reduceSpotOrderTicketWithOutcome(
      initial,
      { type: "enterPrice", value: "25.5" },
      context,
    );
    expect(reduction.outcome).toMatchObject({ status: "accepted", changed: true });
    expect(reduction.draft.price).toBe("25.5");
  });

  it("空值 / 单独小数点是编辑中间态，放行", () => {
    expect(
      reduceSpotOrderTicketWithOutcome(initial, { type: "enterPrice", value: "." }, context)
        .outcome,
    ).toMatchObject({ status: "accepted" });
    expect(
      reduceSpotOrderTicketWithOutcome(initial, { type: "enterSize", value: "" }, context).outcome,
    ).toMatchObject({ status: "accepted" });
  });

  it("orderBasis 为 value 时数量不受 base lot 精度约束，但受 quote 键入期闸 2dp 约束", () => {
    const valueDraft: SpotOrderDraft = { ...initial, orderBasis: "value" };
    expect(
      reduceSpotOrderTicketWithOutcome(valueDraft, { type: "enterSize", value: "0.12" }, context)
        .outcome,
    ).toMatchObject({ status: "accepted" });
    expect(
      reduceSpotOrderTicketWithOutcome(valueDraft, { type: "enterSize", value: "0.123" }, context)
        .outcome,
    ).toEqual({
      status: "rejected",
      rejection: { code: "invalidSizePrecision", field: "size" },
    });
  });
});

describe("reduceSpotOrderTicket — TWAP Advanced", () => {
  const twap = { ...initial, orderType: "twap" as const };

  it("勾选与编辑 Trigger / Max / Min 原样写入草稿", () => {
    const enabled = reduceSpotOrderTicket(
      twap,
      { type: "toggleTwapAdvanced", enabled: true },
      context,
    );
    const edited = reduceSpotOrderTicket(
      enabled,
      {
        type: "editTwapBounds",
        patch: { twapTriggerPrice: "22", twapMaxPrice: "25", twapMinPrice: "15" },
      },
      context,
    );
    expect(edited).toMatchObject({
      twapAdvancedEnabled: true,
      twapTriggerPrice: "22",
      twapMaxPrice: "25",
      twapMinPrice: "15",
    });
  });

  it("取消勾选清空隐藏值", () => {
    const filled = {
      ...twap,
      twapAdvancedEnabled: true,
      twapTriggerPrice: "22",
      twapMaxPrice: "25",
      twapMinPrice: "15",
    };
    expect(
      reduceSpotOrderTicket(filled, { type: "toggleTwapAdvanced", enabled: false }, context),
    ).toMatchObject({
      twapAdvancedEnabled: false,
      twapTriggerPrice: "",
      twapMaxPrice: "",
      twapMinPrice: "",
    });
  });

  it("切离 TWAP 清空 Advanced", () => {
    const filled = { ...twap, twapAdvancedEnabled: true, twapTriggerPrice: "22" };
    expect(
      reduceSpotOrderTicket(filled, { type: "switchOrderType", orderType: "limit" }, context),
    ).toMatchObject({ twapAdvancedEnabled: false, twapTriggerPrice: "" });
  });

  it("价格精度越界被输入闸拒收，草稿不变", () => {
    const outcome = reduceSpotOrderTicketWithOutcome(
      twap,
      { type: "editTwapBounds", patch: { twapTriggerPrice: "22.1234567" } },
      context,
    );
    expect(outcome.outcome).toEqual({
      status: "rejected",
      rejection: { code: "invalidPricePrecision", field: "twapTriggerPrice" },
    });
    expect(outcome.draft).toBe(twap);
  });

  it("提交成功后清空 Advanced", () => {
    const filled = { ...twap, twapAdvancedEnabled: true, twapMaxPrice: "25" };
    expect(reduceSpotOrderTicket(filled, { type: "clearAfterSubmit" }, context)).toMatchObject({
      twapAdvancedEnabled: false,
      twapMaxPrice: "",
    });
  });

  // SIGLA-1140：szDecimals=0 币逐键 1 . 5 ⇒ draft 1 → 1（. 被拒）→ 15；`1.` 这类尾随点值到不了提交。
  it("szDecimals=0 的币逐键敲 1 . 5：小数点被拒，草稿得 15", () => {
    const purr = new SpotMarket({
      name: "PURR",
      tokenIdx: 0,
      assetIndex: 10000,
      wsCoin: "PURR/USDC",
      szDecimals: 0,
      quote: "USDC",
      quoteTokenIdx: 0,
      tokenId: "0xc1fb593aeffbeb02f85e0308e9956a90",
      isCanonical: true,
      isStrict: false,
    });
    const purrContext = createSpotOrderTicketTransitionContext({
      market: purr,
      availableBase: new BigNumber(100),
      availableQuote: new BigNumber(1000),
      maxSlippageBps: 800,
      mid: "0.2",
    });
    let draft: SpotOrderDraft = { ...initial, sizeInput: "" };
    const typed = ["1", ".", "5"].map((key) => {
      draft = reduceSpotOrderTicket(
        draft,
        { type: "enterSize", value: `${draft.sizeInput}${key}` },
        purrContext,
      );
      return draft.sizeInput;
    });
    expect(typed).toEqual(["1", "1", "15"]);
  });
});
