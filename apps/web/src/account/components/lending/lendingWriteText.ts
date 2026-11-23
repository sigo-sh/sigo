// Earn 四个 borrowLend 写（Supply / Withdraw / Borrow / Repay）的回执文案（web 壳落地；分类归
// `@sigla/lending` 的 `classifyLendingWriteReceipt`，ADR-0311）。
import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { LendingFeedbackCode, LendingOperation, LendingWriteReceipt } from "@sigla/lending";
import { builderFeeRevokedMessage, formatReject } from "@sigla/trading-kernel/headless";

import { walletErrorMessages } from "@/account/walletErrorMessages";

import { formatLendingActionError } from "./lendingActionError";

/** 提交中的 loading 文案（官方 `supply.operation` 等动词进行时）。 */
export function lendingPendingMessage(operation: LendingOperation, asset: string, i18n: I18n) {
  switch (operation) {
    case "supply":
      return i18n._(msg`Supplying ${asset}…`);
    case "withdraw":
      return i18n._(msg`Withdrawing ${asset}…`);
    case "borrow":
      return i18n._(msg`Borrowing ${asset}…`);
    case "repay":
      return i18n._(msg`Repaying ${asset}…`);
  }
}

/**
 * 换号后才落地的结果：弹窗已不属于当前账户，不再按回执讲结论，只提示去核对上一个账户。
 * （与 mobile `earnWriteCopy` 同口径。）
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

type LendingMessage = (receipt: LendingWriteReceipt, i18n: I18n) => string;

const accepted: LendingMessage = ({ params: { operation = "", token = "" } }, i18n) =>
  acceptedMessage(operation, token, i18n);

/**
 * Earn 写回执 code → 文案的穷尽映射：漏一个 code 即编译错误（ADR-0311）。英文原文与 mobile
 * `earnWriteCopy` 的 `formatLendingWriteFeedback` 逐 code 对齐（同一张期望表）。
 */
const LENDING_RECEIPT_MESSAGES: Record<LendingFeedbackCode, LendingMessage> = {
  "lending.supplied": accepted,
  "lending.withdrawn": accepted,
  "lending.borrowed": accepted,
  "lending.repaid": accepted,
  // 写已生效，只是写后回读失败：先报结论，再说余额可能是旧的。
  "lending.refreshFailed": (receipt, i18n) =>
    `${accepted(receipt, i18n)}. ${i18n._(msg`Balances could not be refreshed and may be out of date.`)}`,
  "lending.rejected": ({ params }, i18n) => formatLendingActionError(params, i18n),
  // 可能已生效：只引导核实，刻意不提示重试（提交已锁）。
  "lending.unconfirmed": ({ params: { operation = "" } }, i18n) =>
    unconfirmedMessage(operation, i18n),
  // borrowLend 不是下单：不复用「Your order was not sent」。
  "submission.offline": (_receipt, i18n) => i18n._(msg`No network connection. Nothing was sent.`),
  "submission.notSent": ({ params: { error = "" } }, i18n) => {
    const reason = error === "" ? "" : formatReject(error, i18n).trim();
    return reason === ""
      ? i18n._(msg`Nothing was sent. Please try again.`)
      : i18n._(msg`Nothing was sent: ${reason}`);
  },
  "builder.unapproved": (_receipt, i18n) => i18n._(builderFeeRevokedMessage),
  "agent.invalid": (_receipt, i18n) => i18n._(walletErrorMessages.agentInvalid),
};

/** Earn 写回执 → Web 本地化文案（toast 与弹窗内联反馈共用同一句）。 */
export function formatLendingWriteFeedback(receipt: LendingWriteReceipt, i18n: I18n): string {
  return LENDING_RECEIPT_MESSAGES[receipt.code](receipt, i18n);
}
