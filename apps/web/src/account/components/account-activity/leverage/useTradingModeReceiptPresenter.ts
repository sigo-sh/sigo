/**
 * useTradingModeReceiptPresenter —— perps 改杠杆 / 切保证金模式回执的 web 呈现（ADR-0311）：loading 读写动作的
 * in-flight（文案按入口由调用方给，逐字对官方），回执落 toast + 授权类 effect 走共用骨架
 * `useReceiptToastPresenter`。
 */
import type { PerpsTradingModeReceipt } from "@sigla/perps";
import { formatTradingModeFeedback } from "@sigla/perps/shell";

import { useReceiptToastPresenter, type ReceiptPresenter } from "../useOrderReceiptPresenter";

export function useTradingModeReceiptPresenter(
  isPending: boolean,
  loading: string,
): ReceiptPresenter<PerpsTradingModeReceipt> {
  return useReceiptToastPresenter(
    { phase: isPending ? "confirming" : null, loading },
    formatTradingModeFeedback,
  );
}
