/**
 * useMarginAdjustReceiptPresenter —— perps 逐仓保证金回执的 web 呈现（ADR-0311）：loading 读写动作的
 * in-flight（逐字对官方 `Pending adjustment to isolated margin`），回执落 toast + 授权类 effect 走共用骨架
 * `useReceiptToastPresenter`。
 */
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import type { PerpsMarginAdjustReceipt } from "@sigla/perps";
import { formatMarginAdjustFeedback } from "@sigla/perps/shell";

import {
  useReceiptToastPresenter,
  type ReceiptPresenter,
} from "../account-activity/useOrderReceiptPresenter";

export function useMarginAdjustReceiptPresenter(
  isPending: boolean,
): ReceiptPresenter<PerpsMarginAdjustReceipt> {
  const { i18n } = useLingui();
  return useReceiptToastPresenter(
    {
      phase: isPending ? "confirming" : null,
      loading: i18n._(msg`Pending adjustment to isolated margin`),
    },
    formatMarginAdjustFeedback,
  );
}
