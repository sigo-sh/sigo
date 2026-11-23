// 卡片流（四个 surface 共用）——虚拟化列表而非 map：网格上百张卡，全量挂载会在低端机上掉帧。
//
// 三态与列表由**同一个组件**收口：每个 surface 各自写一遍「加载转圈 / 失败文案 / 空态」是本仓已知的
// 漂移源（web 的 prediction 面就长成过每面一套）。
import type { ReactElement } from "react";
import { View } from "react-native";

import type { PredictionCardView } from "@sigla/prediction";

import { TabBarSpacer } from "../../../platform/navigation/TabBarSpacer";
import { useTabScrollToTopList } from "../../../platform/navigation/tabScrollToTop";
import { FlashList } from "../../../ui";
import { SurfaceEmpty, SurfaceError, SurfaceLoading } from "../SurfaceStates";
import { PredictionCard } from "./PredictionCard";

interface PredictionCardListProps {
  cards: readonly PredictionCardView[];
  isLoading: boolean;
  isError: boolean;
  /** 失败态的重试口（各 surface 把自己那条 query 的 `refetch` 递进来）。 */
  onRetry: () => void;
  locale: string;
  /** 列表顶部的常驻区（Trending 的头条横幅）；无则不渲。 */
  header?: ReactElement;
}

export function PredictionCardList({
  cards,
  isLoading,
  isError,
  onRetry,
  locale,
  header,
}: PredictionCardListProps) {
  // 二次点击 prediction tab 回顶（SIGLA-605）。四个 surface 共用本件、切分类整块重挂 ⇒ 同一时刻
  // prediction 槽里只有当前分类的这一个。加载 / 失败态没有列表可滚，注册照旧但回调自然 no-op。
  const listRef = useTabScrollToTopList<PredictionCardView>("prediction");

  // 渲染时刻统一在这里取一次：`isLiveGame` 要 `now`，每张卡各读一次时钟会让同一屏出现两个「现在」。
  const now = new Date();

  if (isLoading) return <SurfaceLoading />;
  if (isError) return <SurfaceError onRetry={onRetry} />;

  return (
    <FlashList
      ref={listRef}
      testID="prediction-card-list"
      data={cards}
      keyExtractor={(card) => card.eventId}
      renderItem={({ item }) => <PredictionCard card={item} now={now} locale={locale} />}
      ListHeaderComponent={header}
      // 🔴 header 在时不渲空态：Trending 把头条从 `cards` 里剔掉了，只有一条可渲染事件时
      // `cards` 恰好为空 ⇒ 会在头条横幅正下方印「No markets found」，自相矛盾。
      {...(header === undefined ? { ListEmptyComponent: SurfaceEmpty } : {})}
      ItemSeparatorComponent={() => <View className="h-3" />}
      contentContainerClassName="px-gutter pb-6 pt-3.5"
      ListFooterComponent={<TabBarSpacer />}
      ListHeaderComponentStyle={{ marginBottom: 12 }}
      keyboardShouldPersistTaps="handled"
    />
  );
}
