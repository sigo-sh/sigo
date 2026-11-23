import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";

import { useSurfaceCounts, useSurfaceEvents, type SurfaceKey } from "@sigla/prediction";
import { projectPredictionCards } from "@sigla/prediction/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { LogoLoading } from "@sigla/uikit/ui/logo-loading";

import { PredictionGridCard } from "../PredictionGridCard";
import { isSurfaceFacetSlug } from "./surfaceFacets";
import { SurfaceFacetSidebar } from "./SurfaceFacetSidebar";

interface FacetBrowseSurfaceProps {
  /** 当前纯浏览面（registry key，= URL path 段）。 */
  readonly category: SurfaceKey;
  /** 当前单选 facet slug（path 段）；`undefined` / 非法 = 「All」。 */
  readonly facet?: string | undefined;
}

/**
 * FacetBrowseSurface — 纯浏览 facet 面的**通用装配壳**（ADR-0077 D2）。取代 `TechSurface`/`CultureSurface`
 * twin：tech/culture/politics/finance/economy/geopolitics/iran 全走这一个组件（差异全在内核 registry + 壳
 * presentation 数据里）。
 *
 * 左 facet 单选侧栏（该面官网真实子档 + 真实计数，扁平无树）+ 右主栏密集卡片网格。数据经**两条** query
 * （`useSurfaceEvents` 网格 + `useSurfaceCounts` 侧栏计数）打自家 BFF 的
 * `/api/prediction/v1/<category>/{events,counts}`（服务端按 facet 窄查询 + 服务端计数，ADR-0084 D7/D8——
 * 九个面同一形态）。壳只把 facet 状态映射成请求
 * 参数 + 渲染。无 crypto 的类型 pill 第二维、无 weather 的余项桶——按 `projectPredictionCards` 分流 updown/binary/multi
 * （finance/politics 等面也有 Up/Down 盘，如「S&P 500 Up or Down」；updown 已收进通用投影）。样式走 uikit token
 * （ADR-0061）。**crypto/weather 不走这里**（bespoke 壳）。
 */
export function FacetBrowseSurface({ category, facet }: FacetBrowseSurfaceProps): ReactElement {
  // 非法 facet（手改 URL）落「All」——侧栏常驻可切走，不硬拒（PRD story 4/6）。
  const activeFacet = isSurfaceFacetSlug(category, facet) ? facet : undefined;

  const { data, isLoading, isError } = useSurfaceEvents(category, {
    ...(activeFacet !== undefined ? { facet: activeFacet } : {}),
    demand: ACTIVE_MARKET_DATA_DEMAND,
  });
  // 计数是第二条 query，**不随 facet 变** ⇒ 切 facet 命中缓存不重打（故不传 facet）。
  // 它挂了/未到只让侧栏显 `—`，不影响网格。
  const { data: counts } = useSurfaceCounts(category, ACTIVE_MARKET_DATA_DEMAND);

  const cards = data ? projectPredictionCards(data.events) : [];

  return (
    <div
      className="flex flex-col items-stretch gap-3.5 md:flex-row md:items-start"
      data-testid={`${category}-surface`}
    >
      <SurfaceFacetSidebar category={category} activeFacet={activeFacet} counts={counts?.facets} />

      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        {isLoading ? (
          <div className="flex min-h-[40vh] items-center justify-center">
            <LogoLoading />
          </div>
        ) : isError && cards.length === 0 ? (
          <div className="text-muted-foreground text-body-lg py-[60px] text-center">
            <Trans>Couldn’t load markets. Please try again.</Trans>
          </div>
        ) : cards.length === 0 ? (
          <div
            className="text-muted-foreground text-body-lg py-[60px] text-center"
            data-testid={`${category}-surface-empty`}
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
