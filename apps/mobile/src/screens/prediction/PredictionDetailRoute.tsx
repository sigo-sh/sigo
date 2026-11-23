// Prediction 详情的**数据装配容器**（薄路由铁律：`app/prediction/[slug].tsx` 只 re-export 本组件）。
//
// slug 直用服务端值、绝不合成（内核 `fetchEventBySlug` 的纪律）；未命中 → null → 空态，不崩。
// 视图分发交给内核 `projectDetailView`（binary/multi/game/updown 四形态），壳不自己判事件形态。
import type { ReactNode } from "react";
import { Text, View } from "react-native";
import { Trans, useLingui } from "@lingui/react/macro";
import { useLocalSearchParams } from "expo-router";

import { useEventBySlug } from "@sigla/prediction";
import { projectDetailView } from "@sigla/prediction/shell";

import { useMobileLocaleStore } from "../../platform/i18n/localeStore";
import { Header, Screen } from "../../ui";
import { PredictionDetailScreen } from "./detail/PredictionDetailScreen";
import { SurfaceError, SurfaceLoading } from "./SurfaceStates";

/** 找不到这个 event（slug 缺失 / 上游未命中 / 投影不出可渲染视图）—— 三条路同一个空态。 */
function DetailNotFound() {
  return (
    <View testID="prediction-detail-missing" className="flex-1 items-center justify-center px-8">
      <Text className="text-center text-label text-muted-foreground">
        <Trans>Market not found.</Trans>
      </Text>
    </View>
  );
}

export function PredictionDetailRoute() {
  const { t } = useLingui();
  const params = useLocalSearchParams<{ slug?: string }>();
  const locale = useMobileLocaleStore((state) => state.locale);
  const slug = params.slug ?? "";
  const { data: event, isPending, isError, refetch } = useEventBySlug(slug, locale);

  // 🔴 slug 缺失时 hook 是 `enabled:false` ⇒ `isPending` 恒真 ⇒ 若先判 pending 就会永远转圈。
  // 路由形状（`[slug]`）保证一般拿得到，但「转不完的圈」是最难归因的一类空白页，故显式短路。
  let content: ReactNode;
  if (slug === "") {
    content = <DetailNotFound />;
  } else if (isPending) {
    // 详情页的就绪态是整页（不是浏览面的卡片流），骨架必须跟着换版式，否则跳版。
    content = <SurfaceLoading variant="detail" />;
  } else if (isError) {
    content = <SurfaceError onRetry={() => void refetch()} />;
  } else {
    const view = event === null || event === undefined ? null : projectDetailView(event);
    content =
      view === null ? <DetailNotFound /> : <PredictionDetailScreen view={view} locale={locale} />;
  }

  return (
    <Screen surface="plain">
      <Header title={t`Market`} />
      {content}
    </Screen>
  );
}
