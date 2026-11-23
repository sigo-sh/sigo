// `hl.account` 卡（SIGLA-1821，`hl__get_account`）：账户摘要（权益 / 可提 / 未实现盈亏）+ 逐仓位行（点进交易面持仓）。
// 数字照抄 tool 结果的十进制串，不在壳里重排精度；testnet 结果带标签，免得把测试网余额当真钱。版式同聊天资产卡
//（`ChatAssetCard`，SIGLA-1673），排在 bot 气泡外全宽。**不含任何下单动作**。
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";

import type { HlAccountCard, HlAccountCardPosition } from "@sigla/trade-execution";

import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { ChatAssetCard, Icon, SignedText } from "../../../../../ui";
import { threadCardKey } from "../../threadCards";
import { botCardHref } from "../botCardHref";
import { useOpenBotCard } from "../useOpenBotCard";
import { signedFigure } from "./signedFigure";

/** 一行仓位：未实现盈亏 / ROE 读不到时不显示数值（不补值）。 */
function BotHlPositionRow({ position }: { position: HlAccountCardPosition }) {
  const { t } = useLingui();
  const openCard = useOpenBotCard();
  const route = botCardHref({ kind: "position", coin: position.coin });
  const { size } = position;
  return (
    <ChatAssetCard
      testID={`bot-card-hl.account-position:${position.coin}`}
      sym={position.coin}
      title={`${position.coin} · ${position.side === "long" ? t`Long` : t`Short`}`}
      subtitle={<Trans>Size {size}</Trans>}
      {...(position.unrealizedPnlUsd === null
        ? {}
        : {
            value: signedFigure(
              position.unrealizedPnlUsd,
              position.roePct === null ? " USD" : ` USD (${position.roePct}%)`,
            ),
          })}
      {...(route === null
        ? {}
        : { onPress: () => openCard(route), accessibilityHint: t`Opens in Sigla` })}
    />
  );
}

export function BotHlAccountCard({ card }: { card: HlAccountCard }) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const { withdrawableUsd } = card;
  const equity = card.equityUsd ?? "—";
  const pnl = card.unrealizedPnlUsd === null ? null : signedFigure(card.unrealizedPnlUsd, " USD");
  return (
    <View className="gap-1.5" testID={`bot-card-${threadCardKey(card)}`}>
      <View className="flex-row items-center gap-[10px] rounded-card bg-card px-[14px] py-[12px]">
        <Icon name="wallet-outline" size={18} color={colors.text3} />
        <View className="min-w-0 flex-1">
          <View className="flex-row items-center gap-1.5">
            <Text className="text-body font-bold text-foreground" numberOfLines={1}>
              {t`Hyperliquid account`}
            </Text>
            {card.network === "testnet" && (
              <Text className="text-caption text-text-3">{t`Testnet`}</Text>
            )}
          </View>
          <Text className="text-label text-text-3" numberOfLines={1}>
            <Trans>
              Equity {equity} USD · Withdrawable {withdrawableUsd} USD
            </Trans>
          </Text>
        </View>
        {pnl !== null && (
          <SignedText tone={pnl.tone} text={pnl.text} mono weight="semibold" numberOfLines={1} />
        )}
      </View>
      {card.positions.map((position) => (
        <BotHlPositionRow key={position.coin} position={position} />
      ))}
    </View>
  );
}
