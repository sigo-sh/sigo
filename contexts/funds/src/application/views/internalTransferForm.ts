/**
 * Perps ⇄ Spot 内部划转表单投影（两壳共用，经 `/shell` 门）：可动用额、金额校验、划转后两侧余额预览、协议精度。
 * 公式归 domain/internalTransferAmount（6dp 截断与 usdClassTransfer 同源）。
 */
import type BigNumber from "bignumber.js";

import {
  INTERNAL_TRANSFER_USDC_DECIMALS,
  previewInternalTransferBalances,
  validateInternalTransferAmount,
  type InternalTransferAmountIssue,
  type InternalTransferBalances,
} from "../../domain/internalTransferAmount";
import type { InternalTransferDirection } from "../../infrastructure/InternalTransferExecutor";

export interface InternalTransferFormView {
  /** 来源侧可动用额（perps-to-spot = perps，反之 spot）。 */
  readonly available: BigNumber;
  /** 合法 ⇒ null；未填 ⇒ `empty`。 */
  readonly issue: InternalTransferAmountIssue | null;
  /** 划转后两侧余额（非法金额按 0 算）。 */
  readonly after: InternalTransferBalances;
  /** USDC 在 usdClassTransfer 上的协议精度（快捷比例截尾用）。 */
  readonly decimals: number;
}

export function internalTransferForm(input: {
  /** 已 trim 的人类金额。 */
  readonly amount: string;
  readonly direction: InternalTransferDirection;
  readonly balances: InternalTransferBalances;
}): InternalTransferFormView {
  const { amount, direction, balances } = input;
  const available = direction === "perps-to-spot" ? balances.perps : balances.spot;
  return {
    available,
    issue: validateInternalTransferAmount(amount, available),
    after: previewInternalTransferBalances(amount, direction, balances),
    decimals: INTERNAL_TRANSFER_USDC_DECIMALS,
  };
}
