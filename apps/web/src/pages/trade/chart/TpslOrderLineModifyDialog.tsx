import type { JSX, ReactNode } from "react";
import { Trans } from "@lingui/react/macro";

import { withThousands } from "@sigla/shared-kernel";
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

import type { ModifyOrderLineVars } from "./useModifyOrderLine";

interface TpslOrderLineModifyDialogProps {
  readonly request: ModifyOrderLineVars | null;
  readonly onConfirm: () => void;
  readonly onOpenChange: (open: boolean) => void;
  readonly portalContainer?: HTMLElement | null | undefined;
}

export function TpslOrderLineModifyDialog({
  request,
  onConfirm,
  onOpenChange,
  portalContainer,
}: TpslOrderLineModifyDialogProps): JSX.Element {
  return (
    <AlertDialog open={request !== null} onOpenChange={onOpenChange}>
      <FlatAlertDialogContent
        {...(portalContainer !== undefined ? { portalContainer } : {})}
        draggable={false}
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="tpsl-order-line-modify-dialog"
      >
        <AlertDialogHeader>
          <AlertDialogTitle draggable={false}>
            <Trans>Confirm TP/SL modification</Trans>
          </AlertDialogTitle>
          {request !== null && (
            <AlertDialogDescription asChild>
              <div className="flex w-full flex-col gap-2">
                <PriceRow
                  label={<Trans>Current trigger price</Trans>}
                  value={request.market.formatOfficialPriceFormatted(request.order.triggerPrice)}
                />
                <PriceRow
                  label={<Trans>New trigger price</Trans>}
                  value={withThousands(
                    request.market.roundToValidTick(request.rawPrice, request.order.side),
                  )}
                />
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

function PriceRow({ label, value }: { readonly label: ReactNode; readonly value: string }) {
  return (
    <div className="flex w-full items-center justify-between gap-4">
      <span>{label}</span>
      <span className="text-foreground">{value}</span>
    </div>
  );
}
