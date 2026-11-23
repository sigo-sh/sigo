import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { OutcomeClosePlan } from "@sigla/outcome";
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

interface OutcomesCloseAllDialogProps {
  readonly open: boolean;
  readonly plans: ReadonlyArray<OutcomeClosePlan>;
  readonly isPending: boolean;
  /** 写确认面呈现态（ADR-0204）：`unknown` = verify，提交锁死。 */
  readonly state: WriteSurfaceState;
  readonly onConfirm: () => void;
  /** verify 态用户确认「我已核实」。 */
  readonly onVerified: () => void;
  readonly onOpenChange: (open: boolean) => void;
}

export function OutcomesCloseAllDialog({
  open,
  plans,
  isPending,
  state,
  onConfirm,
  onVerified,
  onOpenChange,
}: OutcomesCloseAllDialogProps): JSX.Element {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-testid="outcomes-close-all-dialog">
        <DialogHeader>
          <DialogTitle>
            <Trans>Confirm Close All Outcomes</Trans>
          </DialogTitle>
        </DialogHeader>
        <p className="text-muted-foreground text-body-lg">
          <Trans>Sell the available shares for {plans.length} visible outcome positions?</Trans>
        </p>
        <WriteSurfaceNotice
          state={state}
          testIdPrefix="outcomes-close-all"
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
            data-testid="outcomes-close-all-confirm"
            disabled={plans.length === 0 || state === "unknown"}
            loading={isPending}
            onClick={onConfirm}
          >
            <Trans>Close All</Trans>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
