import type { PerpMarket } from "@sigla/perps";
import { perpHeaderName } from "@sigla/perps/shell";

import { DexBadge } from "../DexBadge";
import { usePerpsOrderBookQuote } from "../usePerpsOrderBookQuote";

/** 头部展示与 canonical coin 分开；复用已有盘口的抵押币解析链。 */
export function PerpMarketHeaderName({
  market,
  coin,
  className,
}: {
  readonly market: PerpMarket | undefined;
  readonly coin: string | null;
  readonly className: string;
}) {
  const { quoteCoin } = usePerpsOrderBookQuote(market);
  const name = market?.headerName(quoteCoin) ?? (coin ? perpHeaderName(coin, undefined) : "—");
  return (
    <>
      <span data-testid="market-display-name" className={className}>
        {name}
      </span>
      {market?.perpDex ? <DexBadge dex={market.perpDex} testId="market-dex-badge" /> : null}
    </>
  );
}
