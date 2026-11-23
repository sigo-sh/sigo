// Explore › Earn 的原因码 / 枚举 → 文案（SIGLA-1047）。哪些原因需要说明由 `@sigla/lending` 裁定
// （读模型给出 `disabledReason`），本文件只做壳级 i18n 映射——msgid 与 web `pages/earn/earnActionReason.ts`
// / `EarnActionHistoryTab.tsx` 逐字一致（官方 `BorrowLendPage` 文案）。
import type { MessageDescriptor } from "@lingui/core";
import { msg } from "@lingui/core/macro";

import type {
  EarnActionDisabledReason,
  EarnActionLocation,
  EarnActionOperation,
} from "@sigla/lending";

const DISABLED_REASON_MESSAGE: Record<EarnActionDisabledReason, MessageDescriptor> = {
  portfolioMarginManualLending: msg`When portfolio margin is enabled, users automatically earn interest on assets not used for trading. Manual supplying and withdrawing is disabled.`,
  portfolioMarginAutomatedBorrow: msg`Borrowing is automated in Portfolio Margin mode.`,
  noSuppliedAssets: msg`You have no supplied assets to withdraw.`,
  // Sigla 自有网络闸（ADR-0165 §5），官方无此文案。
  manualBorrowDisabled: msg`Borrowing is not available on this network yet.`,
  noCollateralSupply: msg`Supply a supported collateral asset to borrow.`,
  noBorrows: msg`You have no borrows to repay.`,
};

/** 禁用原因码（`@sigla/lending` 读模型给出）→ 禁用说明（可用或官方只置灰不解释 ⇒ undefined）。 */
export function disabledReasonMessage(
  reason: EarnActionDisabledReason | undefined,
): MessageDescriptor | undefined {
  return reason === undefined ? undefined : DISABLED_REASON_MESSAGE[reason];
}

export const OPERATION_LABEL: Record<EarnActionOperation, MessageDescriptor> = {
  supply: msg`Supply`,
  withdraw: msg`Withdraw`,
  borrow: msg`Borrow`,
  repay: msg`Repay`,
};

export const LOCATION_LABEL: Record<EarnActionLocation, MessageDescriptor> = {
  tradingAccount: msg`Trading Account`,
  spot: msg`Spot`,
  earn: msg`Earn`,
};
