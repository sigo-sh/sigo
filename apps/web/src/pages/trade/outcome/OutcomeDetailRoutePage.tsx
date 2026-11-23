/**
 * OutcomeDetailRoutePage —— `/outcomes/<slug>` 路由装配（SIGLA-1361）。
 *
 * 宽屏（>1000px）没有这个页面：官方窄屏专属，这里立即 replace 回 `/trade/<slug>`（ADR-0162 /
 * SIGLA-974 不变）。窄屏按 slug 在 universe 里查市场；查不到（已下架 / 旧格式）回 `/outcomes`
 * 列表，与交易页 `OutcomeSlugResolution` 同一条官方行为（CONTEXT.md §OutcomeSlug）。
 */
import { useEffect } from "react";
import { getRouteApi } from "@tanstack/react-router";

import { useOutcomeNavigationTarget } from "@sigla/outcome";
import { selectOutcomeCoin } from "@sigla/outcome/shell";
import { ACTIVE_MARKET_DATA_DEMAND } from "@sigla/shared-kernel";
import { Skeleton } from "@sigla/uikit/ui/skeleton";

import { useNavigate } from "@/platform/routing/useNavigate";
import { PERP_COMPACT_MAX_WIDTH, useIsViewportAtMost } from "@/platform/trade/useTradeLayoutMode";

import { OutcomeDeployerDisclaimer } from "./deployer-disclaimer/OutcomeDeployerDisclaimer";
import { OutcomeDetailPage } from "./OutcomeDetailPage";

const routeApi = getRouteApi("/$locale/outcomes_/$slug");

function OutcomeDetailSkeleton() {
  return (
    <main className="bg-background min-h-[calc(100vh-var(--app-header-h,0px))] overflow-auto">
      <div className="mx-auto flex max-w-[1280px] flex-col gap-4 px-[22px] py-5">
        <Skeleton className="h-4 w-32" />
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="rounded-container h-[160px] w-full" />
      </div>
    </main>
  );
}

export function OutcomeDetailRoutePage(): React.ReactElement | null {
  const { slug } = routeApi.useParams();
  const navigate = useNavigate();
  const isNarrow = useIsViewportAtMost(PERP_COMPACT_MAX_WIDTH);
  const { target, isLoading, isReady } = useOutcomeNavigationTarget(
    slug,
    ACTIVE_MARKET_DATA_DEMAND,
  );
  const unresolved = isReady && target === undefined;

  useEffect(() => {
    if (!isNarrow) {
      navigate(`/trade/${slug}`, { replace: true });
      return;
    }
    if (unresolved) {
      navigate("/markets?tab=outcome", { replace: true });
      return;
    }
    if (target !== undefined) {
      selectOutcomeCoin(target.slug, { replace: true });
    }
  }, [isNarrow, unresolved, target, slug, navigate]);

  if (!isNarrow || unresolved) return null;
  if (target === undefined) return isLoading ? <OutcomeDetailSkeleton /> : null;

  return (
    <>
      <OutcomeDetailPage
        market={target.market}
        onOpenOutcome={(openSlug) => navigate(`/trade/${openSlug}`)}
        onBackToList={() => navigate("/markets?tab=outcome")}
      />
      <OutcomeDeployerDisclaimer />
    </>
  );
}
