// `hl.candles` / `hl.performance` 卡（SIGLA-1824，`hl__get_candles` / `hl__get_portfolio_performance`）：K 线走势（收盘价迷你线 +
// 区间涨跌 / 高低，点按进看图面）与账户表现（区间盈亏 / 最大回撤 / 成交额，点按进 Portfolio）。数字照抄 tool 结果的十进制串，
// 不在壳里重排精度；spot / testnet 进标题标签。版式同聊天资产卡（`ChatAssetCard`），排在 bot 气泡外全宽。**不含任何下单动作**。
import { Trans, useLingui } from "@lingui/react/macro";

import type { HlCandlesCard, HlPerformanceCard } from "@sigla/trade-execution";
import { hlCardMarketLabel } from "@sigla/trade-execution/shell";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { ChatAssetCard, Icon, Sparkline } from "../../../../../ui";
import { threadCardKey } from "../../threadCards";
import { botCardHref } from "../botCardHref";
import { useOpenBotCard } from "../useOpenBotCard";
import { signedFigure } from "./signedFigure";

/** 收盘价串 → 喂图的数值（渲染几何，非金融算术；同 `VaultRows` 的 `toSeries`）。 */
function toSeries(closes: readonly string[]): number[] {
  return closes.map(Number);
}

export function BotHlCandlesCard({ card }: { card: HlCandlesCard }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const openCard = useOpenBotCard();
  const route = botCardHref({ kind: "market", coin: card.coin });
  const signed = card.periodChangePct === null ? null : signedFigure(card.periodChangePct, "%");
  const title = [
    `${hlCardMarketLabel(card)} · ${card.interval}`,
    card.marketType === "spot" ? t`Spot` : null,
    card.network === "testnet" ? t`Testnet` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const { periodHighPx: high, periodLowPx: low } = card;
  // 高低同源于区间摘要：要么都有、要么都没有（无 K 线）。
  const subtitle =
    high === null || low === null ? null : (
      <Trans>
        High {high} · Low {low}
      </Trans>
    );
  return (
    <ChatAssetCard
      testID={`bot-card-${threadCardKey(card)}`}
      sym={card.base ?? card.coin}
      title={title}
      subtitle={subtitle}
      {...(card.closes.length < 2
        ? {}
        : {
            chart: (
              <Sparkline
                values={toSeries(card.closes)}
                color={
                  signed?.tone === "long"
                    ? colors.long
                    : signed?.tone === "short"
                      ? colors.short
                      : colors.text3
                }
                width={56}
                height={26}
              />
            ),
          })}
      {...(signed === null ? {} : { value: signed })}
      {...(route === null
        ? {}
        : { onPress: () => openCard(route), accessibilityHint: t`Opens in Sigla` })}
    />
  );
}

export function BotHlPerformanceCard({ card }: { card: HlPerformanceCard }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const openCard = useOpenBotCard();
  const route = botCardHref({ kind: "portfolio" });
  const rangeLabel = {
    day: t`24H`,
    week: t`7D`,
    month: t`30D`,
    allTime: t`All-time`,
  }[card.range];
  const title = [
    `${t`Portfolio performance`} · ${rangeLabel}`,
    card.network === "testnet" ? t`Testnet` : null,
  ]
    .filter((part) => part !== null)
    .join(" · ");
  const { accountValueUsd, maxDrawdownPct, volumeUsd } = card;
  return (
    <ChatAssetCard
      testID={`bot-card-${threadCardKey(card)}`}
      leading={<Icon name="trending-up-outline" size={18} color={colors.text3} />}
      title={title}
      subtitle={
        <Trans>
          Value {accountValueUsd} USD · Max drawdown {maxDrawdownPct}% · Volume {volumeUsd} USD
        </Trans>
      }
      value={signedFigure(
        card.pnlUsd,
        card.pnlChangePct === null ? " USD" : ` USD (${card.pnlChangePct}%)`,
      )}
      {...(route === null
        ? {}
        : { onPress: () => openCard(route), accessibilityHint: t`Opens in Sigla` })}
    />
  );
}
