/**
 * cryptoFacets — crypto surface 侧栏的**壳侧 curated 策展清单**（PRD D5，票 05）。
 *
 * 分层（ADR-0010/0049）：facet 的**展示**（labels / icons / 顺序 / 分组 / 显示哪几档）是壳的 UI 策展，住这里；
 * 内核 `@sigla/prediction` 只认 `tag_slug` 字符串（`CRYPTO_*_SLUGS` 分类学回答「这个 slug 属哪个 facet 维」，
 * 本清单回答「把它标成啥、配啥图标、排第几」）。slug 全经 findings/02 对实况 gamma 实测坐实（board 组本轮
 * 仅 `pre-market` 有真实可查 tag，其余 targets/institutions/industry/protocol-metrics 剔除）。
 *
 * 图标是 lucide 组件（客户端）——本清单仅被 CryptoSurface 客户端组件消费，不进 server-reachable 路由 head。
 */
import {
  Bitcoin,
  Calendar,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  Clock,
  Coins,
  Rocket,
  Timer,
  Zap,
  type LucideIcon,
} from "lucide-react";

export type CryptoFacetGroup = "cadence" | "coin" | "board";

export interface CryptoFacetItem {
  /** Gamma tag slug（= URL path 段 + BFF facet 参 + 计数键）。不翻译的 API 常量。 */
  readonly slug: string;
  readonly group: CryptoFacetGroup;
  readonly icon: LucideIcon;
}

/** cadence 组（窗口从短到长，照官网侧栏顺序）。 */
const CADENCE_FACETS: readonly CryptoFacetItem[] = [
  { slug: "5M", group: "cadence", icon: Zap },
  { slug: "15M", group: "cadence", icon: Timer },
  { slug: "1H", group: "cadence", icon: Clock },
  { slug: "4h", group: "cadence", icon: Clock },
  { slug: "daily", group: "cadence", icon: CalendarDays },
  { slug: "weekly", group: "cadence", icon: Calendar },
  { slug: "monthly", group: "cadence", icon: CalendarRange },
  { slug: "yearly", group: "cadence", icon: CalendarClock },
];

/** coin 组（照官网 curated coin 档；`Bitcoin` 有专属 lucide，其余用通用 `Coins`）。 */
const COIN_FACETS: readonly CryptoFacetItem[] = [
  { slug: "bitcoin", group: "coin", icon: Bitcoin },
  { slug: "ethereum", group: "coin", icon: Coins },
  { slug: "solana", group: "coin", icon: Coins },
  { slug: "xrp", group: "coin", icon: Coins },
  { slug: "dogecoin", group: "coin", icon: Coins },
  { slug: "bnb", group: "coin", icon: Coins },
  { slug: "microstrategy", group: "coin", icon: Coins },
];

/** board / 子版块组（本轮仅 pre-market 可查，findings/02）。 */
const BOARD_FACETS: readonly CryptoFacetItem[] = [
  { slug: "pre-market", group: "board", icon: Rocket },
];

/** 全部单选 facet 档，按侧栏渲染顺序（cadence → coin → board）。 */
export const CRYPTO_FACETS: readonly CryptoFacetItem[] = [
  ...CADENCE_FACETS,
  ...COIN_FACETS,
  ...BOARD_FACETS,
];

/** 侧栏「All」哨兵（= 无 facet 选择，URL 无 facet 段；对应 BFF `facets.all` 计数）。 */
export const CRYPTO_FACET_ALL_SLUG = "all";

/** 三个分组的渲染顺序（侧栏用分隔线隔开）。 */
export const CRYPTO_FACET_GROUPS: readonly CryptoFacetGroup[] = ["cadence", "coin", "board"];

const FACET_SLUG_SET = new Set<string>(CRYPTO_FACETS.map((f) => f.slug));

/** URL path 段是否为合法 crypto facet slug（非法 → 落「全部」，侧栏常驻可切走）。 */
export function isCryptoFacetSlug(slug: string | undefined): boolean {
  return slug !== undefined && FACET_SLUG_SET.has(slug);
}
