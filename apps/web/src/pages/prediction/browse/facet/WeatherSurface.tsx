import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";

import { useWeatherSurface } from "@sigla/prediction";
import { projectPredictionCards, projectWeatherSurface } from "@sigla/prediction/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { LogoLoading } from "@sigla/uikit/ui/logo-loading";

import { PredictionGridCard } from "../PredictionGridCard";
import { isWeatherFacetSlug } from "./weatherFacets";
import { WeatherFacetSidebar } from "./WeatherFacetSidebar";

interface WeatherSurfaceProps {
  /** 当前单选 facet slug（path 段）；`undefined` / 非法 = 「All」。 */
  readonly facet?: string | undefined;
}

/**
 * 网格一页画多少张（票 15 起是**壳侧**决策——服务端回全集，切多少归展示层）。
 * 20 = 迁移前服务端 `DEFAULT_GRID_LIMIT` 的口径，逐字沿用：本票只搬过滤的位置，不改画面。
 */
const WEATHER_GRID_LIMIT = 20;

/**
 * WeatherSurface — `/prediction/weather[/<facet>]` 的 bespoke 浏览面（票 03，ADR-0075）。
 *
 * 左 facet 单选侧栏（子分类 + Temperature 两层树 + 真实计数）+ 右主栏密集卡片网格。数据经 `useWeatherSurface`
 * 打自家 BFF `/api/prediction/v1/weather/events` 取**整份并集工作集**（不带任何参 ⇒ 全站一个缓存键），
 * **facet 过滤与侧栏 10 档计数在本组件本地投影一次算出**（票 15）——切档因此零请求、计数结构上不会闪。
 *
 * ⚠️ 这不是「在组件里裸算派生」：`projectWeatherSurface` 是 `@sigla/prediction` 的 domain 投影（谓词与
 * 分桶规则全在包里），壳只负责**调用它 + 决定画多少张**。别把谓词逻辑抄进本文件。
 *
 * weather 无 crypto 的类型 pill 第二维、无 updown 卡：温度事件 → multi 候选 °C 行、降水/疫情 → binary
 * （按 event kind 分流，`projectPredictionCards`）。样式照 `weather-surface.jsx` 视觉意图、走 uikit token（ADR-0061）。
 */
export function WeatherSurface({ facet }: WeatherSurfaceProps): ReactElement {
  // 非法 facet（手改 URL）落「All」——侧栏常驻可切走，不硬拒（PRD story 9）。
  const activeFacet = isWeatherFacetSlug(facet) ? facet : undefined;

  const { data, isLoading, isError } = useWeatherSurface(ACTIVE_MARKET_DATA_DEMAND);

  // 一次投影同时得到侧栏计数与当前档网格 ⇒ 两者**同源**，结构上不可能打架。
  const projection = data
    ? projectWeatherSurface(data.events, activeFacet !== undefined ? { facet: activeFacet } : {})
    : undefined;
  const cards = projection
    ? projectPredictionCards(projection.matched.slice(0, WEATHER_GRID_LIMIT))
    : [];

  return (
    <div
      className="flex flex-col items-stretch gap-3.5 md:flex-row md:items-start"
      data-testid="weather-surface"
    >
      <WeatherFacetSidebar activeFacet={activeFacet} counts={projection?.facets} />

      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        {isLoading ? (
          <div className="flex min-h-[40vh] items-center justify-center">
            <LogoLoading />
          </div>
        ) : isError && cards.length === 0 ? (
          <div className="text-muted-foreground text-body-lg py-[60px] text-center">
            <Trans>Couldn’t load weather markets. Please try again.</Trans>
          </div>
        ) : cards.length === 0 ? (
          <div
            className="text-muted-foreground text-body-lg py-[60px] text-center"
            data-testid="weather-surface-empty"
          >
            <Trans>No markets match these filters</Trans>
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,288px),1fr))] gap-3.5">
            {cards.map((card) => (
              <PredictionGridCard key={card.eventId} card={card} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
