// `hl.traders` 卡（SIGLA-2109，`hl__get_leaderboard`）：按窗口 + 指标排出的交易员榜单，逐行点进交易员页、底部进 Leaderboard。
// 数字照抄 tool 结果的十进制串；榜单名 / 用户名是第三方文本，wire 上带 untrusted 包装，显示前剥掉标记（`stripTrustMarkers`）。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";
import { useRouter } from "expo-router";

import { stripTrustMarkers } from "@sigla/agent-tooling";
import { getLeaderboardWindowLabel } from "@sigla/leaderboard/shell";
import {
  formatSignedOfficialUsd,
  formatSignedRatioPercent,
  safeBN,
  valueSignTone,
  type Address,
} from "@sigla/shared-kernel";
import type { HlTradersCard, HlTradersCardRow } from "@sigla/trade-execution";
import { shortTraderAddress } from "@sigla/users/shell";

import { trendTone } from "../../../../../platform/format/signedTone";
import { useOpenTrader } from "../../../../../platform/navigation/useOpenTrader";
import { useThemeColors } from "../../../../../platform/theme/useThemeColors";
import { Blockie, Icon, SignedText } from "../../../../../ui";
import { UserAvatar } from "../../../../users/UserAvatar";
import { threadCardKey } from "../../threadCards";

function BotHlTraderRow({
  row,
  metric,
}: {
  row: HlTradersCardRow;
  metric: HlTradersCard["metric"];
}) {
  const { t, i18n } = useLingui();
  const shortAddress = shortTraderAddress(row.address);
  const openTrader = useOpenTrader();
  const leaderboardName = stripName(row.leaderboardName);
  const name =
    row.user === null
      ? (leaderboardName ?? shortAddress)
      : (stripName(row.user.displayName) ?? stripName(row.user.username) ?? shortAddress);
  const subline =
    row.user === null
      ? leaderboardName === null
        ? t`Not on Sigla`
        : `${shortAddress} · ${t`Not on Sigla`}`
      : `@${stripName(row.user.username)} · ${shortAddress}`;
  const pnl = safeBN(row.pnlUsd);
  const roi = safeBN(row.roiPct);
  const volume = safeBN(row.volumeUsd);
  // 主数值 = 当前排序指标（与标题一致）；副行固定给另一项涨跌指标，不把「按成交量排」的卡印成 PnL。
  const primary =
    metric === "roi"
      ? { text: formatSignedRatioPercent(roi), tone: trendTone(valueSignTone(roi)) }
      : metric === "volume"
        ? { text: formatSignedOfficialUsd(volume), tone: "neutral" as const }
        : { text: formatSignedOfficialUsd(pnl), tone: trendTone(valueSignTone(pnl)) };
  const secondary =
    metric === "roi"
      ? `PnL ${formatSignedOfficialUsd(pnl)}`
      : `ROI ${formatSignedRatioPercent(roi)}`;
  return (
    <Pressable
      testID={`bot-card-hl.traders-row:${row.address}`}
      accessibilityRole="link"
      accessibilityLabel={i18n._(msg({ message: `Open trader ${ph({ trader: name })}` }))}
      onPress={() => openTrader({ address: row.address as Address })}
      className="flex-row items-center gap-[10px] border-t border-hair py-[10px] active:bg-fill-2"
    >
      <Text className="w-[18px] font-mono text-caption font-semibold text-text-3">{row.rank}</Text>
      {row.user === null ? (
        <Blockie address={row.address} size={32} />
      ) : (
        <UserAvatar avatar={row.user.avatar} size={32} />
      )}
      <View className="min-w-0 flex-1 gap-[2px]">
        <Text numberOfLines={1} className="text-body font-bold text-foreground">
          {name}
        </Text>
        <Text numberOfLines={1} className="text-caption text-muted-foreground">
          {subline}
        </Text>
      </View>
      <View className="shrink-0 items-end">
        <SignedText text={primary.text} tone={primary.tone} size="sm" mono numberOfLines={1} />
        <Text numberOfLines={1} className="mt-[2px] font-mono text-caption text-muted-foreground">
          {secondary}
        </Text>
      </View>
    </Pressable>
  );
}

export function BotHlTradersCard({ card }: { card: HlTradersCard }) {
  const { t } = useLingui();
  const router = useRouter();
  const colors = useThemeColors();
  const windowLabel = getLeaderboardWindowLabel(card.window);
  const metric = card.metric === "pnl" ? "PnL" : card.metric === "roi" ? "ROI" : t`Volume`;
  return (
    <View className="gap-0" testID={`bot-card-${threadCardKey(card)}`}>
      <View className="rounded-card bg-card px-[14px] pb-[10px] pt-[14px]">
        <View className="flex-row items-center justify-between pb-[10px]">
          <Text className="text-caption text-text-3">
            {t`Top traders`}
            {` · ${windowLabel} ${metric}`}
          </Text>
          <Text className="text-caption text-text-3">{t`Leaderboard`}</Text>
        </View>
        {card.rows.map((row) => (
          <BotHlTraderRow key={row.address} row={row} metric={card.metric} />
        ))}
        <Pressable
          testID="bot-card-hl.traders-all"
          accessibilityRole="link"
          accessibilityLabel={t`See full leaderboard`}
          onPress={() => router.push("/leaderboard")}
          className="flex-row items-center justify-center gap-1 border-t border-hair pt-[10px] active:opacity-70"
        >
          <Text className="text-body font-semibold text-primary">{t`See full leaderboard`}</Text>
          <Icon name="chevron-forward" size={14} color={colors.primary} />
        </Pressable>
      </View>
    </View>
  );
}

/** 卡片展示值：剥掉 untrusted 标记；空串按缺省（不显示空白名）。 */
function stripName(value: string | null): string | null {
  if (value === null) return null;
  const text = stripTrustMarkers(value).trim();
  return text === "" ? null : text;
}
