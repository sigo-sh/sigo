import { lazy, Suspense, useEffect, type ReactElement } from "react";
import { Trans } from "@lingui/react/macro";
import { Link, useParams, useSearch } from "@tanstack/react-router";

import { useTrendingEvents, useTrendingHotTopics } from "@sigla/prediction";
import {
  isSurfaceKey,
  projectTrendingView,
  TRENDING_CATEGORY_KEY,
  type PredictionCategoryKey,
} from "@sigla/prediction/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { LogoLoading } from "@sigla/uikit/ui/logo-loading";

import { useCategoryCopy } from "../categoryCopy";
import { PredictionNav } from "../PredictionNav";
import { HeadlineBanner } from "./HeadlineBanner";
import { HeadlineChart } from "./HeadlineChart";
import { HotTopicsRail } from "./HotTopicsRail";
import { PredictionGridCard } from "./PredictionGridCard";
import { normalizePredictionSearchSort, normalizePredictionSearchStatus } from "./predictionSearch";
import { PredictionSearchResultsPage } from "./search/PredictionSearchResultsPage";

// crypto bespoke surface 懒加载：只有进 crypto 才拉这坨（含 facet 侧栏 / updown 卡 / BFF hook）——
// Trending / 其它分类页不背它的包，保持首屏精简（也免拖慢 headline 图渲染）。
const CryptoSurface = lazy(() =>
  import("./facet/CryptoSurface").then((m) => ({ default: m.CryptoSurface })),
);

// weather bespoke surface 懒加载（同 crypto，票 03）：只有进 weather 才拉 facet 侧栏 + BFF hook 这坨。
const WeatherSurface = lazy(() =>
  import("./facet/WeatherSurface").then((m) => ({ default: m.WeatherSurface })),
);

// 行式赛事面（sports/esports 共用，PRD A1）懒加载：只有进这两个面才拉行式卡这坨。
const GameSurface = lazy(() =>
  import("./facet/game/GameSurface").then((m) => ({ default: m.GameSurface })),
);

// 纯浏览 facet 面（tech/culture/politics/finance/economy/geopolitics/iran）统一懒加载（ADR-0077 D2）：
// 只有进这些 registry 面才拉 facet 侧栏 + BFF hook 这坨。crypto/weather 仍各自 bespoke（上面两支）。
const FacetBrowseSurface = lazy(() =>
  import("./facet/FacetBrowseSurface").then((m) => ({ default: m.FacetBrowseSurface })),
);

interface PredictionPageProps {
  /**
   * 选中的一级分类；`undefined` = Trending 默认。**从 path 段来**（ticket 04：category 迁 path，
   * 由路由 component 传入），不再读 `?category=`。crypto 的 bespoke surface 见 CryptoSurface（ticket 05）。
   */
  readonly category?: PredictionCategoryKey | undefined;
  /** crypto surface 的单选 facet slug（path 段；仅 crypto 分类有意义，票 05）。 */
  readonly facet?: string | undefined;
}

/**
 * PredictionPage — `/prediction` Trending / 分类落地页（ADR-0065 / PRD Phase-1）。
 *
 * 真实 Polymarket Gamma 数据经 @sigla/prediction headless hook + 读模型；按 event kind 分流渲
 * binary（Yes 半环 + 只读价）/ multi（top-N 候选行 + "+N more"）卡，unsupported 过滤并记日志。
 * 点卡片进详情（ticket 04，typed `<Link>` 走服务端 slug）。全只读、零身份、零下单（搜索 05 / 收藏 06）。
 *
 * 一级分类导航（prediction-top-nav ticket 02）：选中态是 URL `?category=` 的投影，换分类 = 换
 * `tag_slug` 重取（queryKey 已纳入，内核 ticket 01）。**Trending 默认态**（无参）保留头条横幅 +
 * 规模统计副标；**进具体分类**退成纯网格 + 照稿 `CAT_META` 分类头文案。
 *
 * 过滤态**全在 URL**（ticket 02/03）：`?category=` + `?q=` 是一份连贯、可分享、刷新保留、后退键
 * 正确的过滤态（这正是当初选 query param 而非 path 段的理由——facet 可叠加）。
 */
