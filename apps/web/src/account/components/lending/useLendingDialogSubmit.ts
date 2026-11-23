import type { I18n } from "@lingui/core";
import { useLingui } from "@lingui/react/macro";

import type { TradingWriteAction } from "@sigla/account";
import { writeReceiptDisposition } from "@sigla/account/shell";
import type { LendingOperation, LendingWriteBlocker, LendingWriteReceipt } from "@sigla/lending";

import { useReceiptToastPresenter } from "../account-activity/useOrderReceiptPresenter";
import {
  formatLendingWriteFeedback,
  lendingPendingMessage,
  lendingPreviousAccountMessage,
} from "./lendingWriteText";

/**
 * Earn 四弹窗共用的提交接线（ADR-0311）：`run()` 拿回执 → toast（loading 原地落地）+ 授权类 effect，
 * 按 `writeReceiptDisposition` 关窗（受理关；未发出 / 被拒 / 结果不明留窗，内联反馈由
 * `LendingActionFeedback` 读 `lastReceipt` 出）。换号后才落地的结果只给「上一个账户」提示，不触发关窗回调。
 */
export function useLendingDialogSubmit(input: {
  readonly operation: LendingOperation;
  /** 目标未就绪时 undefined（弹窗会早退，hook 仍须无条件挂）。 */
  readonly asset: string | undefined;
  readonly isPending: boolean;
  readonly isCurrentSession: () => boolean;
  readonly onSuccess: (asset: string) => void;
}): (action: TradingWriteAction<LendingWriteReceipt, LendingWriteBlocker>) => void {
  const { i18n } = useLingui();
  const { operation, asset = "", isCurrentSession } = input;
  const format = (receipt: LendingWriteReceipt, i18nNow: I18n): string =>
    isCurrentSession()
      ? formatLendingWriteFeedback(receipt, i18nNow)
      : lendingPreviousAccountMessage(operation, i18nNow);
  const presenter = useReceiptToastPresenter(
    {
      phase: input.isPending ? "confirming" : null,
      loading: lendingPendingMessage(operation, asset, i18n),
    },
    format,
  );

  return (action) => {
    void action.run().then((outcome) => {
      // 门挡下 / 确认取消：门 UI 自己说话，这里不出反馈。
      if (!outcome.ran) return;
      if (!isCurrentSession()) {
        // 换号后才落地：只以 warning 提示核对上一个账户，不触发关窗回调（新会话不受影响）。
        presenter.present({ ...outcome.result, tone: "warning" });
        return;
      }
      presenter.present(outcome.result);
      if (writeReceiptDisposition(outcome.result.status) === "close") input.onSuccess(asset);
    });
  };
}
