/**
 * useCloseAllReceiptPresenter —— perps 一键平仓回执的 web 呈现（ADR-0311）：loading 读写动作的
 * in-flight（批量单签无细分相位），回执落 toast + 授权类 effect 走共用骨架 `useReceiptToastPresenter`。
 */
import { msg } from "@lingui/core/macro";
import { useLingui } from "@lingui/react";

import type { PerpsCloseAllReceipt } from "@sigla/perps";
import { formatCloseAllFeedback } from "@sigla/perps/shell";

import {
  useReceiptToastPresenter,
  type ReceiptPresenter,
} from "../account-activity/useOrderReceiptPresenter";

export function useCloseAllReceiptPresenter(
  isPending: boolean,
): ReceiptPresenter<PerpsCloseAllReceipt> {
  const { i18n } = useLingui();
  return useReceiptToastPresenter(
    { phase: isPending ? "confirming" : null, loading: i18n._(msg`Closing all positions…`) },
    formatCloseAllFeedback,
  );
}
