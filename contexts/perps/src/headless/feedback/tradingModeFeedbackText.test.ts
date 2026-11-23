import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { PerpsTradingModeReceipt } from "../../application/margin/tradingModeReceipt";
import { formatTradingModeFeedback } from "./tradingModeFeedbackText";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function receipt(
  status: PerpsTradingModeReceipt["status"],
  code: PerpsTradingModeReceipt["code"],
  params: Record<string, string> = {},
): PerpsTradingModeReceipt {
  return {
    status,
    finality: status === "accepted" ? "filled" : "failed",
    tone: status === "accepted" ? "success" : "error",
    code,
    params: { coin: "BTC", setting: "leverage", leverage: "10", marginMode: "cross", ...params },
  };
}

/**
 * code → 英文原文的期望表：两壳共用同一张文案表（ADR-0311 / ADR-0331 §1）。
 */
const CASES: ReadonlyArray<[string, PerpsTradingModeReceipt, string]> = [
  ["改杠杆受理", receipt("accepted", "tradingMode.leverageUpdated"), "Changed leverage"],
  [
    "切 isolated 受理",
    receipt("accepted", "tradingMode.marginModeUpdated", {
      setting: "marginMode",
      marginMode: "isolated",
    }),
    "Using isolated margin mode",
  ],
  [
    "切 cross 受理",
    receipt("accepted", "tradingMode.marginModeUpdated", { setting: "marginMode" }),
    "Using cross margin mode",
  ],
  [
    "HL 拒透出原文（清洗协议尾巴）",
    receipt("rejected", "tradingMode.rejected", {
      error: "Insufficient margin to place order. asset=7",
    }),
    "Insufficient margin to place order.",
  ],
  [
    "HL 拒 429",
    receipt("rejected", "tradingMode.rejected", { error: "429 Too Many Requests - null" }),
    "Rate limited",
  ],
  [
    "改杠杆被拒无原文",
    receipt("rejected", "tradingMode.rejected", { error: "" }),
    "Leverage update failed",
  ],
  [
    "切模式被拒无原文",
    receipt("rejected", "tradingMode.rejected", { setting: "marginMode", error: "" }),
    "Margin mode update failed",
  ],
  [
    "结果不明（不劝重试）",
    receipt("unknown", "tradingMode.unconfirmed"),
    "We couldn't confirm this update. Checking Hyperliquid for the latest value.",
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

describe("formatTradingModeFeedback", () => {
  it.each(CASES)("%s", (_name, fb, expected) => {
    expect(formatTradingModeFeedback(fb, i18n)).toBe(expected);
  });
});
