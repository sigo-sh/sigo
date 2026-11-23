import type { ReactNode } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import { writeReceiptDispositionOf } from "@sigla/account/shell";
import type { LendingActionFactory } from "@sigla/lending";
import { Alert, AlertDescription } from "@sigla/uikit/ui/alert";
import { Button } from "@sigla/uikit/ui/button";

import { formatLendingWriteFeedback } from "./lendingWriteText";

/**
 * Supply / Withdraw / Borrow / Repay 四弹窗同构的内联反馈：受理即关窗，留窗的只有未发出 / 被拒 /
 * 结果不明——内联与 toast 同一句；结果不明那句就是核实提示（提交已锁，ADR-0204 `verify`）。
 *
 * 另有账户级的写后回读挡板（`refreshBlocked`，挡板在 lending context 里按账户存，关窗重开仍在）：
 * 上一笔已受理但余额没刷新成功，提交被挡住，这里给 Retry（`retryRefresh`，成功才放开）。
 */
export function LendingActionFeedback({
  actions,
}: {
  readonly actions: Pick<
    LendingActionFactory<unknown>,
    "lastReceipt" | "refreshBlocked" | "retryRefresh" | "isPending"
  >;
}): ReactNode {
  const { i18n } = useLingui();
  const receipt = actions.lastReceipt;
  const disposition = writeReceiptDispositionOf(receipt?.status);
  if (actions.refreshBlocked) {
    return (
      <Alert variant="destructive" data-testid="lending-refresh-blocked">
        <AlertDescription className="flex items-center justify-between gap-2">
          <span>
            <Trans>Balances could not be refreshed and may be out of date.</Trans>
          </span>
          <Button
            type="button"
            variant="outline"
            size="small"
            data-testid="lending-refresh-retry"
            loading={actions.isPending}
            onClick={() => {
              void actions.retryRefresh();
            }}
          >
            <Trans>Retry</Trans>
          </Button>
        </AlertDescription>
      </Alert>
    );
  }
  if (receipt === undefined || disposition === "close") return null;
  return (
    <Alert variant="destructive" data-testid="lending-action-feedback">
      <AlertDescription>{formatLendingWriteFeedback(receipt, i18n)}</AlertDescription>
    </Alert>
  );
}
