import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { PerpsCloseAllReceipt } from "../../application/order/close/closeAllReceipt";
import { formatCloseAllFeedback } from "./closeAllFeedbackText";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function receipt(
  status: PerpsCloseAllReceipt["status"],
  code: PerpsCloseAllReceipt["code"],
  params: Record<string, string>,
): PerpsCloseAllReceipt {
  return {
    status,
    finality: status === "accepted" ? "working" : "failed",
    tone: "error",
    code,
    params,
  };
}

/**
 * code → 英文原文的期望表：两壳共用同一张文案表（ADR-0311 / ADR-0331 §1）。
 */
const CASES: ReadonlyArray<[string, PerpsCloseAllReceipt, string]> = [
  [
    "全受理（市价）",
    receipt("accepted", "closeAll.placed", {
      submitted: "2",
      failed: "0",
      unknown: "0",
      mode: "market",
    }),
    "Placed 2 orders to close all positions at market price",
  ],
  [
    "全受理（中间价）",
    receipt("accepted", "closeAll.placed", {
      submitted: "2",
      failed: "0",
      unknown: "0",
      mode: "mid",
    }),
    "Placed 2 orders to close all positions at mid price",
  ],
  [
    "部分受理",
    receipt("accepted", "closeAll.partial", {
      submitted: "1",
      failed: "1",
      unknown: "0",
      mode: "market",
      error: "x",
    }),
    "Placed 1 orders to close all positions at market price (1 failed)",
  ],
  [
    "全拒：计数 + 原文，不再误报 unavailable",
    receipt("rejected", "closeAll.rejected", {
      submitted: "0",
      failed: "2",
      unknown: "0",
      mode: "market",
      error: "Insufficient margin to place order.",
    }),
    "Close all failed (2 orders rejected): Insufficient margin to place order.",
  ],
  [
    "全拒：无原文只给计数",
    receipt("rejected", "closeAll.rejected", {
      submitted: "0",
      failed: "2",
      unknown: "0",
      mode: "market",
      error: "",
    }),
    "Close all failed (2 orders rejected)",
  ],
  [
    "抛错拒单：只有原文",
    receipt("rejected", "closeAll.rejected", { error: "Insufficient margin to place order." }),
    "Close all failed: Insufficient margin to place order.",
  ],
  ["抛错拒单：无原文", receipt("rejected", "closeAll.rejected", { error: "" }), "Close all failed"],
  [
    "无腿发出",
    receipt("notSent", "closeAll.notReady", { mode: "market" }),
    "Close all not submitted (positions/market not ready)",
  ],
  [
    "含结果不明",
    receipt("unknown", "closeAll.unconfirmed", {
      submitted: "1",
      failed: "0",
      unknown: "1",
      mode: "market",
    }),
    "Close all: 1 placed, 0 failed, 1 unconfirmed. Check your positions before trying again.",
  ],
  [
    "离线",
    receipt("notSent", "submission.offline", {}),
    "No network connection. Your order was not sent.",
  ],
  [
    "写口未就绪",
    receipt("notSent", "submission.notSent", {}),
    "Your order was not sent. Please try again.",
  ],
  [
    "签名失败带原因",
    receipt("notSent", "submission.notSent", { error: "sign failed" }),
    "Your order was not sent: sign failed",
  ],
  [
    "抛错结果不明",
    receipt("unknown", "submission.unknown", {}),
    "Close all result is unknown. Check your positions before trying again.",
  ],
  [
    "builder 授权被撤销",
    receipt("rejected", "builder.unapproved", { error: "Builder fee has not been approved." }),
    "Builder fee authorization is no longer valid. Authorize it again via Enable Trading to keep trading.",
  ],
  [
    "agent 失效",
    receipt("rejected", "agent.invalid", { error: "User or API Wallet 0x… does not exist." }),
    "Your trading agent is no longer valid. Re-authorize to continue.",
  ],
];

describe("formatCloseAllFeedback", () => {
  it.each(CASES)("%s", (_name, input, expected) => {
    expect(formatCloseAllFeedback(input, i18n)).toBe(expected);
  });

  it("每个 code 至少有一条期望（漏 code 即红）", () => {
    const covered = new Set(CASES.map(([, input]) => input.code));
    expect(covered.size).toBe(10);
  });
});
