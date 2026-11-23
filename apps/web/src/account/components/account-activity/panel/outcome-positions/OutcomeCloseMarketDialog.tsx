import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { OutcomePosition } from "@sigla/outcome";
import { Button } from "@sigla/uikit/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@sigla/uikit/ui/dialog";

import type { WriteSurfaceState } from "../../useWriteSurfaceLifecycle";
import { WriteSurfaceNotice } from "../../WriteSurfaceNotice";

interface OutcomeCloseMarketDialogProps {
  readonly open: boolean;
  /** 正在确认的行；无确认中的行时传 `null`（`open` 恒为 `false`，内容按空态渲染）。 */
  readonly row: OutcomePosition | null;
  readonly isPending: boolean;
  /** 写确认面呈现态（ADR-0204）：`unknown` = verify，提交锁死。 */
  readonly state: WriteSurfaceState;
  readonly onConfirm: () => void;
  /** verify 态用户确认「我已核实」。 */
  readonly onVerified: () => void;
  readonly onOpenChange: (open: boolean) => void;
}

export function OutcomeCloseMarketDialog({
  open,
  row,
  isPending,
  state,
  onConfirm,
  onVerified,
  onOpenChange,
}: OutcomeCloseMarketDialogProps): JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="outcome-close-market-dialog">
        <DialogHeader>
          <DialogTitle>
            <Trans>Confirm Market Close</Trans>
          </DialogTitle>
        </DialogHeader>
        {row && row.market && (
          <p className="text-muted-foreground text-body-lg">
            <Trans>
              Sell {row.market.formatSizeForDisplay(row.availableSize)} {row.sideLabel} of{" "}
              {row.marketLabel} at market price?
            </Trans>
          </p>
        )}
        <WriteSurfaceNotice
          state={state}
          testIdPrefix="outcome-close-market"
          onVerified={onVerified}
          onClose={() => onOpenChange(false)}
        />
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
            <Trans>Cancel</Trans>
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-testid="outcome-close-market-confirm"
            disabled={row === null || state === "unknown"}
            loading={isPending}
            onClick={onConfirm}
          >
            <Trans context="order-type">Market</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
