/**
 * CancelAllDialog —— Open Orders「Cancel All」批量撤单确认弹窗（对齐官方 Confirm Cancel All）。
 *
 * 无条件闸：与下单确认设置（confirmBeforeOrder）无关，官方实测关掉该设置照样弹（SIGLA-188）。
 * 只做展示 + 确认回调，撤单派生与提交在 `@sigla/perps` `.` 门 headless，反馈复用既有撤单 toast。
 */
import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";

interface CancelAllDialogProps {
  readonly open: boolean;
  /** 弹窗开着期间挂单被别处撤掉/成交光 → 禁掉 Confirm，别发空 cancel。 */
  readonly disabled: boolean;
  readonly onConfirm: () => void;
  readonly onOpenChange: (open: boolean) => void;
}

export function CancelAllDialog({
  open,
  disabled,
  onConfirm,
  onOpenChange,
}: CancelAllDialogProps): JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlatDialogContent
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="cancel-all-dialog"
      >
        <DialogHeader>
          <DialogTitle>
            <Trans>Confirm Cancel All</Trans>
          </DialogTitle>
        </DialogHeader>

        <p className="text-muted-foreground text-label">
          <Trans>This will cancel all your open orders.</Trans>
        </p>

        <DialogFooter>
          <Button
            type="button"
            className="flex-1"
            data-testid="cancel-all-confirm"
            disabled={disabled}
            onClick={onConfirm}
          >
            <Trans>Confirm</Trans>
          </Button>
        </DialogFooter>
      </FlatDialogContent>
    </Dialog>
  );
}
