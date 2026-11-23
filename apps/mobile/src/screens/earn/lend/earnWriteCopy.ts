// Explore › Earn 写动作的回执 → 文案（SIGLA-1048 / ADR-0311）。分类全在包根（lending / spot 的回执），
// 本文件只做壳级 i18n 落地；英文原文逐 code 对齐 web `account/components/lending/*Text.ts`。
// 本文件不是组件，插值直接用 msg`` 的 tagged template（React Compiler 的 bailout 只关组件 / hook）。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";
import type BigNumber from "bignumber.js";

import type {
  BorrowLendRejectReason,
  LendingFeedbackCode,
  LendingOperation,
  LendingWriteReceipt,
} from "@sigla/lending";
import type {
  PortfolioMarginRepayBlocker,
  SpotPortfolioMarginRepayReceipt,
  StablecoinSwapFeedbackCode,
} from "@sigla/spot";
import {
  agentInvalidMessage,
  builderFeeRevokedMessage,
  formatReject,
  notSentMessage,
  SUBMISSION_OFFLINE,
} from "@sigla/trading-kernel/headless";

function knownRejectMessage(reason: BorrowLendRejectReason, i18n: I18n): string | undefined {
  switch (reason) {
    case "tooManyOperations":
      return i18n._(msg`Too many Earn actions. Try again in about a minute.`);
    case "insufficientCollateral":
      return i18n._(msg`Insufficient collateral for this action.`);
    case "insufficientBalance":
      return i18n._(msg`Insufficient balance for this action.`);
    case "invalidDecimals":
      return i18n._(msg`Amount has too many decimal places.`);
    case "belowMinimumPosition":
      return i18n._(msg`Each Earn balance must be at least $1 or fully closed.`);
    case "other":
      return undefined;
  }
}

/**
 * `borrowLend` 拒单：已知原因走本地化文案，其余走通用清洗（同 web `formatLendingActionError`）。
 * 原因由 `@sigla/lending` 归类进回执 `params.rejectReason`（`BorrowLendRejectReason`），缺省按 `other`。
 */
export function formatLendingActionError(
  params: { readonly error?: string; readonly rejectReason?: string },
  i18n: I18n,
): string {
  const raw = params.error ?? "";
  const reason = (params.rejectReason as BorrowLendRejectReason | undefined) ?? "other";
  return knownRejectMessage(reason, i18n) ?? formatReject(raw, i18n);
}

/**
 * 换号后才落地的结果：sheet 已不属于当前账户，不再按回执讲结论，只提示去核对上一个账户（同 web
 * `lendingWriteText`）。
 */
export function lendingPreviousAccountMessage(operation: LendingOperation, i18n: I18n): string {
  switch (operation) {
    case "supply":
      return i18n._(msg`Supply for the previous account completed. Check authoritative balances.`);
    case "withdraw":
      return i18n._(
        msg`Withdraw for the previous account completed. Check authoritative balances.`,
      );
    case "borrow":
      return i18n._(msg`Borrow for the previous account completed. Check authoritative balances.`);
    case "repay":
      return i18n._(msg`Repay for the previous account completed. Check authoritative balances.`);
  }
}

function acceptedMessage(operation: string, asset: string, i18n: I18n): string {
  switch (operation) {
    case "withdraw":
      return i18n._(msg`Withdrew ${asset}`);
    case "borrow":
      return i18n._(msg`Borrowed ${asset}`);
    case "repay":
      return i18n._(msg`Repaid ${asset}`);
    default:
      return i18n._(msg`Supplied ${asset}`);
  }
}

function unconfirmedMessage(operation: string, i18n: I18n): string {
  switch (operation) {
    case "withdraw":
      return i18n._(msg`Withdraw status is unknown. Check authoritative balances.`);
    case "borrow":
      return i18n._(msg`Borrow status is unknown. Check authoritative balances.`);
    case "repay":
      return i18n._(msg`Repay status is unknown. Check authoritative balances.`);
    default:
      return i18n._(msg`Supply status is unknown. Check authoritative balances.`);
  }
}

type LendingMessage = (i18n: I18n, receipt: LendingWriteReceipt) => string;

const accepted: LendingMessage = (i18n, { params: { operation = "", token = "" } }) =>
  acceptedMessage(operation, token, i18n);

/**
 * Earn 写回执 code → 文案的穷尽映射：漏一个 code 即编译错误（ADR-0311）。英文原文与 web
 * `lendingWriteText` 逐 code 对齐（同一张期望表）。
 */
