import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { OutcomeCloseReceipt } from "@sigla/outcome";

import { formatOutcomeCloseFeedback } from "./outcomeCloseFeedbackText";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function receipt(
  code: OutcomeCloseReceipt["code"],
  params: Record<string, string>,
): OutcomeCloseReceipt {
  return { status: "accepted", finality: "working", tone: "success", code, params };
}

describe("formatOutcomeCloseFeedback", () => {
  it.each<[string, OutcomeCloseReceipt, string]>([
    [
      "全部平仓全受理",
      receipt("closeAll.submitted", { entry: "all", submitted: "2", failed: "0" }),
      "Submitted 2 outcome closes",
    ],
    [
      "全部平仓部分失败",
      receipt("closeAll.submitted", { entry: "all", submitted: "1", failed: "2" }),
      "Submitted 1 outcome closes (2 failed)",
    ],
    ["行内 Market 受理", receipt("closeRow.closed", { entry: "row" }), "Position closed"],
    ["行内 Limit 受理", receipt("closeLimit.placed", { entry: "limit" }), "Limit order placed"],
    [
      "结果不明只引导核实",
      receipt("close.unknown", { entry: "row" }),
      "Order result is unknown. Check your open orders and history.",
    ],
    [
      "离线 = 未发出",
      receipt("close.offline", { entry: "all" }),
      "No network connection. Your order was not sent.",
    ],
    [
      "全部平仓无一受理",
      receipt("close.rejected", { entry: "all", failed: "2" }),
      "Close outcomes failed (2 orders rejected)",
    ],
    ["行内 Market 拒单", receipt("close.rejected", { entry: "row" }), "Close position failed"],
    ["行内 Limit 拒单", receipt("close.rejected", { entry: "limit" }), "Place limit order failed"],
  ])("%s", (_name, input, expected) => {
    expect(formatOutcomeCloseFeedback(input, i18n)).toBe(expected);
  });
});
