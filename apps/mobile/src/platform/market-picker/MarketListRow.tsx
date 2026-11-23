// mobile 市场列表的两行式行（spec §6，形态照 market-picker.jsx）：左上名称（计价段弱化）+ 徽章，左下成交额
// （混排视图再跟归属说明）；右上价格（Outcome 显示概率），右下 24h 涨跌。收藏星常驻行首，三类市场都能收藏（spec §7）。
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import { useMarketMid } from "@sigla/perps";
import type { MarketDataDemand } from "@sigla/shared-kernel";

import { Icon, Skeleton, SkeletonList, toneClass } from "../../ui";
import { trendTone } from "../format/signedTone";
import { useThemeColors } from "../theme/useThemeColors";
import { DexBadge, MarketListTag as Tag } from "./DexBadge";
import { MarketListLogo } from "./MarketListLogo";
import type { MarketListRowContext, MarketListRow as Row } from "./marketListProjection";
import { useSubTabLabel } from "./useSubTabLabel";

/** 行内徽章被长按时要讲解的对象（触屏上 hover 的等价物，spec §3）。 */
export type MarketListBadgeInfo =
  { readonly kind: "dex"; readonly dex: string } | { readonly kind: "preLaunch" };

// 四行文字的排版档：行与骨架共用同一份，骨架高度经 `matchText` 由它推导（改字号两边一起动）。
const LABEL_TEXT = "text-title font-bold";
const SECONDARY_TEXT = "font-mono text-label";
const PRICE_TEXT = "font-mono-semibold text-title";
const PRICE_TEXT_COMPACT = "font-mono-semibold text-body";
const CHANGE_TEXT = "font-mono-semibold text-label";

/** perp 行的实时价：自身订阅 coin 的 mid（虚拟列表只有可见行挂订阅），没到之前用 ctx markPx。 */
function PerpLivePrice({
  testID,
  coin,
  fallback,
  demand,
  format,
}: {
  readonly testID: string;
  readonly coin: string;
  readonly fallback: string | null;
  readonly demand: MarketDataDemand;
  readonly format: (mid: string) => string | null;
}) {
  const mid = useMarketMid(coin, demand);
  return <PriceText testID={testID} text={(mid === undefined ? null : format(mid)) ?? fallback} />;
}

function PriceText({
  testID,
  text,
  compact = false,
}: {
  readonly testID: string;
  readonly text: string | null;
  /** outcome 多结果摘要（`JAX 87% · IND 14%`）文案长，退回 body 档，免得挤掉左侧标题。 */
  readonly compact?: boolean;
}) {
  return (
    <Text
      testID={testID}
      numberOfLines={1}
      className={`text-foreground tabular-nums ${compact ? PRICE_TEXT_COMPACT : PRICE_TEXT}`}
    >
      {text ?? "—"}
    </Text>
  );
}

/** 混排视图副行的归属说明（稿 `TradFi · Stocks` / `Outcome · Economics`）。 */
function ContextText({ context }: { readonly context: MarketListRowContext }) {
  const { t } = useLingui();
  const labelOf = useSubTabLabel();
  const kindLabel =
    context.kind === "tradfi" ? t`TradFi` : t({ message: "Outcome", context: "market-kind" });
  const subLabel = labelOf(context.kind === "tradfi" ? context.subClass : context.category);
  return (
    <Text numberOfLines={1} className="text-muted-foreground shrink text-label font-medium">
      {`${kindLabel} · ${subLabel}`}
    </Text>
  );
}

/**
 * 行右上的价格位（列表行与统一搜索行共用）：perp 订实时 mid（只有可见行挂订阅），spot 用快照价，
 * outcome 显示领先项概率（Outcome 视图换概率摘要）。
 */
