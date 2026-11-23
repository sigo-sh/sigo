import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type {
  SpotOrderIssueField,
  SpotOrderTicketBlocker,
  SpotPlaceOrderAction,
} from "@sigla/spot";

import {
  spotOrderBlockReasonText,
  spotSubmitAttemptText,
  spotSubmitButtonLabel,
} from "./spotOrderStatusText";

const i18n = setupI18n({ locale: "en-US" });

function attempt(
  code: SpotOrderTicketBlocker,
  field: SpotOrderIssueField,
): NonNullable<SpotPlaceOrderAction["reason"]> {
  return { kind: "action", reason: { issue: { code, field }, focus: field } };
}

describe("spotOrderBlockReasonText", () => {
  it("未登录与 Enable Trading 使用 gate Published Language", () => {
    expect(spotOrderBlockReasonText({ kind: "gate", gate: "NotReady" }, i18n)).toBe(
      "Sign in to trade spot.",
    );
    expect(spotOrderBlockReasonText({ kind: "gate", gate: "NeedsEnableTrading" }, i18n)).toBe(
      "Enable trading to place spot orders.",
    );
  });

  it("Spot ticket 问题显示明确输入或余额状态", () => {
    expect(spotOrderBlockReasonText(attempt("insufficientBalance", "size"), i18n)).toBe(
      "Insufficient balance",
    );
    expect(spotOrderBlockReasonText(attempt("missingPrice", "price"), i18n)).toBe(
      "Enter a limit price",
    );
    expect(spotOrderBlockReasonText(attempt("belowMinNotional", "size"), i18n)).toBe(
      "Order value is below the minimum of 10 USDC.",
    );
  });

  // SIGLA-908：非法时长给与 perps 同一条区间文案，不再落「移动端不支持」的误导分支。
  it("时长空 / 越界显示 Running Time 区间文案", () => {
    expect(spotOrderBlockReasonText(attempt("missingTwapDuration", "twapDuration"), i18n)).toBe(
      "Running Time must be between 5 minutes and 7 days",
    );
    const text = spotOrderBlockReasonText(attempt("invalidTwapDuration", "twapDuration"), i18n);
    expect(text).toBe("Running Time must be between 5 minutes and 7 days");
    expect(text).not.toContain("not available on mobile");
  });
});

// SIGLA-1092：与 web 同表同 msgid——余额不足上按钮，低于 $10 点击 toast HL 拒单原文。
describe("spotSubmitButtonLabel / spotSubmitAttemptText", () => {
  it("只有余额不足写在按钮上", () => {
    expect(spotSubmitButtonLabel("insufficientBalance", i18n)).toBe("Insufficient Balance");
    expect(spotSubmitButtonLabel("belowMinNotional", i18n)).toBeNull();
    expect(spotSubmitButtonLabel(null, i18n)).toBeNull();
  });

  it("低于 $10 的点击 toast 用 HL 拒单原文，其余沿用行内文案", () => {
    expect(spotSubmitAttemptText({ code: "belowMinNotional" }, i18n)).toBe(
      "Order must have minimum value of 10 USDC.",
    );
    expect(spotSubmitAttemptText({ code: "insufficientBalance" }, i18n)).toBe(
      "Insufficient balance",
    );
  });
});

// SIGLA-1100：ALO 穿价与 mobile perps 同形态——行内文案，点击 toast 同句。
describe("Post-only 穿价文案", () => {
  it.each([
    ["postOnlyCrossesAsk", "Post-only buy price must be lower than the best ask price"],
    ["postOnlyCrossesBid", "Post-only sell price must be higher than the best bid price"],
  ] as const)("%s 行内与点击 toast 同句，不上按钮", (code, text) => {
    expect(spotOrderBlockReasonText(attempt(code, "price"), i18n)).toBe(text);
    expect(spotSubmitAttemptText({ code }, i18n)).toBe(text);
    expect(spotSubmitButtonLabel(code, i18n)).toBeNull();
  });
});
