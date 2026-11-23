import type { JSX } from "react";
import { Trans, useLingui } from "@lingui/react/macro";

import type { Order, PerpMarket } from "@sigla/perps";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatButton, FlatDialogContent } from "@sigla/uikit/ui/flat";

import { OrderTypeCell } from "./OrderTypeCell";

const EMPTY_ATTACHED_TPSL = "--";

interface AttachedTpslCellProps {
  readonly order: Order;
  readonly onView: () => void;
}

export function AttachedTpslCell({ order, onView }: AttachedTpslCellProps): JSX.Element {
  const { t } = useLingui();
  if (!order.hasAttachedTpsl) {
    return <div className="text-muted-foreground text-left">{EMPTY_ATTACHED_TPSL}</div>;
  }

  return (
    <FlatButton
      variant="link"
      size="small"
      className="h-auto px-0 py-0"
      aria-label={t`View attached TP/SL`}
      onClick={onView}
    >
      <Trans>View</Trans>
    </FlatButton>
  );
}

/** 随单腿语义说明：只有 TP+SL 同在才有「一腿成交撤另一腿」；父单须**完全成交**才挂出（HL TP/SL 文档）。 */
function AttachedTpslExplanation({ order }: { readonly order: Order }): JSX.Element | null {
  switch (order.attachedTpslComposition) {
    case "tpAndSl":
      return (
        <Trans>
          Once this order is completely filled, the Take Profit and Stop Loss below will be placed.
          When one of them is filled, the other is canceled.
        </Trans>
      );
    case "tpOnly":
      return (
        <Trans>Once this order is completely filled, the Take Profit below will be placed.</Trans>
      );
    case "slOnly":
      return (
        <Trans>Once this order is completely filled, the Stop Loss below will be placed.</Trans>
      );
    case null:
      return null;
  }
}

interface AttachedTpslDialogProps {
  readonly order: Order | undefined;
  readonly market: PerpMarket | undefined;
  readonly onClose: () => void;
}

export function AttachedTpslDialog({
  order,
  market,
  onClose,
}: AttachedTpslDialogProps): JSX.Element {
  return (
    <Dialog
      open={order !== undefined && market !== undefined}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      {order && market ? (
        <FlatDialogContent>
          <DialogHeader>
            <DialogTitle>
              <Trans>{market.displayName} Attached TP/SL</Trans>
            </DialogTitle>
            <DialogDescription>
              <AttachedTpslExplanation order={order} />
            </DialogDescription>
          </DialogHeader>
          <dl
            className="border-border rounded-control text-body-lg grid grid-cols-2 gap-x-4 gap-y-1 border p-3"
            data-testid="attached-tpsl-parent"
          >
            <dt className="text-muted-foreground">
              <Trans>Type</Trans>
            </dt>
            <dd>
              <OrderTypeCell orderType={order.orderType} />
            </dd>
            <dt className="text-muted-foreground">
              <Trans>Direction</Trans>
            </dt>
            <dd className={order.isBuy ? "text-long" : "text-short"}>{order.directionLabel}</dd>
            <dt className="text-muted-foreground">
              <Trans>Original Size</Trans>
            </dt>
            <dd>{market.formatSizeFormatted(order.originalSize)}</dd>
            <dt className="text-muted-foreground">
              <Trans>Price</Trans>
            </dt>
            <dd>
              {order.executionPrice.kind === "market" ? (
                <Trans context="order-type">Market</Trans>
              ) : (
                market.formatOfficialPriceFormatted(order.executionPrice.value)
              )}
            </dd>
          </dl>
          <div className="flex flex-col gap-3">
            {order.attachedTpslLegs.map((leg) => (
              <div
                key={leg.kind}
                className="border-border bg-fill-2/30 rounded-control border p-3"
                data-testid="attached-tpsl-leg"
              >
                <div className="mb-2 font-medium">
                  {leg.kind === "takeProfit" ? (
                    <Trans>Take Profit</Trans>
                  ) : (
                    <Trans>Stop Loss</Trans>
                  )}
                </div>
                <dl className="text-body-lg grid grid-cols-2 gap-x-4 gap-y-1">
                  <dt className="text-muted-foreground">
                    <Trans>Execution</Trans>
                  </dt>
                  <dd>
                    {leg.execution === "market" ? (
                      <Trans context="order-type">Market</Trans>
                    ) : (
                      <Trans>Limit</Trans>
                    )}
                  </dd>
                  <dt className="text-muted-foreground">
                    <Trans>Trigger condition</Trans>
                  </dt>
                  <dd>{leg.triggerCondition}</dd>
                  <dt className="text-muted-foreground">
                    <Trans>Trigger price</Trans>
                  </dt>
                  <dd>{market.formatOfficialPriceFormatted(leg.triggerPrice)}</dd>
                  {leg.execution === "limit" ? (
                    <>
                      <dt className="text-muted-foreground">
                        <Trans>Limit price</Trans>
                      </dt>
                      <dd>{market.formatOfficialPriceFormatted(leg.limitPrice)}</dd>
                    </>
                  ) : null}
                  <dt className="text-muted-foreground">
                    <Trans>Size</Trans>
                  </dt>
                  <dd>{market.formatSizeFormatted(leg.size)}</dd>
                </dl>
              </div>
            ))}
          </div>
        </FlatDialogContent>
      ) : null}
    </Dialog>
  );
}
