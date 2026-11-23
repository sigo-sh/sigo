import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { LendingFeedbackCode, LendingWriteReceipt } from "@sigla/lending";
import { classifyBorrowLendReject } from "@sigla/lending/testing";
import type { SpotPortfolioMarginRepayReceipt } from "@sigla/spot";

import { formatLendingWriteFeedback, formatPortfolioMarginRepayFeedback } from "./earnWriteCopy";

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
 * code → 英文原文的期望表：与 web `portfolioMarginRepayText.test.ts` 同表逐字一致（ADR-0311「两壳英文原文对齐」）。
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
    expect(formatPortfolioMarginRepayFeedback(i18n, fb)).toBe(expected);
  });
});

/** 拒单带 `error` 原文时按生产同一分类器补 `rejectReason`（同 `classifyLendingWriteReceipt`）。 */
function lendingReceipt(
  code: LendingFeedbackCode,
  operation: string,
  params: Record<string, string> = {},
): LendingWriteReceipt {
  const error = params["error"];
  return {
    status: "accepted",
    finality: "filled",
    tone: "success",
    code,
    params: {
      operation,
      token: "USDC",
      amount: "12.5",
      ...(code === "lending.rejected" && error !== undefined
        ? { rejectReason: classifyBorrowLendReject(error) }
        : {}),
      ...params,
    },
  };
}

/**
 * lending 回执 code → 英文原文的期望表：与 web `lendingWriteText.test.ts` 同表逐字一致（ADR-0311
 * 「两壳英文原文对齐」）。改一边的文案必须同步改另一边的这张表。文案只看 code / params，不看 status。
 */
const LENDING_CASES: ReadonlyArray<[string, LendingWriteReceipt, string]> = [
  ["supply 受理", lendingReceipt("lending.supplied", "supply"), "Supplied USDC"],
  ["withdraw 受理", lendingReceipt("lending.withdrawn", "withdraw"), "Withdrew USDC"],
  ["borrow 受理", lendingReceipt("lending.borrowed", "borrow"), "Borrowed USDC"],
  ["repay 受理", lendingReceipt("lending.repaid", "repay"), "Repaid USDC"],
  [
    "supply 受理但回读失败",
    lendingReceipt("lending.refreshFailed", "supply"),
    "Supplied USDC. Balances could not be refreshed and may be out of date.",
  ],
  [
    "repay 受理但回读失败",
    lendingReceipt("lending.refreshFailed", "repay"),
    "Repaid USDC. Balances could not be refreshed and may be out of date.",
  ],
  [
    "已知拒因走本地化",
    lendingReceipt("lending.rejected", "borrow", {
      error: "Borrow/Lend error: Insufficient collateral for operation",
    }),
    "Insufficient collateral for this action.",
  ],
  [
    "未知拒因透出原文",
    lendingReceipt("lending.rejected", "supply", { error: "Borrow/Lend error: Exceeded cap" }),
    "Borrow/Lend error: Exceeded cap",
  ],
  [
    "supply 结果不明",
    lendingReceipt("lending.unconfirmed", "supply"),
    "Supply status is unknown. Check authoritative balances.",
  ],
  [
    "withdraw 结果不明",
    lendingReceipt("lending.unconfirmed", "withdraw"),
    "Withdraw status is unknown. Check authoritative balances.",
  ],
  [
    "borrow 结果不明",
    lendingReceipt("lending.unconfirmed", "borrow"),
    "Borrow status is unknown. Check authoritative balances.",
  ],
  [
    "repay 结果不明",
    lendingReceipt("lending.unconfirmed", "repay"),
    "Repay status is unknown. Check authoritative balances.",
  ],
  [
    "离线",
    lendingReceipt("submission.offline", "supply"),
    "No network connection. Nothing was sent.",
  ],
  [
    "未发出（无原因）",
    lendingReceipt("submission.notSent", "supply"),
    "Nothing was sent. Please try again.",
  ],
  [
    "未发出（带原因）",
    lendingReceipt("submission.notSent", "supply", { error: "signing failed" }),
    "Nothing was sent: signing failed",
  ],
  [
    "builder 授权失效",
    lendingReceipt("builder.unapproved", "supply"),
    "Builder fee authorization is no longer valid. Authorize it again via Enable Trading to keep trading.",
  ],
  [
    "agent 失效",
    lendingReceipt("agent.invalid", "supply"),
    "Your trading agent is no longer valid. Re-authorize to continue.",
  ],
];

describe("formatLendingWriteFeedback", () => {
  it.each(LENDING_CASES)("%s", (_name, input, expected) => {
    expect(formatLendingWriteFeedback(i18n, input)).toBe(expected);
  });

  it("期望表覆盖全部 code", () => {
    expect(new Set(LENDING_CASES.map(([, input]) => input.code)).size).toBe(11);
  });
});
