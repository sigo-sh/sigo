import { beforeEach, describe, expect, it } from "vitest";

import { PerpMarket } from "../../../domain/entities/PerpMarket";
import { orderDraftTestDriver, seedOrderDraft } from "../../../testing";
import {
  createPerpsOrderTicketTransitionContext,
  type PerpsOrderTicketInputField,
  type PerpsOrderTicketIntent,
} from "./perpsOrderTicketReducer";

// SIGLA-1119：所有价格框共用同一套**键入串**接纳门——尾随零计入小数位上限，尾随点仅在后面
// 还能合法接一个非零小数时保留（SIGLA-388 语义推广到全部价格框）。
// SOL szDecimals=2 ⇒ 小数位上限 6-2 = 4（https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/tick-and-lot-size）。
const sol = new PerpMarket({
  coin: "SOL",
  assetIndex: 5,
  szDecimals: 2,
  maxLeverage: 20,
  onlyIsolated: false,
  isDelisted: false,
});

const context = createPerpsOrderTicketTransitionContext({
  market: sol,
  leverage: 20,
  marginMode: "cross",
  canUseTradingMode: true,
  mid: "150",
  mark: "150",
});

const priceFields: ReadonlyArray<{
  readonly field: PerpsOrderTicketInputField;
  readonly intent: (value: string) => PerpsOrderTicketIntent;
}> = [
  { field: "price", intent: (value) => ({ type: "enterPrice", value }) },
  { field: "triggerPrice", intent: (value) => ({ type: "enterTriggerPrice", value }) },
  {
    field: "attachedTpsl",
    intent: (value) => ({ type: "editTpslLeg", kind: "sl", field: "price", value }),
  },
  {
    field: "scaleStartPrice",
    intent: (value) => ({ type: "editScaleLadder", patch: { scaleStartPrice: value } }),
  },
  {
    field: "scaleEndPrice",
    intent: (value) => ({ type: "editScaleLadder", patch: { scaleEndPrice: value } }),
  },
  {
    field: "twapTriggerPrice",
    intent: (value) => ({ type: "editTwapBounds", patch: { twapTriggerPrice: value } }),
  },
  {
    field: "twapMaxPrice",
    intent: (value) => ({ type: "editTwapBounds", patch: { twapMaxPrice: value } }),
  },
  {
    field: "twapMinPrice",
    intent: (value) => ({ type: "editTwapBounds", patch: { twapMinPrice: value } }),
  },
  {
    field: "trailingActivationPrice",
    intent: (value) => ({ type: "editTrailingStop", patch: { trailingActivationPrice: value } }),
  },
];

describe.each(priceFields)("$field 的键入串接纳门（SIGLA-1119）", ({ field, intent }) => {
  beforeEach(() => seedOrderDraft());

  it.each(["99999999.", "12345.", "0.00000", "1.50000", "0.12345", "150.123"])(
    "拒绝 %j",
    (value) => {
      expect(orderDraftTestDriver.dispatch(intent(value), context)).toEqual({
        status: "rejected",
        rejection: { code: "invalidPricePrecision", field },
      });
    },
  );

  it.each(["999999991", "1234.", "0.0000", "1.5000", "150.12"])("接纳 %j", (value) => {
    expect(orderDraftTestDriver.dispatch(intent(value), context)).toMatchObject({
      status: "accepted",
    });
  });

  it("逐键 `0.0000001` 停在 `0.0000`；`12345.6789` 得 `123456789`（对齐 HL 官方前端）", () => {
    const typeKeys = (keys: string) =>
      [...keys].reduce((value, key) => {
        const next = `${value}${key}`;
        return orderDraftTestDriver.dispatch(intent(next), context).status === "accepted"
          ? next
          : value;
      }, "");
    expect(typeKeys("0.0000001")).toBe("0.0000");
    seedOrderDraft();
    expect(typeKeys("12345.6789")).toBe("123456789");
    seedOrderDraft();
    expect(typeKeys("99999999.1")).toBe("999999991");
  });
});
