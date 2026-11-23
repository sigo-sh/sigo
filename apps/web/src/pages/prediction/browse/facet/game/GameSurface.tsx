import type { ReactElement } from "react";
import { Trans } from "@lingui/react/macro";

import { useSurfaceCounts, useSurfaceEvents } from "@sigla/prediction";
import { projectPredictionCards } from "@sigla/prediction/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";

import { useLeagueLabel } from "../../leagueCopy";
import { PredictionGridCard } from "../../PredictionGridCard";
import { isSurfaceFacetSlug, SURFACE_FACETS } from "../surfaceFacets";
import { SurfaceFacetSidebar } from "../SurfaceFacetSidebar";
import { resolveDimmedOddsColumns } from "./gameOddsColumns";
import { GameRowCard } from "./GameRowCard";
import { formatGameGroupDate, groupGameRows, resolveGameRowGroupBy } from "./gameRowGroups";
import { GameRowSection } from "./GameRowSection";
import { GameRowSkeleton } from "./GameRowSkeleton";
import { splitGameSurfaceCards } from "./gameSurfaceSections";

interface GameSurfaceProps {
  /** 当前赛事面（`sports` / `esports`）。 */
  readonly category: "sports" | "esports";
  /** 当前单选 facet slug（path 段）；`undefined` / 非法 = 「All」。 */
  readonly facet?: string | undefined;
}

/**
 * GameSurface —— `/prediction/sports` 与 `/prediction/esports` 的**行式赛事面**（PRD A1，票 02）。
 *
 * 从通用 `FacetBrowseSurface` **分叉**（照 `CryptoSurface` / `WeatherSurface` 先例），取数与侧栏与它
 * 逐字相同（同两条 query、同 `SurfaceFacetSidebar`）——分叉的只有主栏：网格方卡换成**行式赛事卡**，
 * 按联赛 / 日期分组、每组一个组头。**其余 8 个面不受影响**。
 *
 * 🔴 **判据是容器不是 kind**（PRD A2）：混合网格（Trending 等面）里的 game 事件仍渲 186 定高方卡，
 * 两份渲染器有意共存。
 *
 * **同页两区**（PRD A3，票 08）：行式赛事区**恒在上**，下面是带标题的 `Futures & props` 区（复用既有方卡
 * 网格，不截断不折叠）。分流 = 投影后的 `card.kind === "game"`（**不是** `event.kind`——G9 跨 event 归组后
 * 足球主行 `event.kind` 是 `unsupported` 而 `card.kind` 仍是 `game`；**也不是** `teams.length === 2`——
 * `ucl-cel1-a-a` 是 game 行却 `teams=0`）：赛季外的联赛档与没有「比赛」概念的项目档（golf）几乎全是
 * futures / props（实测 nba 0/20 · nhl 0/4 · golf 0/18 是 game 行），丢弃它们等于常年空页。
 * **某区 0 卡 ⇒ 整块不渲**（含区标题）；两区皆 0 才走空态。domain 与线格式零改动，分流全落壳。
 *
 * **已完赛行过滤在分流之后**（票 09）：判据与施加点见 `splitGameSurfaceCards`；空态因此看的是**两区之和**
 * 而不是投影出来的卡数（全部行都已完赛且没有 futures ⇒ 页上什么都不剩，那正是空态该出的时候）。
 *
 * **窄屏逐档退化**（票 10）：主栏挂 `@container/board`，三档赔率列 / 组头表头 / 战绩按**板宽**逐档丢
 * 最右（≥620 三档 · ≥470 两档 · 其余只剩 MONEYLINE）。零 JS、零 state ⇒ 带 prerender 的静态 SPA
 * 不会在 hydrate 时抖一次列数。**两区照旧维持分区**——⛔ 窄屏不回落成方卡（单档行仍是「一行一场 +
 * 右侧赔率」，与 186 定高方卡不同形；真回落两区就同形了）。
 *
 * **加载态 / 错误态**（票 11）：两区**同吃一条 query**（G14 的分流是投影后在壳里切一个数组、G9 的
 * 跨 event 归组在 BFF 内完成）⇒ 一个加载态、一个错误态盖整栏，不存在「一区骨架一区真内容」。
 * - 首发加载 = **6 条行骨架**（`GameRowSkeleton`，只在本面；其余 8 面照旧 `LogoLoading`）；
 * - 🔴 错误文案**只在 `data === undefined` 时出**——`useTagFacetSurface` 设了
 *   `refetchInterval = staleTime` ⇒ 面上恒有 60s 背景轮询，而 RQ v5 背景刷新失败会**保留 `data`
 *   却把 `status` 置 `error`**。裸 `isError` 会把用户正在看的一整栏换成一行文案；这里静默留旧内容
 *   等下一轮自愈，⛔ 也不加「刷新失败」细条（那是把一次自愈得了的抖动升格成用户要处理的事）。
 *   ⚠️ 同样的裸 `isError` 存量 bug 在 `FacetBrowseSurface`/`CryptoSurface`/`WeatherSurface` 上还在
 *   （issue #51）——本票只动行式面。
 */
