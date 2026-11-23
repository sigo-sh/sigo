import type { I18n } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { BorrowLendRejectReason } from "@sigla/lending";
import { formatReject } from "@sigla/trading-kernel/headless";

/**
 * `borrowLend` 拒单：已知原因走本地化文案，其余透出 HL 原文（经共享 reject 清洗）。
 * 原因由 `@sigla/lending` 归类进回执 `params.rejectReason`（`BorrowLendRejectReason`），缺省按 `other`。
 */
export function formatLendingActionError(
  params: { readonly error?: string; readonly rejectReason?: string },
  i18n: I18n,
): string {
  const raw = params.error ?? "";
  switch ((params.rejectReason as BorrowLendRejectReason | undefined) ?? "other") {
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
      return formatReject(raw, i18n);
  }
}