const LENDING_RECEIPT_MESSAGES: Record<LendingFeedbackCode, LendingMessage> = {
  "lending.supplied": accepted,
  "lending.withdrawn": accepted,
  "lending.borrowed": accepted,
  "lending.repaid": accepted,
  // 写已生效，只是写后回读失败：先报结论，再说余额可能是旧的。
  "lending.refreshFailed": (i18n, receipt) =>
    `${accepted(i18n, receipt)}. ${i18n._(msg`Balances could not be refreshed and may be out of date.`)}`,
  "lending.rejected": (i18n, { params }) => formatLendingActionError(params, i18n),
  // 可能已生效：只引导核实，刻意不提示重试（提交已锁）。
  "lending.unconfirmed": (i18n, { params: { operation = "" } }) =>
    unconfirmedMessage(operation, i18n),
  // borrowLend 不是下单：不复用「Your order was not sent」。
  "submission.offline": (i18n) => i18n._(msg`No network connection. Nothing was sent.`),
  "submission.notSent": (i18n, { params: { error = "" } }) => {
    const reason = error === "" ? "" : formatReject(error, i18n).trim();
    return reason === ""
      ? i18n._(msg`Nothing was sent. Please try again.`)
      : i18n._(msg`Nothing was sent: ${reason}`);
  },
  "builder.unapproved": (i18n) => i18n._(builderFeeRevokedMessage),
  "agent.invalid": (i18n) => i18n._(agentInvalidMessage),
};

/** Earn 写回执 → 原生本地化文案（toast 与 sheet 内结果行共用同一句）。 */
export function formatLendingWriteFeedback(i18n: I18n, receipt: LendingWriteReceipt): string {
  return LENDING_RECEIPT_MESSAGES[receipt.code](i18n, receipt);
}

/** PM 卖币还款的挡回原因；空框 / 无债务 / 无候选不出字（按钮置灰，同官方与 web）。 */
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

type RepayMessage = (i18n: I18n, receipt: SpotPortfolioMarginRepayReceipt) => string;

/**
 * PM 还款回执 code → 文案的穷尽映射：漏一个 code 即编译错误（ADR-0311）。英文原文与 web
 * `portfolioMarginRepayText` 逐 code 对齐（同一张期望表）。
 */
const PORTFOLIO_MARGIN_REPAY_RECEIPT_MESSAGES: Record<StablecoinSwapFeedbackCode, RepayMessage> = {
  "swap.filled": (i18n, { params: { debtLabel = "", sellLabel = "" } }) =>
    i18n._(msg`Repaid ${debtLabel} by selling ${sellLabel}`),
  "swap.partial": (i18n, { params: { debtLabel = "" } }) =>
    i18n._(
      msg`Partially filled: the rest was canceled because slippage exceeded your max slippage. Check your ${debtLabel} borrow.`,
    ),
  // 官方 "Slippage is too high. Manually swap here."；跳现货的入口由 sheet 渲染。
  "swap.slippage": (i18n) => i18n._(msg`Slippage is too high.`),
  "swap.rejected": (i18n, { params: { error = "" } }) => {
    const detail = error === "" ? "" : formatReject(error, i18n).trim();
    return detail === "" ? i18n._(msg`Repay failed`) : detail;
  },
  // 可能已成交：只引导核实，刻意不提示重试（锁住提交，同一笔不发第二遍）。
  "swap.unconfirmed": (i18n) =>
    i18n._(msg`Repay status is unknown. Check your balances before trying again.`),
  // 还款就是一笔现货 IOC 市价单，「order was not sent」措辞准确，沿用下单文案。
  "submission.offline": (i18n) => i18n._(SUBMISSION_OFFLINE),
  "submission.notSent": (i18n, { params: { error = "" } }) =>
    notSentMessage(error ? formatReject(error, i18n) : "", i18n),
  "spot.builderUnapproved": (i18n) => i18n._(builderFeeRevokedMessage),
  "spot.agentInvalid": (i18n) => i18n._(agentInvalidMessage),
};

/** PM 卖币还款回执 → 原生本地化文案（toast 与 sheet 内结果行共用同一句）。 */
export function formatPortfolioMarginRepayFeedback(
  i18n: I18n,
  receipt: SpotPortfolioMarginRepayReceipt,
): string {
  return PORTFOLIO_MARGIN_REPAY_RECEIPT_MESSAGES[receipt.code](i18n, receipt);
}
