// `hl.orders` / `hl.fills` 卡（SIGLA-1823，`hl__get_orders` / `hl__get_trade_history`）：挂单 / 历史单 / 运行中 TWAP 与按币
// 复盘，逐行点按经 `botCardHref` 进看图面（spot 用 HL universe name `@N`）。数字照抄 tool 结果的十进制串，不在壳里重排精度；
// 订单状态是 HL 原值（`open` 不显示）；spot / testnet 进标题标签。版式是聊天资产卡（`ChatAssetCard`）。**不含任何下单 / 撤单动作**。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { HlCardOrder, HlFillsCard, HlOrdersCard } from "@sigla/trade-execution";
import { hlCardMarketLabel } from "@sigla/trade-execution/shell";

import { ChatAssetCard } from "../../../../../ui";
import { threadCardKey } from "../../threadCards";
import { botCardHref } from "../botCardHref";
import { useOpenBotCard } from "../useOpenBotCard";
import { signedFigure, type SignedFigure } from "./signedFigure";

interface RowProps {
  readonly coin: string;
  readonly sym: string;
  readonly title: string;
  readonly subtitle: string;
  readonly value?: SignedFigure;
  readonly testID: string;
}

function BotHlRow({ coin, sym, title, subtitle, value, testID }: RowProps) {
  const { t } = useLingui();
  const openCard = useOpenBotCard();
  const route = botCardHref({ kind: "market", coin });
  return (
    <ChatAssetCard
      testID={testID}
      sym={sym}
      title={title}
      subtitle={subtitle}
      {...(value === undefined ? {} : { value })}
      {...(route === null
        ? {}
        : { onPress: () => openCard(route), accessibilityHint: t`Opens in Sigla` })}
    />
  );
}

/** 标题：市场名 + 各段，spot / testnet 进标签段。 */
function useTitle(network: HlOrdersCard["network"]) {
  const { t } = useLingui();
  return (marketType: HlCardOrder["marketType"], parts: readonly string[]) =>
    [...parts, marketType === "spot" ? t`Spot` : null, network === "testnet" ? t`Testnet` : null]
      .filter((part) => part !== null)
      .join(" · ");
}

export function BotHlOrdersCard({ card }: { card: HlOrdersCard }) {
  const { t } = useLingui();
  const titleOf = useTitle(card.network);
  const sideLabel = (side: HlCardOrder["side"]) => (side === "buy" ? t`Buy` : t`Sell`);
  const hidden = card.totalOrders - card.orders.length;
  if (card.orders.length === 0 && card.twaps.length === 0) return null;
  return (
    <View className="gap-1.5" testID={`bot-card-${threadCardKey(card)}`}>
      {card.twaps.map((twap) => (
        <BotHlRow
          key={`twap:${String(twap.twapId)}`}
          coin={twap.coin}
          sym={twap.base ?? twap.coin}
          title={titleOf(twap.marketType, [hlCardMarketLabel(twap), t`TWAP`, sideLabel(twap.side)])}
          subtitle={`${twap.executedSize} / ${twap.size} · ${String(twap.minutes)}m`}
          testID={`bot-card-hl.orders-twap:${String(twap.twapId)}`}
        />
      ))}
      {card.orders.map((order) => (
        <BotHlRow
          key={order.oid}
          coin={order.coin}
          sym={order.base ?? order.coin}
          title={titleOf(order.marketType, [
            hlCardMarketLabel(order),
            sideLabel(order.side),
            order.orderType,
          ])}
          subtitle={[`${order.size} @ ${order.px}`, order.status === "open" ? null : order.status]
            .filter((part) => part !== null)
            .join(" · ")}
          testID={`bot-card-hl.orders-row:${String(order.oid)}`}
        />
      ))}
      {hidden > 0 && (
        <Text className="text-label text-text-3 px-3">
          <Trans>{hidden} more</Trans>
        </Text>
      )}
    </View>
  );
}

export function BotHlFillsCard({ card }: { card: HlFillsCard }) {
  const { t } = useLingui();
  const titleOf = useTitle(card.network);
  if (card.perp.length === 0 && card.spot.length === 0) return null;
  return (
    <View className="gap-1.5" testID={`bot-card-${threadCardKey(card)}`}>
      {card.perp.map((row) => (
        <BotHlRow
          key={`perp:${row.coin}`}
          coin={row.coin}
          sym={row.coin}
          title={titleOf("perp", [row.coin])}
          subtitle={`${t`Volume`} ${row.volumeUsd} USD`}
          value={signedFigure(row.netPnlUsd, " USD")}
          testID={`bot-card-hl.fills-perp:${row.coin}`}
        />
      ))}
      {card.spot.map((row) => (
        <BotHlRow
          key={`spot:${row.coin}`}
          coin={row.coin}
          sym={row.base ?? row.coin}
          title={titleOf("spot", [hlCardMarketLabel(row)])}
          subtitle={`${t`Volume`} ${row.volume}${row.quote === null ? "" : ` ${row.quote}`}`}
          testID={`bot-card-hl.fills-spot:${row.coin}`}
        />
      ))}
    </View>
  );
}
