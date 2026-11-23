// Trending 面（默认档）——自家 BFF 的热门两层（精选层 + 成交量层，ADR-0087 D6）。
//
// 头条**显式从精选层挑**：`projectTrendingView` 已经做完这件事，壳只喂两层、拿 `headline` + `cards`。
// 把两层在壳里拼成一个数组会让「头条规则」退回「池序首个」= 隐式耦合到拼接顺序。
import { useEffect } from "react";

import { useTrendingEvents } from "@sigla/prediction";
import { projectTrendingView } from "@sigla/prediction/shell";

import { useScreenDemand } from "../../../platform/navigation/screenDemandContext";
import { FeaturedBanner } from "./FeaturedBanner";
import { PredictionCardList } from "./PredictionCardList";

export function TrendingSurface({ locale }: { locale: string }) {
  const {
    data: layers,
    isLoading,
    isError,
    refetch,
  } = useTrendingEvents({ demand: useScreenDemand() });
  const { headline, cards, filteredCount } = projectTrendingView(
    layers ?? { featured: [], events: [] },
  );

  // 渲不出卡的事件（多数是 unsupported）记 count，不静默截断（同 web 的处理）。
  useEffect(() => {
    if (filteredCount > 0) {
      console.warn(
        `[prediction] filtered ${filteredCount} event(s) with no renderable card from trending grid`,
      );
    }
  }, [filteredCount]);

  return (
    <PredictionCardList
      cards={cards}
      isLoading={isLoading}
      isError={isError}
      onRetry={() => void refetch()}
      locale={locale}
      {...(headline === null ? {} : { header: <FeaturedBanner card={headline} locale={locale} /> })}
    />
  );
}
