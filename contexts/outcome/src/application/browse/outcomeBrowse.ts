/**
 * outcomeBrowse — Outcome 浏览页的筛选 / 排序 / 分段投影（SIGLA-2165，
 * `docs/specs/2026-11-08-outcome-browse-design.md` §3 / §7）。
 *
 * 输入 {@link projectOutcomeCard} 产出的卡片列表 + 浏览条件，输出：
 * - All 视图：当前条件下的全量有序列表、Hero（成交量最高）、即将到期横滑、
 *   按分类分段（每段截前 N 张并标记还有更多）；
 * - 单分类视图：该分类的全量有序列表；
 * - 两种视图都带当前条件下有内容的可见分类与 deployer（venue）选项。
 *
 * 纯函数、React-free；搜索与成交量排序复用 `outcomeCard` 的既有口径，金融比较全程 BigNumber。
 */
import { outcomeLeadingChance } from "../../domain/calculators/outcomeChanceSummary";
import { outcomeVenues } from "../../domain/calculators/outcomeVenue";
import {
  OUTCOME_CATEGORY_ORDER,
  type OutcomeCategory,
} from "../../domain/metadata/outcomeCategory";
import {
  compareFeedConstructionOrder,
  outcomeCardMatchesQuery,
  rankOutcomeCardsByVolume,
  type OutcomeCard,
} from "./outcomeCard";

/** All 视图每个分类段默认展示的卡片数（对齐设计规格「每段前 3 张」）。 */
export const OUTCOME_BROWSE_SECTION_LIMIT = 3;

/** 分类筛选值：`all` = All 视图；其余为单分类视图。 */
export type OutcomeBrowseCategoryFilter = OutcomeCategory | "all";

/** 浏览条件；各字段缺省即不限制（`hideEmpty` 缺省为 true）。 */
export interface OutcomeBrowseFilters {
  /** 搜索词；口径同 {@link outcomeCardMatchesQuery}。 */
  readonly query?: string;
  /** 分类筛选；缺省 `all`。 */
  readonly category?: OutcomeBrowseCategoryFilter;
  /** Deployer / Venue 筛选；缺省不过滤。 */
  readonly venue?: string;
  /**
   * 是否隐藏零成交市场（24h 全部结果合计为 0），缺省 `true`。
   * 成交未知（实时市场数据未到，`selectorVolume24h` 为 `undefined`）不算零成交，不隐藏。
   */
  readonly hideEmpty?: boolean;
}

/** 排序方式：成交量降序 / 即将到期升序 / 领先项概率降序。 */
export type OutcomeBrowseSort = "volume" | "endingSoon" | "probability";

export interface OutcomeBrowseInput {
  readonly cards: ReadonlyArray<OutcomeCard>;
  readonly filters?: OutcomeBrowseFilters;
  /** 缺省 `volume`。 */
  readonly sort?: OutcomeBrowseSort;
  /** 当前时刻（epoch ms）；判定「即将到期」是否已过期用。 */
  readonly now: number;
  /** All 视图每段最多展示张数；缺省 {@link OUTCOME_BROWSE_SECTION_LIMIT}。 */
  readonly sectionLimit?: number;
}

export interface OutcomeBrowseSection {
  readonly category: OutcomeCategory;
  /** 该分类按当前排序截取后的卡片。 */
  readonly cards: ReadonlyArray<OutcomeCard>;
  /** 该分类是否还有未展示的卡片。 */
  readonly hasMore: boolean;
}

interface OutcomeBrowseProjectionBase {
  /**
   * 当前条件下有内容的分类，按 {@link OUTCOME_CATEGORY_ORDER} 排序。
   * 不受 `filters.category` 影响（选中某分类时分类 chips 不塌缩成一个），但尊重搜索 / venue / 零成交开关。
   */
  readonly visibleCategories: ReadonlyArray<OutcomeCategory>;
  /**
   * 当前条件下有内容的 deployer（venue）选项，升序。
   * 不受 `filters.venue` 影响（选中某 deployer 时下拉不塌缩成它自己），但尊重搜索 / 分类 / 零成交开关。
   */
  readonly venues: ReadonlyArray<string>;
}

