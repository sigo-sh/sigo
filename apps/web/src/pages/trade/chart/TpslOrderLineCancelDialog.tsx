import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";

import type { Order, PerpMarket } from "@sigla/perps";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@sigla/uikit/ui/alert-dialog";
import { FlatAlertDialogContent } from "@sigla/uikit/ui/flat";

interface TpslOrderLineCancelDialogProps {
  readonly order: Order | null;
  readonly market: PerpMarket;
  readonly onConfirm: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly portalContainer?: HTMLElement | null | undefined;
}

export function TpslOrderLineCancelDialog({
  order,
  market,
  onConfirm,
  onOpenChange,
  portalContainer,
}: TpslOrderLineCancelDialogProps): JSX.Element {
  return (
    <AlertDialog open={order !== null} onOpenChange={onOpenChange}>
      <FlatAlertDialogContent
        {...(portalContainer !== undefined ? { portalContainer } : {})}
        draggable={false}
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="tpsl-order-line-cancel-dialog"
      >
        <AlertDialogHeader>
          <AlertDialogTitle draggable={false}>
            <Trans>Cancel TP/SL order?</Trans>
          </AlertDialogTitle>
          {order !== null && (
            <AlertDialogDescription asChild>
              <div className="flex w-full items-center justify-between gap-4">
                <span>
                  <Trans>Current trigger price</Trans>
                </span>
                <span className="text-foreground">
                  {market.formatOfficialPriceFormatted(order.triggerPrice)}
                </span>
              </div>
            </AlertDialogDescription>
          )}
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction onClick={onConfirm}>
            <Trans>Confirm</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </FlatAlertDialogContent>
    </AlertDialog>
  );
}
