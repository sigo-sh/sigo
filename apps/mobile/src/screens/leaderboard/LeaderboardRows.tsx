// Leaderboard 的列头与卡片行（稿 screen-leaderboard.jsx）。
// 行：Rank（前三名奖牌底）· Trader / Account Value / Vol · 右侧 PNL / ROI（涨跌色）。web 六列在移动端收成卡片行
// （PRD「宽表一律卡片行」），数值格式化全走 `@sigla/leaderboard` 包根。
import { Pressable, Text, View } from "react-native";
import { msg, ph } from "@lingui/core/macro";
import { useLingui } from "@lingui/react/macro";

import type { LeaderboardOrdering, WindowedLeaderboardRow } from "@sigla/leaderboard";
import {
  formatSignedOfficialUsd,
  formatSignedRatioPercent,
  valueSignTone,
} from "@sigla/shared-kernel";

import { trendTone } from "../../platform/format/signedTone";
import { fixedColors, SignedText, SortControl } from "../../ui";

export function LeaderboardColumnHeader({
  ordering,
  sortLabel,
  onOpenSort,
  onFlipDirection,
}: {
  readonly ordering: LeaderboardOrdering;
  /** 当前排序列文案（窗口相关列已带窗口后缀）。 */
  readonly sortLabel: string;
  /** 点排序列名：开 ChoiceSheet 换列。 */
  readonly onOpenSort: () => void;
  /** 点方向箭头：同列翻转升降序（同 web 列头再点）。 */
  readonly onFlipDirection: () => void;
}) {
  const { t } = useLingui();
  return (
    <View className="flex-row items-center gap-2.5 px-1 pb-1.5">
      <Text className="w-7 text-label font-medium text-muted-foreground">{t`Rank`}</Text>
      <Text
        numberOfLines={1}
        className="min-w-0 flex-1 text-label font-medium text-muted-foreground"
      >
        {t`Trader · Account Value`}
      </Text>
      <SortControl
        testID="leaderboard-sort"
        label={sortLabel}
        direction={ordering.direction}
        onPressLabel={onOpenSort}
        onToggleDirection={onFlipDirection}
      />
    </View>
  );
}

export function LeaderboardRankBadge({ rank }: { readonly rank: number }) {
  const fill = fixedColors.medal.fills[rank];
  if (fill === undefined) {
    return <Text className="font-mono text-body font-semibold text-foreground">{rank}</Text>;
  }
  return (
    <View
      className="h-6 w-6 items-center justify-center rounded-sm"
      style={{ backgroundColor: fill }}
    >
      <Text className="font-mono-bold text-label" style={{ color: fixedColors.medal.text }}>
        {rank}
      </Text>
    </View>
  );
}

export function LeaderboardTraderRow({
  item,
  first,
  onPress,
}: {
  readonly item: WindowedLeaderboardRow;
  readonly first: boolean;
  readonly onPress: () => void;
}) {
  const { i18n } = useLingui();
  const { rank, row, performance } = item;
  return (
    <Pressable
      testID={`leaderboard-row-${row.address}`}
      accessibilityRole="link"
      accessibilityLabel={i18n._(
        msg({ message: `Open trader ${ph({ trader: row.traderLabel })}` }),
      )}
      onPress={onPress}
      className={`flex-row items-center gap-2.5 px-1 py-[11px] ${first ? "" : "border-t border-hair"}`}
    >
      <View testID={`leaderboard-rank-${row.address}`} className="w-7 shrink-0">
        <LeaderboardRankBadge rank={rank} />
      </View>
      <View className="min-w-0 flex-1">
        <Text numberOfLines={1} className="font-mono-bold text-body text-foreground">
          {row.traderLabel}
        </Text>
        <Text numberOfLines={1} className="mt-0.5 font-mono text-label text-foreground">
          {formatSignedOfficialUsd(row.accountValue)}
        </Text>
        <Text
          testID={`leaderboard-volume-${row.address}`}
          numberOfLines={1}
          className="mt-0.5 font-mono text-caption text-muted-foreground"
        >
          {i18n._(
            msg({ message: `Vol ${ph({ volume: formatSignedOfficialUsd(performance.volume) })}` }),
          )}
        </Text>
      </View>
      <View className="max-w-[48%] shrink-0 items-end">
        {/* 稿 `tone`：正涨色、负跌色、零中性。 */}
        <SignedText
          testID={`leaderboard-pnl-${row.address}`}
          numberOfLines={1}
          mono
          tone={trendTone(valueSignTone(performance.pnl))}
          text={formatSignedOfficialUsd(performance.pnl)}
        />
        <SignedText
          testID={`leaderboard-roi-${row.address}`}
          numberOfLines={1}
          size="sm"
          mono
          weight="regular"
          tone={trendTone(valueSignTone(performance.roi))}
          text={formatSignedRatioPercent(performance.roi)}
          className="mt-0.5"
        />
      </View>
    </Pressable>
  );
}
