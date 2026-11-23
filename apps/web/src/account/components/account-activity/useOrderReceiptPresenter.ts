/**
 * useOrderReceiptPresenter —— web 壳对交易写回执的唯一呈现（ADR-0187；perps / spot 共用骨架）。
 *
 * 提交由内核跑完并分类，壳拿到回执只做三件事：按 code 翻文案、按 tone 落 toast、
 * 经 account 的 `useTradingWriteEffectRunner` 执行授权类 effect（builder 撤销 / agent 失效自愈）。
 * 不再包住 `run()` 推导状态。
 *
 * loading 态读内核的 `submissionPhase`（票据快照 / 写动作工厂暴露）：相位进入 `confirming` 即起
 * loading toast，回执到达时用同一 toast id 原地落地——toast 生命周期仍绑 `/exchange` ack（ADR-0032），
 * 确认弹窗期间不转圈（相位那时还是 null）。
 */
import { useEffect, useRef } from "react";
import type { I18n } from "@lingui/core";
import { useLingui } from "@lingui/react";

import { useTradingWriteEffectRunner, type TradingWriteReceipt } from "@sigla/account";
import type { OrderSubmissionPhase, PerpsOrderReceipt } from "@sigla/perps";
import { formatOrderFeedback } from "@sigla/perps/shell";
import { toast } from "@sigla/uikit/ui/sonner";

export interface ReceiptPresenter<TReceipt> {
  readonly present: (receipt: TReceipt) => void;
}

export type OrderReceiptPresenter = ReceiptPresenter<PerpsOrderReceipt>;

interface ReceiptPresenterInput {
  readonly phase: OrderSubmissionPhase | null;
  /** loading 态文案（已本地化；按入口 / 订单类型由调用方给）。 */
  readonly loading: string;
}

/** perps 回执呈现。 */
export function useOrderReceiptPresenter(input: ReceiptPresenterInput): OrderReceiptPresenter {
  return useReceiptToastPresenter(input, formatOrderFeedback);
}

/** 回执 → toast 的共用骨架：各交易 context 只给自己的 `code → 文案` 穷尽映射。 */
export function useReceiptToastPresenter<TReceipt extends TradingWriteReceipt<string>>(
  input: ReceiptPresenterInput,
  format: (receipt: TReceipt, i18n: I18n) => string,
): ReceiptPresenter<TReceipt> {
  const { i18n } = useLingui();
  const runEffect = useTradingWriteEffectRunner();
  const loadingToast = useRef<string | number | null>(null);
  const { phase, loading } = input;

  // toast 是 React 之外的系统：相位一到 confirming 就同步一次 loading toast；已经在转则不重复起。
  useEffect(() => {
    if (phase === null || loadingToast.current !== null) return;
    loadingToast.current = toast.loading(loading);
  }, [phase, loading]);

  const present = (receipt: TReceipt): void => {
    runEffect(receipt);
    const sameToast = loadingToast.current === null ? undefined : { id: loadingToast.current };
    loadingToast.current = null;
    const message = format(receipt, i18n);
    if (receipt.tone === "error") toast.error(message, sameToast);
    else if (receipt.tone === "warning") toast.warning(message, sameToast);
    else toast.success(message, sameToast);
  };

  return { present };
}
