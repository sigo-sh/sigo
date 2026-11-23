// `hl.markets` / `hl.market` 卡（SIGLA-1822，`hl__get_markets` / `hl__get_market`）：perp / spot 市场条目，点按经
// `botCardHref` 进看图面（spot 用 HL universe name `@N`，交易定位串语法认它）。数字照抄 tool 结果的十进制串，不在壳里重排
// 精度；spot / testnet 进标题标签。版式是聊天资产卡（`ChatAssetCard`），排在 bot 气泡外全宽。**不含任何下单动作**。
import { View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { HlCardMarket, HlMarketCard, HlMarketsCard } from "@sigla/trade-execution";
import { hlCardMarketLabel } from "@sigla/trade-execution/shell";

import { ChatAssetCard } from "../../../../../ui";
import { threadCardKey } from "../../threadCards";
import { botCardHref } from "../botCardHref";
import { useOpenBotCard } from "../useOpenBotCard";
import { signedFigure } from "./signedFigure";

interface MarketRowProps {
  readonly market: HlCardMarket;
  readonly marketType: HlMarketsCard["marketType"];
  readonly network: HlMarketsCard["network"];
  readonly subtitle: string;
  readonly testID: string;
}

function BotHlMarketRow({ market, marketType, network, subtitle, testID }: MarketRowProps) {
  const { t } = useLingui();
  const openCard = useOpenBotCard();
  const route = botCardHref({ kind: "market", coin: market.coin });
  const title = [
    hlCardMarketLabel(market),
    marketType === "spot" ? t`Spot` : null,
    network === "testnet" ? t`Testnet` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  return (
    <ChatAssetCard
      testID={testID}
      sym={market.base ?? market.coin}
      title={title}
      subtitle={subtitle}
      {...(market.change24hPct === null ? {} : { value: signedFigure(market.change24hPct, "%") })}
      {...(route === null
        ? {}
        : { onPress: () => openCard(route), accessibilityHint: t`Opens in Sigla` })}
    />
  );
}

export function BotHlMarketsCard({ card }: { card: HlMarketsCard }) {
  return (
    <View className="gap-1.5" testID={`bot-card-${threadCardKey(card)}`}>
      {card.markets.map((market) => (
        <BotHlMarketRow
          key={market.coin}
          market={market}
          marketType={card.marketType}
          network={card.network}
          subtitle={market.markPx}
          testID={`bot-card-hl.markets-row:${market.coin}`}
        />
      ))}
    </View>
  );
}

export function BotHlMarketCard({ card }: { card: HlMarketCard }) {
  const { t } = useLingui();
  const subtitle = [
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
      subtitle={subtitle}
      testID={`bot-card-${threadCardKey(card)}`}
    />
  );
}
