// 搜索空态的两块交易员发现件（SIGLA-2105）：Traders 头像条 + Top traders · 30D 行。
// 只认 props、不读数据：成员由 `useMarketSearch` 算好，点击交给挂载方（搜索 tab）。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import { ratioToPercent, safeBN, valueSignTone } from "@sigla/shared-kernel";
import type { TraderRecommendationRow, TraderStripEntry } from "@sigla/users";
import { shortTraderAddress, traderAvatarOf } from "@sigla/users/shell";

import { UserAvatar } from "../../screens/users/UserAvatar";
import { Blockie, FlashList, Icon, SignedText } from "../../ui";
import { compactUsd } from "../format/compactUsd";
import { formatSignedPct } from "../format/signedPct";
import { trendTone } from "../format/signedTone";
import { useThemeColors } from "../theme/useThemeColors";

/** 稿：收藏交易员（★）/ 关注 / 最近看过的头像条，横向滚动，单格 72 × 52 圆头像 + 12px 名称。 */
export function TraderStrip({
  rows,
  onSelect,
}: {
  readonly rows: readonly TraderStripEntry[];
  readonly onSelect: (entry: TraderStripEntry) => void;
}) {
  const { i18n } = useLingui();
  const colors = useThemeColors();
  return (
    // 收藏 + 关注 + 最近看过没有上限（关注可上百），横排也走虚拟化单门（ADR-0124）。
    <FlashList
      testID="market-search-traders-strip"
      horizontal
      data={rows}
      keyExtractor={(entry) => entry.key}
      showsHorizontalScrollIndicator={false}
      contentContainerClassName="px-gutter pb-[6px] pt-[4px]"
      ItemSeparatorComponent={TraderStripGap}
      renderItem={({ item: entry }) => (
        <Pressable
          testID={`market-search-trader-strip-${entry.key}`}
          accessibilityRole="link"
          accessibilityLabel={i18n._(
            msg({ message: `Open trader ${ph({ trader: entry.label })}` }),
          )}
          onPress={() => onSelect(entry)}
          className="w-[72px] items-center gap-[6px]"
        >
          <View className="relative">
            {/* 匿名地址没有 Sigla 头像：用地址 → 确定性 identicon（与账户 chip 同一套），不是默认剪影。 */}
            {entry.userId === null && entry.address !== null ? (
              <Blockie address={entry.address} size={52} />
            ) : (
              <UserAvatar
                avatar={entry.avatar}
                size={52}
                testID="market-search-trader-strip-avatar"
              />
            )}
            {entry.watched && (
              <View
                testID="market-search-trader-strip-star"
                className="absolute -right-[2px] -bottom-[2px] h-[18px] w-[18px] items-center justify-center rounded-full bg-background"
              >
                <Icon name="star" size={12} color={colors.warning} />
              </View>
            )}
          </View>
          <Text numberOfLines={1} className="max-w-[72px] text-label font-semibold text-foreground">
            {entry.label}
          </Text>
        </Pressable>
      )}
    />
  );
}

// FlashList 的 contentContainer 不吃 gap：格间 8px 用分隔件补。
function TraderStripGap() {
  return <View className="w-[8px]" />;
}

/** 稿：Top traders · 30D 行 —— 名称 / 身份副行，右侧 30D PnL + ROI。 */
export function TopTraderRow({
  row,
  onPress,
}: {
  readonly row: TraderRecommendationRow;
  readonly onPress: (row: TraderRecommendationRow) => void;
}) {
  const { t, i18n } = useLingui();
  const shortAddress = shortTraderAddress(row.address);
  const avatar = traderAvatarOf(row.user?.avatar);
  const name =
    row.user === null
      ? (row.leaderboardName ?? shortAddress)
      : (row.user.displayName ?? row.user.username);
  const subline =
    row.user === null
      ? `${shortAddress} · ${t`Not on Sigla`}`
      : `@${row.user.username} · ${shortAddress}`;
  const pnl = safeBN(row.monthPnl);
  const roi = safeBN(row.monthRoi);
  // 稿：推荐行用紧凑金额（`+$4.20M`），不是 Leaderboard 的完整金额；格式化仍只走 `platform/format/`。
  const pnlText = pnl.isPositive() ? `+${compactUsd(pnl)}` : compactUsd(pnl);
  return (
    <Pressable
      testID={`market-search-top-trader-${row.address}`}
      accessibilityRole="link"
      accessibilityLabel={i18n._(msg({ message: `Open trader ${ph({ trader: name })}` }))}
      onPress={() => onPress(row)}
      className="flex-row items-center gap-[12px] border-b border-hair px-gutter py-[10px] active:bg-fill-2"
    >
      <UserAvatar avatar={avatar} size={32} testID="market-search-top-trader-avatar" />
      <View className="min-w-0 flex-1 gap-[2px]">
        <Text numberOfLines={1} className="text-title font-bold text-foreground">
          {name}
        </Text>
        <Text numberOfLines={1} className="text-caption text-muted-foreground">
          {subline}
        </Text>
      </View>
      <View className="shrink-0 items-end">
        <SignedText
          testID="market-search-top-trader-pnl"
          text={pnlText}
          tone={trendTone(valueSignTone(pnl))}
          size="sm"
          mono
          numberOfLines={1}
        />
        <Text numberOfLines={1} className="mt-[2px] text-caption text-muted-foreground">
          {i18n._(msg({ message: `ROI ${ph({ roi: formatSignedPct(ratioToPercent(roi)) })}` }))}
        </Text>
      </View>
    </Pressable>
  );
}
