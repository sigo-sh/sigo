import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { PerpsMarginAdjustReceipt } from "../../application/margin/marginAdjustReceipt";
import { formatMarginAdjustFeedback } from "./marginAdjustFeedbackText";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function receipt(
  status: PerpsMarginAdjustReceipt["status"],
  code: PerpsMarginAdjustReceipt["code"],
  params: Record<string, string> = {},
): PerpsMarginAdjustReceipt {
  return {
    status,
    finality: status === "accepted" ? "filled" : "failed",
    tone: status === "accepted" ? "success" : "error",
    code,
    params: { coin: "BTC", deltaUsdc: "10", ...params },
  };
}

/**
 * code → 英文原文的期望表：两壳共用同一张文案表（ADR-0311 / ADR-0331 §1）。
 */
const CASES: ReadonlyArray<[string, PerpsMarginAdjustReceipt, string]> = [
  ["加保证金受理", receipt("accepted", "marginAdjust.added"), "Adjusted isolated margin"],
  ["减保证金受理", receipt("accepted", "marginAdjust.removed"), "Adjusted isolated margin"],
  [
    "HL 拒（清洗协议尾巴）",
    receipt("rejected", "marginAdjust.rejected", {
      error: "Insufficient margin to place order. asset=7",
    }),
    "Error adjusting isolated margin: Insufficient margin to place order.",
  ],
  [
    "HL 拒 429",
    receipt("rejected", "marginAdjust.rejected", { error: "429 Too Many Requests - null" }),
    "Error adjusting isolated margin: Rate limited",
  ],
  [
    "HL 拒无原文",
    receipt("rejected", "marginAdjust.rejected", { error: "" }),
    "Error adjusting isolated margin",
  ],
  [
    "离线",
    receipt("notSent", "submission.offline"),
    "No network connection. Your order was not sent.",
  ],
  [
    "未发出",
    receipt("notSent", "submission.notSent"),
    "Your order was not sent. Please try again.",
  ],
  [
    "结果不明（不劝重试）",
    receipt("unknown", "submission.unknown"),
    "We couldn't confirm this margin adjustment. Check the position's margin for the latest value.",
  ],
  [
    "builder fee 被撤",
    receipt("rejected", "builder.unapproved"),
    "Builder fee authorization is no longer valid. Authorize it again via Enable Trading to keep trading.",
  ],
  [
    "agent 失效",
    receipt("rejected", "agent.invalid"),
    "Your trading agent is no longer valid. Re-authorize to continue.",
  ],
];

describe("formatMarginAdjustFeedback", () => {
  it.each(CASES)("%s", (_name, fb, expected) => {
    expect(formatMarginAdjustFeedback(fb, i18n)).toBe(expected);
  });
});
