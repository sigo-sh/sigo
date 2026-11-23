// 统一搜索里的一行市场（稿 mobile-search：32 币标 · 名称 + 计价段弱化 + 徽章 · 成交额 / 右侧实时价 + 24h，底部发丝线）。
// 与 Markets 列表行不同，行首没有常驻星：加自选走左滑（Favorite 键）或长按菜单——两条路径同一个动作，读屏用户走长按菜单。
import { Text, View } from "react-native";
import { useLingui } from "@lingui/react/macro";

import type { MarketDataDemand } from "@sigla/shared-kernel";

import { ContextMenu, Skeleton, SkeletonList, SwipeActions, toneClass } from "../../ui";
import { trendTone } from "../format/signedTone";
import { DexBadge, MarketListTag as Tag } from "../market-picker/DexBadge";
import { MarketListLogo } from "../market-picker/MarketListLogo";
import type { MarketListRow } from "../market-picker/marketListProjection";
import { MarketListRowPrice, OutcomeMark } from "../market-picker/MarketListRow";

type RowAction = "favorite";

const LOGO_SIZE = 32;
// 行与骨架共用同一份排版档：骨架高度经 `matchText` 由它推导（改字号两边一起动）
const ROW_BOX =
  "flex-row items-center gap-[12px] border-b border-hair bg-background px-[16px] py-[10px]";
const NAME_TEXT = "text-title font-bold";
const VOLUME_TEXT = "font-mono text-label";
const PRICE_TEXT = "font-mono-semibold text-title";
const CHANGE_TEXT = "font-mono-semibold text-label";

export function MarketSearchRow({
  row,
  listKey,
  demand,
  onPress,
  onToggleFavorite,
}: {
  readonly row: MarketListRow;
  /** 列表件的键（段名 + 市场键）：同一市场可同时在自选与涨跌榜，testID 要分得开。 */
  readonly listKey: string;
  readonly demand: MarketDataDemand;
  readonly onPress: (row: MarketListRow) => void;
  readonly onToggleFavorite: (row: MarketListRow) => void;
}) {
  const { t } = useLingui();
  const { display } = row;
  const testID = `market-search-row-${listKey.replaceAll("/", "-")}`;
  const favoriteLabel = row.isFavorite ? t`Remove from favorites` : t`Add to favorites`;
  const changeClass = toneClass(
    display.change === null ? "neutral" : trendTone(display.change.tone),
  );

  return (
    // 长按菜单包在左滑外层：提起的是整只 swipeable（不透明行盖住动作键）。反过来套，行被提走后原位会露出
    // 底下的橙色 Favorite 键（设备实测）。
    <ContextMenu<RowAction>
      testID={testID}
      title={display.label}
      actions={[
        {
          key: "favorite",
          label: favoriteLabel,
          systemImage: row.isFavorite ? "star.slash" : "star",
        },
      ]}
      onAction={() => onToggleFavorite(row)}
      onPress={() => onPress(row)}
    >
      <SwipeActions
        testID={`${testID}-swipe`}
        actions={[
          {
            key: "favorite",
            label: row.isFavorite ? t`Unfavorite` : t`Favorite`,
            icon: row.isFavorite ? "star-outline" : "star",
            tone: "warning",
            onPress: () => onToggleFavorite(row),
          },
        ]}
      >
        {/* 底色压住左滑露出的动作键；度量照稿写 px（NativeWind inlineRem=14） */}
        <View accessibilityLabel={display.label} className={ROW_BOX}>
          {display.logo.kind === "outcome" ? (
            <OutcomeMark size={LOGO_SIZE} />
          ) : (
            <MarketListLogo logo={display.logo} size={LOGO_SIZE} />
          )}
          <View className="min-w-0 flex-1 gap-[2px]">
            <View className="min-w-0 flex-row items-center gap-[6px]">
              <Text
                numberOfLines={1}
                className={`shrink text-foreground ${row.kind === "outcome" ? "text-body font-bold" : NAME_TEXT}`}
              >
                {display.nameBase}
                {display.nameSuffix === null ? null : (
                  <Text className="font-medium text-muted-foreground">{display.nameSuffix}</Text>
                )}
              </Text>
              {display.leverage === null ? null : <Tag>{display.leverage}</Tag>}
              {display.dex === null ? null : (
                <DexBadge dex={display.dex} testID={`${testID}-dex`} />
              )}
              {row.kind === "perp" && row.isPreLaunch ? <Tag>{t`Pre-launch`}</Tag> : null}
              {row.kind === "spot" ? <Tag>{t`Spot`}</Tag> : null}
              {display.isUnverified ? <Tag>{t`Unverified`}</Tag> : null}
            </View>
            <Text numberOfLines={1} className={`${VOLUME_TEXT} tabular-nums text-muted-foreground`}>
              {display.volumeText === null ? "—" : `${t`Vol`} ${display.volumeText}`}
            </Text>
          </View>
          <View className="max-w-[45%] items-end gap-[2px]">
            <MarketListRowPrice
              row={row}
              testID={`${testID}-price`}
              demand={demand}
              showsChanceSummary={false}
            />
            {row.kind === "outcome" ? null : (
              <Text className={`${CHANGE_TEXT} tabular-nums ${changeClass}`}>
                {display.change?.text ?? "—"}
              </Text>
            )}
          </View>
        </View>
      </SwipeActions>
    </ContextMenu>
  );
}

/** 搜索行骨架（冷启动行情未到时占涨跌榜 / 结果位）：逐块对着 `MarketSearchRow` 排，文字位高度经 `matchText` 推导。 */
export function MarketSearchRowSkeleton({
  label,
  count,
}: {
  readonly label: string;
  readonly count: number;
}) {
  return (
    <SkeletonList
      testID="market-search-loading"
      accessibilityLabel={label}
      count={count}
      renderItem={() => (
        <View className={ROW_BOX}>
          <Skeleton className="h-[32px] w-[32px] rounded-full" />
          <View className="min-w-0 flex-1 gap-[2px]">
            <Skeleton className="w-24 rounded-xs" matchText={NAME_TEXT} />
            <Skeleton className="w-16 rounded-xs" matchText={VOLUME_TEXT} />
          </View>
          <View className="items-end gap-[2px]">
            <Skeleton className="w-16 rounded-xs" matchText={PRICE_TEXT} />
            <Skeleton className="w-10 rounded-xs" matchText={CHANGE_TEXT} />
          </View>
        </View>
      )}
    />
  );
}