export interface OutcomeBrowseAllProjection extends OutcomeBrowseProjectionBase {
  readonly kind: "all";
  /** 当前条件下的全量有序列表（与 `sections` 同一份筛选 / 排序，不截断）；平铺渲染的壳直接消费。 */
  readonly cards: ReadonlyArray<OutcomeCard>;
  /** 成交量最高的市场；无可见卡片时为 `null`。 */
  readonly hero: OutcomeCard | null;
  /** 有 `settlesAt` 且未过期的市场，按结算时间升序。 */
  readonly endingSoon: ReadonlyArray<OutcomeCard>;
  /** 按分类分段，空分类不出段。 */
  readonly sections: ReadonlyArray<OutcomeBrowseSection>;
}

export interface OutcomeBrowseCategoryProjection extends OutcomeBrowseProjectionBase {
  readonly kind: "category";
  readonly category: OutcomeCategory;
  /** 该分类按当前排序的全量列表（不截断）。 */
  readonly cards: ReadonlyArray<OutcomeCard>;
}

export type OutcomeBrowseProjection = OutcomeBrowseAllProjection | OutcomeBrowseCategoryProjection;

interface OutcomeBrowseFilterScope {
  readonly ignoreCategory?: boolean;
  readonly ignoreVenue?: boolean;
}

/** 零成交：全部 active 结果两侧 24h 合计为 0；成交未知（undefined）不当 0 用。 */
function isOutcomeCardEmpty(card: OutcomeCard): boolean {
  return card.selectorVolume24h?.isZero() ?? false;
}

function filterOutcomeCardsInScope(
  cards: ReadonlyArray<OutcomeCard>,
  filters: OutcomeBrowseFilters,
  scope: OutcomeBrowseFilterScope,
): OutcomeCard[] {
  const query = filters.query ?? "";
  const category = filters.category ?? "all";
  const hideEmpty = filters.hideEmpty ?? true;
  return cards.filter(
    (card) =>
      outcomeCardMatchesQuery(card, query) &&
      (scope.ignoreVenue === true || filters.venue === undefined || card.venue === filters.venue) &&
      (!hideEmpty || !isOutcomeCardEmpty(card)) &&
      (scope.ignoreCategory === true || category === "all" || card.categoryKey === category),
  );
}

/**
 * 按浏览条件过滤卡片：搜索 / 分类 / deployer / 零成交开关组合。默认隐藏零成交市场。
 * 返回新数组，不修改入参。
 */
export function filterOutcomeCards(
  cards: ReadonlyArray<OutcomeCard>,
  filters: OutcomeBrowseFilters = {},
): OutcomeCard[] {
  return filterOutcomeCardsInScope(cards, filters, {});
}

/** 有 `settlesAt` 且尚未过期（严格大于 `now`）才算「即将到期」。 */
function isUpcomingSettlement(card: OutcomeCard, now: number): boolean {
  return card.settlesAt !== undefined && card.settlesAt > now;
}

/**
 * 即将到期升序：无 `settlesAt` 与已过期的市场排末尾（它们都不再「即将到期」），
 * 同结算时刻按构造顺序（question 在前、id 升序）。
 */
function compareOutcomeCardsByEndingSoon(a: OutcomeCard, b: OutcomeCard, now: number): number {
  const aSettlesAt = isUpcomingSettlement(a, now) ? a.settlesAt : undefined;
  const bSettlesAt = isUpcomingSettlement(b, now) ? b.settlesAt : undefined;
  if (aSettlesAt === undefined && bSettlesAt === undefined) {
    return compareFeedConstructionOrder(a, b);
  }
  if (aSettlesAt === undefined) return 1;
  if (bSettlesAt === undefined) return -1;
  return aSettlesAt === bSettlesAt ? compareFeedConstructionOrder(a, b) : aSettlesAt - bSettlesAt;
}

