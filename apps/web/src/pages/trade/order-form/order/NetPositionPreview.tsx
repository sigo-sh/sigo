import { Trans } from "@lingui/react/macro";

import { useOrderTicketSelection, type PerpMarket } from "@sigla/perps";
import { useOrderEntryMode } from "@sigla/trade-settings";

import { usePerpsOrderTicketContext } from "../../PerpsOrderTicketContext";

/** 两侧结果只消费同一 ticket 的投影；Buy 的净仓方向也可能仍是 Short。 */
export function NetPositionPreview({ market }: { readonly market: PerpMarket }) {
  const { ticket } = usePerpsOrderTicketContext();
  const side = useOrderTicketSelection(ticket, (view) => view.fields.side);
  const buy = useOrderTicketSelection(ticket, (view) => view.buy.footer.netPosition);
  const sell = useOrderTicketSelection(ticket, (view) => view.sell.footer.netPosition);
  const mode = useOrderEntryMode();
  const sides = mode === "dual-submit" ? (["buy", "sell"] as const) : [side];
  const previews = { buy, sell };

  return (
    <div className="flex flex-col gap-1 font-normal" data-testid="order-net-position">
      <span className="text-muted-foreground">
        {buy.timing === "allFills" ? (
          <Trans>Net position after all fills</Trans>
        ) : buy.timing === "trigger" ? (
          <Trans>Net position after trigger</Trans>
        ) : (
          <Trans>Net position after fill</Trans>
        )}
      </span>
      {sides.map((orderSide) => {
        const { result } = previews[orderSide];
        const direction = result.kind === "value" ? result.value.direction : null;
        const tone =
          direction === "long"
            ? "text-long"
            : direction === "short"
              ? "text-short"
              : "text-foreground";
        return (
          <div key={orderSide} className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">
              {orderSide === "buy" ? <Trans>Buy</Trans> : <Trans>Sell</Trans>}
            </span>
            <span className={tone} data-testid={`order-net-position-${orderSide}`}>
              {result.kind === "value" ? (
                <>
                  {market.formatSizeFormatted(result.value.absSize)} {market.coin}{" "}
                  {direction === "long" ? (
                    <Trans>Long</Trans>
                  ) : direction === "short" ? (
                    <Trans>Short</Trans>
                  ) : (
                    <Trans>Flat</Trans>
                  )}
                </>
              ) : (
                "—"
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