export function MarketListRowPrice({
  row,
  testID,
  demand,
  showsChanceSummary,
}: {
  readonly row: Row;
  readonly testID: string;
  readonly demand: MarketDataDemand;
  readonly showsChanceSummary: boolean;
}) {
  const { display } = row;
  if (row.kind === "outcome")
    return (
      <PriceText
        testID={testID}
        text={showsChanceSummary ? display.chanceSummaryText : display.priceText}
        compact={showsChanceSummary}
      />
    );
  if (display.logo.kind === "perp" && display.formatLivePrice !== null)
    return (
      <PerpLivePrice
        testID={testID}
        coin={display.logo.coin}
        fallback={display.priceText}
        demand={demand}
        format={display.formatLivePrice}
      />
    );
  return <PriceText testID={testID} text={display.priceText} />;
}

/** Outcome 没有资产 logo：稿里是 fill-2 圆底上一个等宽 `%`。 */
export function OutcomeMark({ size = 30 }: { readonly size?: number }) {
  return (
    <View
      style={{ width: size, height: size }}
      className="bg-fill-2 items-center justify-center rounded-full"
    >
      <Text className="text-muted-foreground font-mono-bold text-caption">%</Text>
    </View>
  );
}

export interface MarketListRowProps {
  readonly row: Row;
  readonly testIDPrefix: string;
  readonly isSelected: boolean;
  /** 混排视图（All / Favorites / 搜索）：spot 行标 `Spot`、副行带归属说明（spec §3）。 */
  readonly isMixedView: boolean;
  /** Strict 管辖的视图（All / Spot / 搜索）才标 Unverified；Crypto / TradFi / Outcome 不受 Strict 约束，不标。 */
  readonly showsUnverified: boolean;
  /** Outcome 视图右上显示概率摘要，其余视图显示领先项概率（spec §6）。 */
  readonly showsChanceSummary: boolean;
  readonly demand: MarketDataDemand;
  readonly onPress: (row: Row) => void;
  readonly onToggleFavorite: (row: Row) => void;
  readonly onBadgeInfo: (info: MarketListBadgeInfo) => void;
}

