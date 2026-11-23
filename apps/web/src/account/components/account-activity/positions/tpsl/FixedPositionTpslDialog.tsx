import type { JSX } from "react";
import { msg, ph } from "@lingui/core/macro";
import { Trans, useLingui } from "@lingui/react/macro";
import { Plus, Trash2 } from "lucide-react";

import type { PerpMarket, Position, PositionTpslFixedOrderSummary } from "@sigla/perps";
import { cn } from "@sigla/uikit/lib/utils";
import { Button } from "@sigla/uikit/ui/button";
import { Dialog, DialogHeader, DialogTitle } from "@sigla/uikit/ui/dialog";
import { FlatDialogContent } from "@sigla/uikit/ui/flat";

interface FixedPositionTpslDialogProps {
  readonly position: Position | null;
  readonly market: PerpMarket | null;
  readonly orders: ReadonlyArray<PositionTpslFixedOrderSummary>;
  readonly isPending: boolean;
  readonly pendingOid: number | undefined;
  readonly onAdd: () => void;
  readonly onCancelOrder: (oid: number) => void;
  readonly onCancelAll: () => void;
  readonly onOpenChange: (open: boolean) => void;
}

function kindClass(kind: PositionTpslFixedOrderSummary["kind"]): string {
  return kind === "tp" ? "text-long" : "text-short";
}

function kindLabel(kind: PositionTpslFixedOrderSummary["kind"]): string {
  return kind === "tp" ? "TP" : "SL";
}

export function FixedPositionTpslDialog({
  position,
  market,
  orders,
  isPending,
  pendingOid,
  onAdd,
  onCancelOrder,
  onCancelAll,
  onOpenChange,
}: FixedPositionTpslDialogProps): JSX.Element {
  const { t, i18n } = useLingui();
  const open = position !== null && market !== null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <FlatDialogContent
        draggable={false}
        aria-describedby={undefined}
        size="lg"
        className="max-h-[calc(100dvh-3rem)] overflow-y-auto"
        data-testid="fixed-position-tpsl-dialog"
      >
        {position !== null && market !== null && (
          <>
            <DialogHeader>
              <DialogTitle>
                <Trans>Fixed Size TP/SL</Trans>
              </DialogTitle>
              <div className="flex items-center gap-2">
                <span className="text-foreground text-body-lg font-bold">{market.displayName}</span>
                <span
                  className={cn(
                    "text-label font-bold",
                    position.isLong ? "text-long" : "text-short",
                  )}
                >
                  {position.isLong ? (
                    <Trans context="position-side">LONG</Trans>
                  ) : (
                    <Trans context="position-side">SHORT</Trans>
                  )}
                </span>
                <span className="bg-fill-2 text-muted-foreground text-caption rounded-control px-[5px] py-px font-mono font-semibold">
                  <Trans>{position.leverage}x</Trans>
                </span>
              </div>
            </DialogHeader>

            <div className="text-body-lg">
              <div className="mb-3 flex items-center justify-between gap-3">
                <Button
                  type="button"
                  className="rounded-container text-label h-8 px-3 font-semibold"
                  onClick={onAdd}
                  aria-label={t`Add fixed-size TP/SL`}
                >
                  <Plus className="size-3.5" />
                  <Trans>Add</Trans>
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="rounded-container text-label h-8 px-3 font-semibold"
                  disabled={orders.length === 0 || isPending}
                  onClick={onCancelAll}
                  aria-label={t`Cancel all fixed TP/SL`}
                >
                  <Trash2 className="size-3.5" />
                  <Trans>Cancel all</Trans>
                </Button>
              </div>

              {orders.length === 0 ? (
                <div className="text-muted-foreground bg-fill-2/35 rounded-container text-label px-3 py-6 text-center font-medium">
                  <Trans>No fixed-size TP/SL orders</Trans>
                </div>
              ) : (
                <div className="border-border/70 rounded-container overflow-hidden border">
                  <div className="text-muted-foreground bg-fill-2/40 text-caption grid grid-cols-[44px_1fr_1fr_1fr_76px_44px] px-3 py-2 font-semibold">
                    <span>
                      <Trans>Type</Trans>
                    </span>
                    <span>
                      <Trans context="order-quantity">Size</Trans>
                    </span>
                    <span>
                      <Trans context="trigger-condition">Trigger</Trans>
                    </span>
                    <span>
                      <Trans>Order Price</Trans>
                    </span>
                    <span>
                      <Trans>Exec</Trans>
                    </span>
                    <span />
                  </div>
                  <div>
                    {orders.map((order) => (
                      <div
                        key={order.oid}
                        className="border-border/70 text-label grid grid-cols-[44px_1fr_1fr_1fr_76px_44px] items-center border-t px-3 py-2"
                      >
                        <span className={cn("font-bold", kindClass(order.kind))}>
                          {kindLabel(order.kind)}
                        </span>
                        <span className="font-mono tabular-nums">{order.size}</span>
                        <span className={cn("font-mono tabular-nums", kindClass(order.kind))}>
                          {order.triggerPrice}
                        </span>
                        <span className="font-mono tabular-nums">
                          {order.orderType === "market" ? (
                            <Trans context="order-type">Market</Trans>
                          ) : (
                            (order.limitPrice ?? "—")
                          )}
                        </span>
                        <span className="text-muted-foreground font-medium">
                          {order.orderType === "market" ? (
                            <Trans context="order-type">Market</Trans>
                          ) : (
                            <Trans context="order-type">Limit</Trans>
                          )}
                        </span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="small"
                          iconOnly
                          className="text-muted-foreground hover:text-foreground rounded-control justify-self-end"
                          disabled={isPending}
                          aria-label={i18n._(
                            msg({ message: `Cancel fixed TP/SL ${ph({ orderId: order.oid })}` }),
                          )}
                          onClick={() => {
                            onCancelOrder(order.oid);
                          }}
                        >
                          {pendingOid === order.oid ? "..." : <Trash2 className="size-3.5" />}
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </FlatDialogContent>
    </Dialog>
  );
}
