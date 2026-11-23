import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { useSearch } from "@tanstack/react-router";

import { useCryptoSurfaceCounts, useCryptoSurfaceEvents } from "@sigla/prediction";
import { projectPredictionCards } from "@sigla/prediction/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { LogoLoading } from "@sigla/uikit/ui/logo-loading";

import { PredictionGridCard } from "../PredictionGridCard";
import { isCryptoFacetSlug } from "./cryptoFacets";
import { CryptoFacetSidebar } from "./CryptoFacetSidebar";
import { CryptoTypePills } from "./CryptoTypePills";

interface CryptoSurfaceProps {
  /** 当前单选 facet slug（path 段）；`undefined` / 非法 = 「All」。 */
  readonly facet?: string | undefined;
}

/**
 * CryptoSurface — `/prediction/crypto[/<facet>]` 的 bespoke 浏览面（PRD 旗舰，票 05）。
 *
 * 左 facet 单选侧栏（cadence/coin/board + 真实计数）+ 右主栏密集卡片网格。数据经**两条**自家 BFF query
 * （ADR-0084 D4 拆端点）：网格 `useCryptoSurfaceEvents`（`/api/prediction/v1/crypto/events`，随 facet×type 变）
 * + 侧栏 `useCryptoSurfaceCounts`（`/api/prediction/v1/crypto/counts`，**只随 type 变** ⇒ 切 facet 命中缓存不重打）。
 * 两者加载态独立：侧栏计数未到时显 `—`、网格照常渲染，反之亦然。壳只把 facet/type 状态映射成请求参数 + 渲染。
 * 样式照 `crypto-surface.jsx` 视觉意图、走 uikit token（ADR-0061）。
 */
export function CryptoSurface({ facet }: CryptoSurfaceProps): ReactElement {
  // type 是正交第二维（票 06），跨 category/facet 路由 ⇒ 松散读。
  const { type } = useSearch({ strict: false });
  // 非法 facet（手改 URL）落「All」——侧栏常驻可切走，不硬拒（PRD story 8）。
  const activeFacet = isCryptoFacetSlug(facet) ? facet : undefined;

  const { data, isLoading, isError } = useCryptoSurfaceEvents({
    ...(activeFacet !== undefined ? { facet: activeFacet } : {}),
    ...(type !== undefined ? { type } : {}),
    demand: ACTIVE_MARKET_DATA_DEMAND,
  });
  // 计数查询**不传 facet**（那正是它能全站共享缓存的原因）。它挂了/未到只让侧栏显 `—`，不影响网格。
  const { data: counts } = useCryptoSurfaceCounts({
    ...(type !== undefined ? { type } : {}),
    demand: ACTIVE_MARKET_DATA_DEMAND,
  });

  const cards = data ? projectPredictionCards(data.events) : [];

  return (
    <div
      className="flex flex-col items-stretch gap-3.5 md:flex-row md:items-start"
      data-testid="crypto-surface"
    >
      <CryptoFacetSidebar activeFacet={activeFacet} counts={counts?.facets} activeType={type} />

      <div className="flex min-w-0 flex-1 flex-col gap-3.5">
        {/* 类型 pills：常驻 chrome（加载/失败/空态下也在，用户可切走），正交侧栏 facet。 */}
        <CryptoTypePills activeFacet={activeFacet} activeType={type} />

        {isLoading ? (
          <div className="flex min-h-[40vh] items-center justify-center">
            <LogoLoading />
          </div>
        ) : isError && cards.length === 0 ? (
          <div className="text-muted-foreground text-body-lg py-[60px] text-center">
            <Trans>Couldn’t load crypto markets. Please try again.</Trans>
          </div>
        ) : cards.length === 0 ? (
          <div
            className="text-muted-foreground text-body-lg py-[60px] text-center"
            data-testid="crypto-surface-empty"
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