export function MarketListRow({
  row,
  testIDPrefix,
  isSelected,
  isMixedView,
  showsUnverified,
  showsChanceSummary,
  demand,
  onPress,
  onToggleFavorite,
  onBadgeInfo,
}: MarketListRowProps) {
  const { t } = useLingui();
  const colors = useThemeColors();
  const [pressed, setPressed] = useState(false);
  const { display } = row;
  const changeClass = toneClass(
    display.change === null ? "neutral" : trendTone(display.change.tone),
  );
  const dex = display.dex;

  const price = (
    <MarketListRowPrice
      row={row}
      testID={`${testIDPrefix}-price-${display.testKey}`}
      demand={demand}
      showsChanceSummary={showsChanceSummary}
    />
  );

  return (
    <View
      className={
        pressed
          ? "bg-fill-2 flex-row items-center"
          : isSelected
            ? "bg-card flex-row items-center"
            : "flex-row items-center"
      }
    >
      <Pressable
        testID={`${testIDPrefix}-favorite-${display.testKey}`}
        accessibilityRole="checkbox"
        accessibilityLabel={row.isFavorite ? t`Remove from favorites` : t`Add to favorites`}
        accessibilityState={{ checked: row.isFavorite }}
        hitSlop={8}
        onPress={() => onToggleFavorite(row)}
        className="w-10 items-center justify-center self-stretch pl-2"
      >
        <Icon
          accessible={false}
          name={row.isFavorite ? "star" : "star-outline"}
          size={17}
          color={row.isFavorite ? colors.warning : colors.text3}
        />
      </Pressable>
      <Pressable
        testID={`${testIDPrefix}-row-${display.testKey}`}
        accessibilityRole="button"
        accessibilityLabel={display.label}
        accessibilityState={{ selected: isSelected }}
        onPress={() => onPress(row)}
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        className="min-w-0 flex-1 flex-row items-center gap-2.5 py-[11px] pl-1 pr-4"
      >
        {display.logo.kind === "outcome" ? (
          <OutcomeMark />
        ) : (
          <MarketListLogo logo={display.logo} size={30} />
        )}
        <View className="min-w-0 flex-1">
          <View className="min-w-0 flex-row items-center gap-[5px]">
            <Text
              numberOfLines={1}
              className={`text-foreground shrink ${row.kind === "outcome" ? "text-label font-bold" : LABEL_TEXT}`}
            >
              {display.nameBase}
              {display.nameSuffix !== null ? (
                <Text className="font-medium text-muted-foreground">{display.nameSuffix}</Text>
              ) : null}
            </Text>
            {display.leverage !== null ? <Tag>{display.leverage}</Tag> : null}
            {dex !== null ? (
              <DexBadge
                dex={dex}
                testID={`${testIDPrefix}-dex-${display.testKey}`}
                // 嵌套 Pressable 会吞短按，仍按选中行处理；长按才出说明。
                onPress={() => onPress(row)}
                onLongPress={() => onBadgeInfo({ kind: "dex", dex })}
              />
            ) : null}
            {row.kind === "perp" && row.isPreLaunch ? (
              <Pressable
                testID={`${testIDPrefix}-prelaunch-${display.testKey}`}
                accessibilityRole="button"
                accessibilityLabel={t`Pre-launch`}
                onPress={() => onPress(row)}
                onLongPress={() => onBadgeInfo({ kind: "preLaunch" })}
                hitSlop={4}
              >
                <Tag>{t`Pre-launch`}</Tag>
              </Pressable>
            ) : null}
            {row.kind === "spot" && isMixedView ? <Tag>{t`Spot`}</Tag> : null}
            {showsUnverified && display.isUnverified ? <Tag>{t`Unverified`}</Tag> : null}
          </View>
          <View className="mt-0.5 min-w-0 flex-row items-center gap-1.5">
            <Text
              testID={`${testIDPrefix}-secondary-${display.testKey}`}
              numberOfLines={1}
              className={`tabular-nums text-muted-foreground ${SECONDARY_TEXT}`}
            >
              {display.volumeText === null ? "—" : `${t`Vol`} ${display.volumeText}`}
            </Text>
            {isMixedView && display.context !== null ? (
              <ContextText context={display.context} />
            ) : null}
          </View>
        </View>
        <View className="max-w-[55%] items-end">
          {price}
          <Text className={`mt-0.5 tabular-nums ${CHANGE_TEXT} ${changeClass}`}>
            {display.change?.text ?? "—"}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

/**
 * 列表加载骨架 —— 逐块对着 `MarketListRow` 排：同一套 `py-[11px]` 行盒，行首星位 + 28pt 图标 +
 * 双行文字位 + 右侧价格 / 涨跌位。文字位高度经 `matchText` 由行的同一份排版档推导，不写死 `h-*`
 * （字形高随系统字号档位变，写死会逐行累积成跳版）。
 */
export function MarketListSkeleton({ label }: { readonly label: string }) {
  return (
    <SkeletonList
      testID="market-list-loading"
      accessibilityLabel={label}
      count={10}
      renderItem={() => (
        <View className="flex-row items-center">
          <View className="w-10 items-center pl-2">
            <Skeleton className="h-[17px] w-[17px] rounded-full" />
          </View>
          <View className="min-w-0 flex-1 flex-row items-center gap-2.5 py-[11px] pl-1 pr-4">
            <Skeleton className="h-7 w-7 rounded-full" />
            <View className="min-w-0 flex-1">
              <Skeleton className="w-20 rounded-xs" matchText={LABEL_TEXT} />
              <Skeleton className="mt-0.5 w-14 rounded-xs" matchText={SECONDARY_TEXT} />
            </View>
            <View className="items-end">
              <Skeleton className="w-16 rounded-xs" matchText={PRICE_TEXT} />
              <Skeleton className="w-10 rounded-xs" matchText={CHANGE_TEXT} />
            </View>
          </View>
        </View>
      )}
    />
  );
}
