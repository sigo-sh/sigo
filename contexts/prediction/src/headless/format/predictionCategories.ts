import {
  isSurfaceKey,
  type SurfaceKey,
} from "../../domain/calculators/browse/predictionSurfaceRegistry";

/**
 * predictionCategories — 一级导航的策展分类清单（prediction-top-nav ticket 02；SIG-160 起两壳共用，经 `/shell` 门发布）。
 *
 * 分层（ADR-0010/0049）：分类**清单 / 顺序**两壳必须一致，住 context（原先 web / mobile 各一份副本）。数据来源定案见 wayfinder
 * ticket 01（导航非接口返回、hardcode config）。顺序照设计稿 `PRED_CATS`（去 Breaking，ticket 03）。
 *
 * ⚠️ **不再有 key → `tag_slug` 映射**（ADR-0085 D3 删）：那张表唯一的消费者是 `useTrendingEvents` 的
 * `tagSlug` 参，而十一个 key 今天全是 bespoke / facet surface ⇒ 那条调用点必然同时 `enabled:false`，
 * 分支从没执行过。每个面的 gamma tag 口径今天各自住在 `predictionSurfaceRegistry`（内核侧）。
 *
 * server-safe 纯数据（无 JSX / 无 Lingui / 无 React）——路由 `validateSearch` 直接 import（同 portfolio tab 先例）。
 * label 与分类头文案（i18n）在 `categoryCopy.ts`，别下沉到本文件。
 */

/** Trending 默认态：URL 无 `category` 参 → 不按分类过滤（现有 `order=volume24hr` 热门查询）。 */
export const TRENDING_CATEGORY_KEY = "trending";

/**
 * 常青 tag 分类的 URL key（= `?category=` 值 + Tabs value）。Trending 不在此列——它 = 无参默认。
 * key 多数即 gamma tag slug，仅 `economics`/`culture` label≠slug（口径在内核 `predictionSurfaceRegistry`）。
 * 顺序大体镜像官网顶栏（politics 打头）；`politics`/`finance` 是 ADR-0077 批量新增的 root-universe 面入口。
 */
export const PREDICTION_CATEGORY_KEYS = [
  "politics",
  "crypto",
  "economics",
  "finance",
  "tech",
  "sports",
  "esports",
  "culture",
  "iran",
  "geopolitics",
  "weather",
] as const;

export type PredictionCategoryKey = (typeof PREDICTION_CATEGORY_KEYS)[number];

/** 导航条上能选中的全部 key = 8 个 tag 分类 + Trending（文案 map 按它穷尽打型）。 */
export type CategoryNavKey = PredictionCategoryKey | typeof TRENDING_CATEGORY_KEY;

const CATEGORY_KEY_SET = new Set<string>(PREDICTION_CATEGORY_KEYS);

/** URL 里的 category 参是否合法 tag 分类；非法 / "trending" / 缺省一律回落 Trending（无参）。 */
export function isPredictionCategoryKey(value: unknown): value is PredictionCategoryKey {
  return typeof value === "string" && CATEGORY_KEY_SET.has(value);
}

/** mobile 一级分类条的全序：Trending 打头，后接 tag 分类。 */
export const PREDICTION_CATEGORIES = [TRENDING_CATEGORY_KEY, ...PREDICTION_CATEGORY_KEYS] as const;

export type PredictionCategory = (typeof PREDICTION_CATEGORIES)[number];

/** 该分类走不走 registry 通用面（收窄成 `SurfaceKey` 供 `useSurfaceEvents` 用）；trending 无通用面 → null。 */
export function registrySurfaceKey(category: PredictionCategory): SurfaceKey | null {
  return isSurfaceKey(category) ? category : null;
}
