import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type {
  OrderDraftBlocker,
  OrderDraftIssue,
  PerpsOrderTicketController,
  TriggerDirectionRequirement,
} from "@sigla/perps";

import { perpsOrderInputRejectionText, perpsOrderIssueText } from "./perpsOrderFeedbackText";

const i18n = setupI18n({ locale: "en-US" });

const ALL_BLOCKERS: ReadonlyArray<OrderDraftBlocker> = [
  "unsupportedTab",
  "missingSize",
  "invalidSizeLot",
  "missingPrice",
  "invalidPrice",
  "postOnlyCrossesAsk",
  "postOnlyCrossesBid",
  "missingTrigger",
  "invalidTrigger",
  "invalidTriggerDirection",
  "invalidTwapDuration",
  "invalidTwapTrigger",
  "invalidTwapPriceBound",
  "invalidScaleRange",
  "invalidScaleOrders",
  "invalidScaleSizeSkew",
  "belowScaleMinNotional",
  "missingMid",
  "missingAttachedTpsl",
  "invalidAttachedTp",
  "invalidAttachedSl",
  "attachedTpslSizeTooSmall",
  "attachedTpslReduceOnly",
  "attachedTpslUnsupportedTab",
  "chaseActiveLimit",
  "chaseDuplicateSide",
  "chaseDistanceExceeded",
  "invalidChaseDistance",
  "insufficientMargin",
  "reduceOnlyTooLarge",
];

function issue(
  code: OrderDraftBlocker,
  requirement?: TriggerDirectionRequirement,
): OrderDraftIssue {
  return {
    code,
    field: "form",
    ...(requirement === undefined ? {} : { params: { requirement } }),
  };
}

type DispatchOutcome = ReturnType<PerpsOrderTicketController["dispatch"]>;
type InputRejection = Extract<DispatchOutcome, { readonly status: "rejected" }>["rejection"];

describe("perps order blocker feedback", () => {
  it("当前全部 OrderDraftBlocker 都有非空 Mobile 文案", () => {
    for (const blocker of ALL_BLOCKERS) {
      expect(perpsOrderIssueText(issue(blocker), i18n)).not.toBe("");
    }
  });

  it.each([
    ["insufficientMargin", "Not Enough Margin"],
    ["reduceOnlyTooLarge", "Reduce-only size exceeds your position"],
    [
      "postOnlyCrossesAsk",
      "Post-only order price must be lower than the best ask price to avoid immediately matching",
    ],
    [
      "postOnlyCrossesBid",
      "Post-only order price must be higher than the best bid price to avoid immediately matching",
    ],
    ["invalidScaleOrders", "Order count must be at least 2"],
    ["invalidScaleRange", "Enter positive prices with valid tick precision"],
    ["invalidScaleSizeSkew", "Size Skew must be greater than 0"],
    // SIGLA-908：区间由 kernel 常量拼出，与现货同一条文案。
    ["invalidTwapDuration", "Running Time must be between 5 minutes and 7 days"],
  ] as const)("%s 显示稳定可修正文案", (reason, expected) => {
    expect(perpsOrderIssueText(issue(reason), i18n)).toBe(expected);
  });

  it.each([
    ["stopBuyAboveMark", "Stop Buy trigger price must be above the mark price"],
    ["stopSellBelowMark", "Stop Sell trigger price must be below the mark price"],
    ["takeBuyBelowMark", "Take Buy trigger price must be below the mark price"],
    ["takeSellAboveMark", "Take Sell trigger price must be above the mark price"],
  ] as const)(
    "条件单方向按 controller 发布的 params.requirement 显示：%s",
    (requirement, expected) => {
      expect(perpsOrderIssueText(issue("invalidTriggerDirection", requirement), i18n)).toBe(
        expected,
      );
    },
  );
});

describe("perps order input rejection feedback", () => {
  it.each([
    [
      { code: "invalidPricePrecision", field: "price" },
      "Price precision exceeds this market's tick size",
    ],
    [
      { code: "invalidSizePrecision", field: "size" },
      "Size precision exceeds this market's lot size",
    ],
  ] satisfies ReadonlyArray<readonly [InputRejection, string]>)(
    "$code 显示 typed controller rejection",
    (rejection, expected) => {
      expect(perpsOrderInputRejectionText(rejection, i18n)).toBe(expected);
    },
  );
});