/** 领先项概率降序；无概率沉底，同概率按构造顺序。 */
function compareOutcomeCardsByLeadingChance(a: OutcomeCard, b: OutcomeCard): number {
  const aChance = outcomeLeadingChance(a.chanceSummary);
  const bChance = outcomeLeadingChance(b.chanceSummary);
  if (aChance === undefined && bChance === undefined) {
    return compareFeedConstructionOrder(a, b);
  }
  if (aChance === undefined) return 1;
  if (bChance === undefined) return -1;
  const byChance = bChance.comparedTo(aChance) ?? 0;
  return byChance === 0 ? compareFeedConstructionOrder(a, b) : byChance;
}

/**
 * 按指定方式排序。成交量沿用 `rankOutcomeCardsByVolume`（side 0 口径降序）；
 * 即将到期 / 概率的并列与缺值按构造顺序兜底，保证输出稳定。返回新数组。
 */
export function rankOutcomeCards(
  cards: ReadonlyArray<OutcomeCard>,
  by: OutcomeBrowseSort,
  now: number,
): OutcomeCard[] {
  switch (by) {
    case "volume":
      return rankOutcomeCardsByVolume(cards);
    case "endingSoon":
      return [...cards].sort((a, b) => compareOutcomeCardsByEndingSoon(a, b, now));
    case "probability":
      return [...cards].sort(compareOutcomeCardsByLeadingChance);
  }
}

function resolveSectionLimit(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return OUTCOME_BROWSE_SECTION_LIMIT;
  return Math.max(0, Math.trunc(limit));
}

/**
 * 浏览投影：过滤 → 排序 → 按视图形状组装。All 视图按分类分段；单分类视图返回全量有序列表。
 */
export function projectOutcomeBrowse(input: OutcomeBrowseInput): OutcomeBrowseProjection {
  const { cards, filters = {}, sort = "volume", now } = input;
  const category = filters.category ?? "all";

  // 可见分类 / deployer 选项各自忽略自己的筛选轴，但尊重其他条件与零成交开关。
  const cardsForCategories = filterOutcomeCardsInScope(cards, filters, { ignoreCategory: true });
  const visibleCategories = OUTCOME_CATEGORY_ORDER.filter((candidate) =>
    cardsForCategories.some((card) => card.categoryKey === candidate),
  );
  const cardsForVenues = filterOutcomeCardsInScope(cards, filters, { ignoreVenue: true });
  const venues = outcomeVenues(cardsForVenues);

  const scopedCards = filterOutcomeCardsInScope(cards, filters, {});
  const rankedCards = rankOutcomeCards(scopedCards, sort, now);

  if (category !== "all") {
    return {
      kind: "category",
      category,
      cards: rankedCards,
      visibleCategories,
      venues,
    };
  }

  const sectionLimit = resolveSectionLimit(input.sectionLimit);
  const sections: OutcomeBrowseSection[] = [];
  for (const candidate of OUTCOME_CATEGORY_ORDER) {
    const categoryCards = rankedCards.filter((card) => card.categoryKey === candidate);
    if (categoryCards.length === 0) continue;
    sections.push({
      category: candidate,
      cards: categoryCards.slice(0, sectionLimit),
      hasMore: categoryCards.length > sectionLimit,
    });
  }

  const endingSoon = scopedCards
    .filter((card) => isUpcomingSettlement(card, now))
    .sort((a, b) => compareOutcomeCardsByEndingSoon(a, b, now));

  return {
    kind: "all",
    cards: rankedCards,
    hero: rankOutcomeCardsByVolume(scopedCards)[0] ?? null,
    endingSoon,
    sections,
    visibleCategories,
    venues,
  };
}
