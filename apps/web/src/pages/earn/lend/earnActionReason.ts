import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type { EarnActionDisabledReason } from "@sigla/lending";

/** 禁用原因码 → tooltip 文案（官方 `BorrowLendPage` 逐字）。哪些原因需说明由 `@sigla/lending` 裁定。 */
const DISABLED_REASON_MESSAGE: Record<EarnActionDisabledReason, MessageDescriptor> = {
  portfolioMarginManualLending: msg`When portfolio margin is enabled, users automatically earn interest on assets not used for trading. Manual supplying and withdrawing is disabled.`,
  portfolioMarginAutomatedBorrow: msg`Borrowing is automated in Portfolio Margin mode.`,
  noSuppliedAssets: msg`You have no supplied assets to withdraw.`,
  // Sigla 自有网络闸（ADR-0165 §5），官方无此文案。
  manualBorrowDisabled: msg`Borrowing is not available on this network yet.`,
  noCollateralSupply: msg`Supply a supported collateral asset to borrow.`,
  noBorrows: msg`You have no borrows to repay.`,
};

/** 禁用原因码（`@sigla/lending` 读模型给出）→ 禁用 tooltip（可用或官方无 tooltip ⇒ undefined）。 */
export function disabledReasonMessage(
  reason: EarnActionDisabledReason | undefined,
): MessageDescriptor | undefined {
  return reason === undefined ? undefined : DISABLED_REASON_MESSAGE[reason];
}
