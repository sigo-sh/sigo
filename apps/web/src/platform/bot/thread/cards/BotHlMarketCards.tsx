// `hl.markets` / `hl.market` 卡（SIGLA-1822，`hl__get_markets` / `hl__get_market`）：perp / spot 市场条目，点进 web 交易页
//（spot 用 HL universe name `@N`，交易定位串语法认它）。数字照抄 tool 结果的十进制串，不在壳里重排精度；spot / testnet
// 带标签。**不含任何下单动作**。
import { useLingui } from "@lingui/react/macro";
import { Link, useParams } from "@tanstack/react-router";

import type { HlCardMarket, HlMarketCard, HlMarketsCard } from "@sigla/trade-execution";
import { hlCardMarketLabel } from "@sigla/trade-execution/shell";
import { cn } from "@sigla/uikit";

import { tradeLink } from "@/platform/routing/appEntry";

import { threadCardKey } from "../threadCards";
import { CardBadge } from "./CardBadge";
import { signedFigure } from "./signedFigure";
import { tradableCoin } from "./tradableCoin";

interface MarketRowProps {
  readonly market: HlCardMarket;
  readonly marketType: HlMarketsCard["marketType"];
  readonly network: HlMarketsCard["network"];
  readonly detail: string;
  readonly testId: string;
}

function BotHlMarketRow({ market, marketType, network, detail, testId }: MarketRowProps) {
  const { t } = useLingui();
  const { locale } = useParams({ from: "/$locale" });
  const target = tradableCoin(market.coin);
  const signed = market.change24hPct === null ? null : signedFigure(market.change24hPct, "%");
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="text-body flex items-center gap-1.5 leading-5 font-medium">
          <span className="truncate">{hlCardMarketLabel(market)}</span>
          {marketType === "spot" && <CardBadge>{t`Spot`}</CardBadge>}
          {network === "testnet" && <CardBadge>{t`Testnet`}</CardBadge>}
        </span>
        <span className="text-muted-foreground text-label block truncate leading-4">{detail}</span>
      </span>
      {signed !== null && (
        <span className={cn("text-body shrink-0 font-mono", signed.className)}>{signed.text}</span>
      )}
    </>
  );
  const className = "bg-fill-2 flex items-center gap-3 rounded-container px-3 py-2.5";
  return target === null ? (
    <div data-testid={testId} className={className}>
      {body}
    </div>
  ) : (
    <Link
      {...tradeLink(locale, target)}
      data-testid={testId}
      className={cn(className, "hover:bg-fill transition-colors")}
    >
      {body}
    </Link>
  );
}

export function BotHlMarketsCard({ card }: { card: HlMarketsCard }) {
  return (
    <div className="flex flex-col gap-1.5" data-testid={`bot-card-${threadCardKey(card)}`}>
      {card.markets.map((market) => (
        <BotHlMarketRow
          key={market.coin}
          market={market}
          marketType={card.marketType}
          network={card.network}
          detail={market.markPx}
          testId={`bot-card-hl.markets-row:${market.coin}`}
        />
      ))}
    </div>
  );
}

export function BotHlMarketCard({ card }: { card: HlMarketCard }) {
  const { t } = useLingui();
  const detail = [
    card.markPx,
    card.fundingHourlyPct === null ? null : `${t`Funding`} ${card.fundingHourlyPct}%`,
    card.spreadPct === null ? null : `${t`Spread`} ${card.spreadPct}%`,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <BotHlMarketRow
      market={card}
      marketType={card.marketType}
      network={card.network}
      detail={detail}
      testId={`bot-card-${threadCardKey(card)}`}
    />
  );
}
