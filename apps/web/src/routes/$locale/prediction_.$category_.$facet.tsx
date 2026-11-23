import { createFileRoute, redirect } from "@tanstack/react-router";

import { isPredictionCategoryKey } from "@sigla/prediction/shell";

import {
  normalizePredictionSearchSort,
  normalizePredictionSearchStatus,
  normalizePredictionType,
  normalizeQuery,
  optionalPredictionSearchSort,
  optionalPredictionSearchStatus,
} from "@/pages/prediction/browse/predictionSearch";

interface PredictionFacetSearch {
  readonly q: string | undefined;
  readonly type: string | undefined;
  readonly sort?: ReturnType<typeof normalizePredictionSearchSort> | undefined;
  readonly status?: ReturnType<typeof normalizePredictionSearchStatus> | undefined;
}

/**
 * `/prediction/$category/$facet` —— 侧栏单选 facet 落地面（ticket 04 路由 + ticket 05 渲染）。
 *
 * 目前仅 crypto 有 bespoke facet 侧栏（ticket 05/06）；其余分类无 facet 维。`beforeLoad` 守卫：
 * `$category` 非已知分类 → 302 到 `/prediction/markets/<slug>`（旧详情深链兜底，与 1 段路由一致）。
 * facet 本身的合法性由渲染层（CryptoSurface）判：未知 facet 落「全部」，不在路由层硬拒（侧栏常驻可切走）。
 */
export const Route = createFileRoute("/$locale/prediction_/$category_/$facet")({
  validateSearch: (search): PredictionFacetSearch => ({
    q: normalizeQuery(search["q"]),
    type: normalizePredictionType(search["type"]),
    sort: optionalPredictionSearchSort(normalizePredictionSearchSort(search["sort"])),
    status: optionalPredictionSearchStatus(normalizePredictionSearchStatus(search["status"])),
  }),
  beforeLoad: ({ params }) => {
    if (!isPredictionCategoryKey(params.category)) {
      // eslint-disable-next-line @typescript-eslint/only-throw-error -- TanStack Router 约定：throw redirect() 触发跳转
      throw redirect({
        to: "/$locale/prediction/markets/$eventSlug",
        params: { locale: params.locale, eventSlug: params.category },
      });
    }
  },
});