export function PredictionPage({ category, facet }: PredictionPageProps): ReactElement {
  const { locale } = useParams({ from: "/$locale" });
  // 搜索参数跨 index / category / facet 路由共享，故松散读取，不绑定单一路由。
  const { q, sort, status } = useSearch({ strict: false });
  // crypto/weather = bespoke surface（票 05 / 03）：body 换成各自 Surface、自带 facet 侧栏 + 自己的 BFF 取数，
  // 故**本页这一份**不拉 trending（enabled:false）。
  // ⚠️ 这不再等于「这些面上零 trending 请求」：A-15 之后 `PredictionNav` 的统计副标恒需要这份数据，
  //    它无条件取（同 queryKey，`poll:false`）⇒ bespoke 面仍有一次冷取。本行省的是**重复 observer**，
  //    不是整发请求；那一发是统一 chrome 的既定代价（ADR-0065 A-15.3）。
  const isCrypto = category === "crypto";
  const isWeather = category === "weather";
  // 纯浏览 facet 面（tech/culture/…）= registry key（ADR-0077 D2）；crypto/weather 刻意不在 registry（bespoke）。
  const isRegistrySurface = isSurfaceKey(category);
  const isBespokeSurface = isCrypto || isWeather || isRegistrySurface;
  const query = typeof q === "string" ? q : "";
  const trimmedQuery = query.trim();
  const currentSort = normalizePredictionSearchSort(sort);
  const currentStatus = normalizePredictionSearchStatus(status);
  const isSearchView = trimmedQuery !== "" || currentSort !== "trend" || currentStatus !== "active";
  // 两层（官方精选层 + 成交量层，ADR-0087 D6）——头条显式从精选层挑，网格按层序拼。
  const {
    data: layers,
    isLoading,
    isError,
  } = useTrendingEvents({
    enabled: !isBespokeSurface && !isSearchView,
    demand: ACTIVE_MARKET_DATA_DEMAND,
  });
  // Hot topics 榜（ADR-0086）：**同一份响应的另一半**（同 queryKey）⇒ 零新请求、与横幅同帧到达，
  // 布局一次定死不产生二段跳。
  const { data: hotTopics } = useTrendingHotTopics({
    enabled: !isBespokeSurface && !isSearchView,
    demand: ACTIVE_MARKET_DATA_DEMAND,
  });
  // 一个判据管两处（栅格分栏 + 栏本身）——两处若各写各的，「榜空就该满宽」与「榜空就该不渲」迟早分家。
  const hasHotTopics = hotTopics !== undefined && hotTopics.length > 0;
  const { headline, cards, filteredCount } = projectTrendingView(
    layers ?? { featured: [], events: [] },
  );
  const categoryCopy = useCategoryCopy(category);
  const isCategory = category !== undefined;
  // 分类态没有头条横幅 ⇒ 头条那张也得进网格，否则它会凭空消失。
  const visibleCards = isCategory && headline !== null ? [headline, ...cards] : cards;

  // 过滤掉的无可渲染卡事件记 count（主要 unsupported，含退化 binary/multi；不静默截断，CONTEXT.md §Event Kind）。
  useEffect(() => {
    if (filteredCount > 0) {
      console.warn(
        `[prediction] filtered ${filteredCount} event(s) with no renderable card from trending grid`,
      );
    }
  }, [filteredCount]);

  return (
    <main className="bg-background min-h-[calc(100vh-var(--app-header-h,0px))] overflow-auto">
      <div className="mx-auto flex max-w-[1300px] flex-col gap-[18px] px-[22px] py-5 pb-[60px]">
        {/* 三面共享的固定顶部 chrome（ADR-0065 A-15）——标题/统计/搜索/Deposit/My Predictions + 分类条
            全在里面，本页不再自己拼。常驻：加载/失败/空态下也在，否则用户没法切走（ticket 02）。 */}
        <PredictionNav activeCategory={category ?? TRENDING_CATEGORY_KEY} />

        {/*
         * 分类头文案 / 搜索结果计数——**这一行描述的是下面那片网格，不是页面**（A-15 的 y 档）。
         * 它此前住在页面 h1/副标里，而那块现在固定不变了；放这儿它的出现与消失只推动网格，
         * 上方的导航条纹丝不动——「不跳」这条约束因此不依赖本行的存在与否。
         */}
        {!isSearchView && categoryCopy ? (
          <p
            className="text-muted-foreground text-label font-medium"
            data-testid="browse-context-line"
          >
            {categoryCopy.sub}
          </p>
        ) : null}

        {isSearchView ? (
          <PredictionSearchResultsPage
            query={trimmedQuery === "" ? undefined : trimmedQuery}
            sort={currentSort}
            status={currentStatus}
          />
        ) : isCrypto ? (
          /* crypto = bespoke surface（票 05）：左 facet 侧栏 + 右网格，自带取数 / 过滤 / 状态。懒加载 → Suspense 兜底。 */
          <Suspense
            fallback={
              <div className="flex min-h-[40vh] items-center justify-center">
                <LogoLoading />
              </div>
            }
          >
            <CryptoSurface facet={facet} />
          </Suspense>
        ) : isWeather ? (
          /* weather = bespoke surface（票 03）：子分类侧栏（含 Temperature 两层树）+ 网格。懒加载 → Suspense 兜底。 */
          <Suspense
            fallback={
              <div className="flex min-h-[40vh] items-center justify-center">
                <LogoLoading />
              </div>
            }
          >
            <WeatherSurface facet={facet} />
          </Suspense>
        ) : category === "sports" || category === "esports" ? (
          /* 赛事面（PRD A1）：与其余 registry 面同一套侧栏 + 取数，主栏换成行式赛事卡。懒加载 → Suspense 兜底。 */
          <Suspense
            fallback={
              <div className="flex min-h-[40vh] items-center justify-center">
                <LogoLoading />
              </div>
            }
          >
            <GameSurface category={category} facet={facet} />
          </Suspense>
        ) : isSurfaceKey(category) ? (
          /* 纯浏览 facet 面（tech/culture/politics/…，ADR-0077 D2）：官网真实子档侧栏（扁平）+ 网格。懒加载 → Suspense 兜底。
             这里直接调 isSurfaceKey（非用 isRegistrySurface 常量）以让 TS 把 category 收窄成 SurfaceKey。 */
          <Suspense
            fallback={
              <div className="flex min-h-[40vh] items-center justify-center">
                <LogoLoading />
              </div>
            }
          >
            <FacetBrowseSurface category={category} facet={facet} />
          </Suspense>
        ) : isLoading ? (
          <div className="flex min-h-[40vh] items-center justify-center">
            <LogoLoading />
          </div>
        ) : isError ? (
          <div className="text-muted-foreground text-body-lg py-[60px] text-center">
            <Trans>Couldn’t load prediction markets. Please try again.</Trans>
          </div>
        ) : headline === null ? (
          <div
            className="text-muted-foreground text-body-lg py-[60px] text-center"
            data-testid="prediction-empty"
          >
            {isCategory ? (
              <Trans>No markets found</Trans>
            ) : (
              <Trans>No trending markets right now.</Trans>
            )}
          </div>
        ) : (
          <>
            {/* 头条横幅只在 **Trending 默认态**出：搜索态让位（结果不被无关横幅挤占，PRD story 25）；
                分类态退纯网格（ticket 03 决策：bespoke 富面 defer，分类 body = 照稿样式过滤网格）。 */}
            {!isCategory && (
              /*
               * 头条区 = 横幅 + 右侧 Hot topics 栏（ADR-0086 D8，稿 `1fr + 300px`）。三条都是**同一帧**
               * 决定、不产生二段跳：
               *   · 榜空（或尚未到达）⇒ 不加双列类、栏不渲 ⇒ 横幅满宽。
               *   · `lg` 以下整栏不渲（导航捷径而非主体内容；窄屏上方已有分类条，堆叠会把网格推到第二屏）
               *     ——双列类本身也只在 `lg` 起生效，故窄屏恒单列满宽。
               * 🔴 两格**等高**（稿 `alignItems: stretch`）：栅格的 stretch 只拉到**这层 `<Link>`**，
               *    卡是它的子元素、不会自动跟着长 ⇒ `h-full` 必须一路传到 `HeadlineBanner` 根，
               *    两处缺一就退回「卡停在自己内容高、底下留白」。有 e2e 闸比两块实际高度。
               */
              <div className={hasHotTopics ? "grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]" : ""}>
                <Link
                  to="/$locale/prediction/markets/$eventSlug"
                  params={{ locale, eventSlug: headline.slug }}
                  className="block h-full min-w-0"
                >
                  <HeadlineBanner card={headline} chart={<HeadlineChart card={headline} />} />
                </Link>
                {hasHotTopics && <HotTopicsRail topics={hotTopics} />}
              </div>
            )}

            {visibleCards.length > 0 ? (
              <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,288px),1fr))] gap-3.5">
                {visibleCards.map((card) => (
                  <PredictionGridCard key={card.eventId} card={card} />
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
