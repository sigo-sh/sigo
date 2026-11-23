import { setupI18n } from "@lingui/core";
import { describe, expect, it } from "vitest";

import type { LendingFeedbackCode, LendingWriteReceipt } from "@sigla/lending";

import { lendingReceipt } from "./lendingActions.fixture";
import { formatLendingWriteFeedback } from "./lendingWriteText";

const i18n = setupI18n({ locale: "en", messages: { en: {} } });

function receipt(
  code: LendingFeedbackCode,
  operation: string,
  params: Record<string, string> = {},
): LendingWriteReceipt {
  return lendingReceipt(code, { operation, token: "USDC", amount: "12.5", ...params });
}

/**
 * code → 英文原文的期望表：与 mobile `earnWriteCopy.test.ts` 的 lending 表逐字一致（ADR-0311「两壳英文
 * 原文对齐」）。改一边的文案必须同步改另一边的这张表。
 */
const CASES: ReadonlyArray<[string, LendingWriteReceipt, string]> = [
  ["supply 受理", receipt("lending.supplied", "supply"), "Supplied USDC"],
  ["withdraw 受理", receipt("lending.withdrawn", "withdraw"), "Withdrew USDC"],
  ["borrow 受理", receipt("lending.borrowed", "borrow"), "Borrowed USDC"],
  ["repay 受理", receipt("lending.repaid", "repay"), "Repaid USDC"],
  [
    "supply 受理但回读失败",
    receipt("lending.refreshFailed", "supply"),
    "Supplied USDC. Balances could not be refreshed and may be out of date.",
  ],
  [
    "repay 受理但回读失败",
    receipt("lending.refreshFailed", "repay"),
    "Repaid USDC. Balances could not be refreshed and may be out of date.",
  ],
  [
    "已知拒因走本地化",
    receipt("lending.rejected", "borrow", {
      error: "Borrow/Lend error: Insufficient collateral for operation",
    }),
    "Insufficient collateral for this action.",
  ],
  [
    "未知拒因透出原文",
    receipt("lending.rejected", "supply", { error: "Borrow/Lend error: Exceeded cap" }),
    "Borrow/Lend error: Exceeded cap",
  ],
  [
    "supply 结果不明",
    receipt("lending.unconfirmed", "supply"),
    "Supply status is unknown. Check authoritative balances.",
  ],
  [
    "withdraw 结果不明",
    receipt("lending.unconfirmed", "withdraw"),
    "Withdraw status is unknown. Check authoritative balances.",
  ],
  [
    "borrow 结果不明",
    receipt("lending.unconfirmed", "borrow"),
    "Borrow status is unknown. Check authoritative balances.",
  ],
  [
    "repay 结果不明",
    receipt("lending.unconfirmed", "repay"),
    "Repay status is unknown. Check authoritative balances.",
  ],
  ["离线", receipt("submission.offline", "supply"), "No network connection. Nothing was sent."],
  [
    "未发出（无原因）",
    receipt("submission.notSent", "supply"),
    "Nothing was sent. Please try again.",
  ],
  [
    "未发出（带原因）",
    receipt("submission.notSent", "supply", { error: "signing failed" }),
    "Nothing was sent: signing failed",
  ],
  [
    "builder 授权失效",
    receipt("builder.unapproved", "supply"),
    "Builder fee authorization is no longer valid. Authorize it again via Enable Trading to keep trading.",
  ],
  [
    "agent 失效",
    receipt("agent.invalid", "supply"),
    "Your trading agent is no longer valid. Re-authorize to continue.",
  ],
];

describe("formatLendingWriteFeedback", () => {
  it.each(CASES)("%s", (_name, input, expected) => {
    expect(formatLendingWriteFeedback(input, i18n)).toBe(expected);
  });

  it("期望表覆盖全部 code", () => {
    const codes = new Set(CASES.map(([, input]) => input.code));
    expect(codes.size).toBe(11);
  });
});