export function GameSurface({ category, facet }: GameSurfaceProps): ReactElement {
  // 非法 facet（手改 URL）落「All」——侧栏常驻可切走，不硬拒（同 FacetBrowseSurface）。
  const activeFacet = isSurfaceFacetSlug(category, facet) ? facet : undefined;

  const { data, isLoading, isError } = useSurfaceEvents(category, {
    ...(activeFacet !== undefined ? { facet: activeFacet } : {}),
    demand: ACTIVE_MARKET_DATA_DEMAND,
  });
  // 计数是第二条 query，**不随 facet 变** ⇒ 切 facet 命中缓存不重打（同 FacetBrowseSurface）。
  const { data: counts } = useSurfaceCounts(category, ACTIVE_MARKET_DATA_DEMAND);

  const cards = data ? projectPredictionCards(data.events) : [];
  const { rows, gridCards } = splitGameSurfaceCards(cards);

  const groupBy = resolveGameRowGroupBy(activeFacet);
  const leagueOrder = SURFACE_FACETS[category].map((f) => f.slug);
  const groups = groupGameRows(rows, groupBy, leagueOrder);
  // 组头的联赛名与卡上那一格同源（缺文案 → 不印，不回落裸 slug）。
  const leagueLabel = useLeagueLabel();

  return (
    <div
      className="flex flex-col items-stretch gap-3.5 md:flex-row md:items-start"
      data-testid={`${category}-surface`}
    >
      <SurfaceFacetSidebar category={category} activeFacet={activeFacet} counts={counts?.facets} />

      {/* 🔴 **主栏 = 容器查询的 `board`**（票 10）：三档赔率列与战绩按它的 inline-size 逐档退，
          与稿的 `bw` 同一个量。挂在这里而不是外层：外层还含侧栏，量出来就不是主栏宽了 */}
      <div
        className="@container/board flex min-w-0 flex-1 flex-col gap-3.5"
        data-testid={`${category}-board`}
      >
        {isLoading ? (
          <GameRowSkeleton />
        ) : isError && data === undefined ? (
          <div className="text-muted-foreground text-body-lg py-[60px] text-center">
            <Trans>Couldn’t load markets. Please try again.</Trans>
          </div>
        ) : rows.length === 0 && gridCards.length === 0 ? (
          <div
            className="text-muted-foreground text-body-lg py-[60px] text-center"
            data-testid={`${category}-surface-empty`}
          >
            <Trans>No markets match these filters</Trans>
          </div>
        ) : (
          <>
            {groups.map((group) => (
              <GameRowSection
                key={group.key}
                // 联赛组查 curated 字典（缺文案 → 不印标题，不回落裸 slug，同卡上那一格的判据）；
                // 日期组印本地化日期串。
                title={
                  group.leagueSlug !== null
                    ? leagueLabel(group.leagueSlug)
                    : (formatGameGroupDate(group.dateIso) ?? undefined)
                }
                count={group.cards.length}
                dimmedColumns={resolveDimmedOddsColumns(group.cards)}
              >
                {group.cards.map((card) => (
                  <GameRowCard key={card.eventId} card={card} />
                ))}
              </GameRowSection>
            ))}

            {gridCards.length > 0 && (
              <section className="flex flex-col gap-2" data-testid="futures-props-section">
                {/* 与组头同一档字号 / 同一 `px-3` 缩进（组头那份还要与赔率列共栅格，故不抽共用件）。 */}
                <span className="text-foreground text-body px-3 font-bold">
                  <Trans>Futures &amp; props</Trans>
                </span>
                <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,288px),1fr))] gap-3.5">
                  {gridCards.map((card) => (
                    <PredictionGridCard key={card.eventId} card={card} />
                  ))}
                </div>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
