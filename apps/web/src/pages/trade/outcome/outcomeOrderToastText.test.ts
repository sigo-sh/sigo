import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { OutcomeOrderReceipt } from "@sigla/outcome";

import { formatOutcomeOrderFeedback } from "./outcomeOrderToastText";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });
const names = { sideLabels: { yes: "Yes", no: "No" }, slotName: "Akami" };

function receipt(partial: Partial<OutcomeOrderReceipt>): OutcomeOrderReceipt {
  return {
    status: "rejected",
    finality: "failed",
    tone: "error",
    code: "error",
    params: {},
    ...partial,
  };
}

describe("formatOutcomeOrderFeedback", () => {
  it("HL 拒单原因原文透出，不吞成通用文案（SIGLA-1381）", () => {
    expect(
      formatOutcomeOrderFeedback(
        receipt({ params: { error: "Order has invalid size." } }),
        names,
        i18n,
      ),
    ).toBe("Order has invalid size.");
  });

  it("缺省原因时才退回通用文案", () => {
    expect(formatOutcomeOrderFeedback(receipt({}), names, i18n)).toBe(
      "Order failed. Please try again.",
    );
  });

  it("成交带方向 / 结局 / 结果名 / 量价", () => {
    expect(
      formatOutcomeOrderFeedback(
        receipt({
          status: "accepted",
          finality: "filled",
          tone: "success",
          code: "filled",
          params: { side: "buy", outcomeSide: "yes", totalSz: "20", avgPx: "0.5" },
        }),
        names,
        i18n,
      ),
    ).toBe("Buy Yes · Akami filled 20 shares @ 0.5");
  });

  it("未发出与拒单文案分开：离线 / notSent 告诉用户请求没发出", () => {
    expect(
      formatOutcomeOrderFeedback(receipt({ status: "notSent", code: "offline" }), names, i18n),
    ).toBe("No network connection. Your order was not sent.");
    expect(
      formatOutcomeOrderFeedback(receipt({ status: "notSent", code: "notSent" }), names, i18n),
    ).toBe("Your order was not sent. Please try again.");
  });

  it("单 slot 市场不带 slot 模板名；侧名取元数据（SIGLA-1613）", () => {
    expect(
      formatOutcomeOrderFeedback(
        receipt({
          status: "accepted",
          finality: "working",
          tone: "success",
          code: "resting",
          params: { side: "sell", outcomeSide: "no" },
        }),
        { sideLabels: { yes: "Up", no: "Down" }, slotName: "" },
        i18n,
      ),
    ).toBe("Sell Down limit order placed");
  });
});
