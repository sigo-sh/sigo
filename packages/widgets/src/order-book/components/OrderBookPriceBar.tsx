import type { JSX } from "react";
import { Trans } from "@lingui/react/macro";
import type BigNumber from "bignumber.js";

import { formatPercent, withThousands } from "@sigla/shared-kernel";

import { ORDER_BOOK_ITEM_HEIGHT } from "../orderBookLayout";

export interface OrderBookPriceBarProps {
  readonly formatOfficialPrice: (px: string) => string;
  readonly formatSpread?: ((value: BigNumber) => string) | undefined;
  readonly spread: BigNumber | null;
  readonly spreadPct: BigNumber | null;
  readonly itemHeight?: number | undefined;
}

export function OrderBookPriceBar({
  formatOfficialPrice,
  formatSpread,
  spread,
  spreadPct,
  itemHeight = ORDER_BOOK_ITEM_HEIGHT,
}: OrderBookPriceBarProps): JSX.Element {
  return (
    <div
      className="bg-fill-2 text-label flex shrink-0 items-center justify-center gap-8 px-3 font-mono tabular-nums"
      data-testid="order-book-price-bar"
      style={{ height: `${itemHeight}px` }}
    >
      <SpreadMode
        formatOfficialPrice={formatOfficialPrice}
        formatSpread={formatSpread}
        spread={spread}
        spreadPct={spreadPct}
      />
    </div>
  );
}

function SpreadMode({
  formatOfficialPrice,
  formatSpread,
  spread,
  spreadPct,
}: {
  formatOfficialPrice: (px: string) => string;
  formatSpread?: ((value: BigNumber) => string) | undefined;
  spread: BigNumber | null;
  spreadPct: BigNumber | null;
}): JSX.Element {
  if (spread === null || spreadPct === null) {
    return (
      <span className="text-muted-foreground" data-testid="price-bar-spread">
        <Trans>Spread —</Trans>
      </span>
    );
  }
  return (
    <>
      <span className="text-foreground" data-testid="price-bar-label">
        <Trans>Spread</Trans>
      </span>
      <span className="text-foreground" data-testid="price-bar-value">
        {formatSpread ? formatSpread(spread) : formatOfficialPrice(spread.toFixed())}
      </span>
      <span className="text-muted-foreground" data-testid="price-bar-percentage">
        {withThousands(formatPercent(spreadPct, 3))}%
      </span>
    </>
  );
}
