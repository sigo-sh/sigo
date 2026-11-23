// Portfolio Margin Repay 弹窗的挡回原因与回执文案（web 壳落地；分类归 `@sigla/spot` 的 `classifyStablecoinSwapReceipt`）。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type BigNumber from "bignumber.js";

import type {
  PortfolioMarginRepayBlocker,
  SpotPortfolioMarginRepayReceipt,
  StablecoinSwapFeedbackCode,
} from "@sigla/spot";
import {
  builderFeeRevokedMessage,
  formatReject,
  formatWriteError,
  notSentMessage,
  SUBMISSION_OFFLINE,
} from "@sigla/trading-kernel/headless";

import { walletErrorMessages } from "@/account/walletErrorMessages";

/** 提交按钮上方的挡回原因；空框 / 无债务 / 无候选不出字（按钮置灰，同官方）。 */
export function portfolioMarginRepayBlockerMessage(
  blocker: PortfolioMarginRepayBlocker | undefined,
  sellLabel: string,
  minQuoteValue: BigNumber,
  i18n: I18n,
): string | undefined {
  switch (blocker) {
    case undefined:
    case "amountRequired":
    case "noDebt":
      return undefined;
    case "noSellAsset":
      return i18n._(msg`No spot asset can be sold to repay this borrow.`);
    case "amountInvalid":
      return i18n._(msg`Enter a valid amount`);
    case "insufficientBalance":
      return i18n._(msg`Insufficient ${sellLabel} balance`);
    case "belowMinimum": {
      const minimum = minQuoteValue.toFixed();
      return i18n._(msg`Minimum order value is ${minimum}`);
    }
    case "priceUnavailable":
      return i18n._(msg`Price is unavailable. Try again shortly.`);
  }
}

type RepayMessage = (receipt: SpotPortfolioMarginRepayReceipt, i18n: I18n) => string;

/**
 * PM 还款回执 code → 文案的穷尽映射：漏一个 code 即编译错误（ADR-0311）。英文原文与 mobile
 * `earnWriteCopy` 的 `formatPortfolioMarginRepayFeedback` 逐 code 对齐（同一张期望表）。
 */
const PORTFOLIO_MARGIN_REPAY_RECEIPT_MESSAGES: Record<StablecoinSwapFeedbackCode, RepayMessage> = {
  "swap.filled": ({ params }, i18n) => {
    const { debtLabel = "", sellLabel = "" } = params;
    return i18n._(msg`Repaid ${debtLabel} by selling ${sellLabel}`);
  },
  "swap.partial": ({ params }, i18n) => {
    const { debtLabel = "" } = params;
    return i18n._(
      msg`Partially filled: the rest was canceled because slippage exceeded your max slippage. Check your ${debtLabel} borrow.`,
    );
  },
  // 官方 "Slippage is too high. Manually swap here."；链接由弹窗渲染。
  "swap.slippage": (_receipt, i18n) => i18n._(msg`Slippage is too high.`),
  "swap.rejected": ({ params: { error = "" } }, i18n) =>
    formatWriteError(error, i18n, msg`Repay failed`),
  // 可能已成交：只引导核实，刻意不提示重试（锁住提交，同一笔不发第二遍）。
  "swap.unconfirmed": (_receipt, i18n) =>
    i18n._(msg`Repay status is unknown. Check your balances before trying again.`),
  // 还款就是一笔现货 IOC 市价单，「order was not sent」措辞准确，沿用下单文案。
  "submission.offline": (_receipt, i18n) => i18n._(SUBMISSION_OFFLINE),
  "submission.notSent": ({ params: { error = "" } }, i18n) =>
    notSentMessage(error ? formatReject(error, i18n).trim() : "", i18n),
  "spot.builderUnapproved": (_receipt, i18n) => i18n._(builderFeeRevokedMessage),
  "spot.agentInvalid": (_receipt, i18n) => i18n._(walletErrorMessages.agentInvalid),
};

/** PM 还款回执 → Web 本地化文案（toast 与弹窗内联反馈共用同一句）。 */
export function formatPortfolioMarginRepayFeedback(
  receipt: SpotPortfolioMarginRepayReceipt,
  i18n: I18n,
): string {
  return PORTFOLIO_MARGIN_REPAY_RECEIPT_MESSAGES[receipt.code](receipt, i18n);
}
