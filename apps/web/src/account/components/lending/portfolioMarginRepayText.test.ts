import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { SpotPortfolioMarginRepayReceipt } from "@sigla/spot";

import { formatPortfolioMarginRepayFeedback } from "./portfolioMarginRepayText";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function receipt(
  status: SpotPortfolioMarginRepayReceipt["status"],
  code: SpotPortfolioMarginRepayReceipt["code"],
  params: Record<string, string> = {},
): SpotPortfolioMarginRepayReceipt {
  return {
    status,
    finality: status === "accepted" ? "filled" : "failed",
    tone: status === "accepted" ? "success" : "error",
    code,
    params: {
      sellLabel: "HYPE",
      buyLabel: "USDC",
      debtLabel: "USDC",
      marketDisplayName: "HYPE/USDC",
      ...params,
    },
  };
}

/**
 * code → 英文原文的期望表：与 mobile `earnWriteCopy.test.ts` 同表逐字一致（ADR-0311「两壳英文原文对齐」）。
 * 改一边的文案必须同步改另一边的这张表。
 */
const CASES: ReadonlyArray<[string, SpotPortfolioMarginRepayReceipt, string]> = [
  ["全成", receipt("accepted", "swap.filled"), "Repaid USDC by selling HYPE"],
  [
    "部分成交",
    receipt("accepted", "swap.partial"),
    "Partially filled: the rest was canceled because slippage exceeded your max slippage. Check your USDC borrow.",
  ],
  ["滑点零成交", receipt("rejected", "swap.slippage"), "Slippage is too high."],
  [
    "HL 拒（清洗 asset 尾巴）",
    receipt("rejected", "swap.rejected", { error: "Insufficient spot balance asset=10107" }),
    "Insufficient spot balance",
  ],
  ["HL 拒无原文", receipt("rejected", "swap.rejected", { error: "" }), "Repay failed"],
  [
    "结果不明（不劝重试）",
    receipt("unknown", "swap.unconfirmed"),
    "Repay status is unknown. Check your balances before trying again.",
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
    receipt("rejected", "spot.builderUnapproved"),
    "Builder fee authorization is no longer valid. Authorize it again via Enable Trading to keep trading.",
  ],
  [
    "agent 失效",
    receipt("rejected", "spot.agentInvalid"),
    "Your trading agent is no longer valid. Re-authorize to continue.",
  ],
];

describe("formatPortfolioMarginRepayFeedback", () => {
  it.each(CASES)("%s", (_name, fb, expected) => {
    expect(formatPortfolioMarginRepayFeedback(fb, i18n)).toBe(expected);
  });
});
