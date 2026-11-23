/**
 * gameRowGroups —— 行式赛事面的**分组与组内定序**（PRD F1/F2/F3，票 02）。
 *
 * 🔴 **全落壳、domain 零改动**：分组维度是「这个面此刻该按哪一维读」这类展示决策（联赛档已锁定联赛 ⇒
 * 按联赛分恒 1 组、零信息），而两个分组键（`leagueSlug` / `startTimeIso`）早就在读模型上。
 *
 * 纯函数、无 React——组件只负责把结果渲出来。
 */
import type { GamePredictionCardView } from "@sigla/prediction";
import { LIVE_FACET_SLUG } from "@sigla/prediction/shell";

/** 分组维度：按联赛 / 按开赛日期。 */
export type GameRowGroupBy = "league" | "date";

export interface GameRowGroup {
  /** 组身份（联赛 slug 或本地日期键）；**空串 = 归不了组**（无联赛归属 / 无开赛时刻），恒排最后。 */
  readonly key: string;
  /** 该组联赛 slug（`by === "league"` 时）——壳查 curated 字典拿显示名；否则 null。 */
  readonly leagueSlug: string | null;
  /** 该组代表日期的 ISO（`by === "date"` 时 = 组内首场的开赛时刻）；否则 null。 */
  readonly dateIso: string | null;
  /** 组内的行，已按开赛时刻升序。 */
  readonly cards: readonly GamePredictionCardView[];
}

/**
 * 当前档 → 分组维度（PRD F1）：**联赛档按日期**（档本身已锁定联赛，再按联赛分恒 1 组）、
 * **`All` 与 `Live` 档按联赛**（跨联赛才有信息量；`Live` 按日期还会冒出「未来日期」组，
 * 因为 `live=true` 的候选集混着预开赛的脏行）。
 *
 * esports 与 sports 同构：那边的「联赛」就是项目 tag（`counter-strike-2` / `dota-2`）。
 */
export function resolveGameRowGroupBy(facet: string | undefined): GameRowGroupBy {
  return facet === undefined || facet === LIVE_FACET_SLUG ? "league" : "date";
}

/**
 * 行流 → 分组（**空组不存在**：组从数据派生，没有预先建好的档位）。
 *
 * 组间序：按联赛分 = 侧栏名册序（不在册 / 无归属的落最后，保原有成交量序）；按日期分 = 日期升序
 * （无开赛时刻的落最后）。组内序见 `sortByStartTime`。
 */
export function groupGameRows(
  cards: readonly GamePredictionCardView[],
  by: GameRowGroupBy,
  leagueOrder: readonly string[],
): readonly GameRowGroup[] {
  const buckets = new Map<string, GamePredictionCardView[]>();
  for (const card of cards) {
    const key = by === "league" ? (card.leagueSlug ?? "") : localDateKey(card.startTimeIso);
    const bucket = buckets.get(key);
    if (bucket) bucket.push(card);
    else buckets.set(key, [card]);
  }

  const groups = [...buckets].map(([key, bucket]) => {
    const sorted = sortByStartTime(bucket);
    return {
      key,
      leagueSlug: by === "league" && key !== "" ? key : null,
      // 日期组的标签从**组内首场**取（同组同一天，取哪一场都一样；键与标签同源，不会各算各的）
      dateIso: by === "date" ? (sorted[0]?.startTimeIso ?? null) : null,
      cards: sorted,
    } satisfies GameRowGroup;
  });

  return groups.sort((a, b) => compareGroups(a, b, by, leagueOrder));
}

/**
 * 组内按**开赛时刻升序**；缺 `startTime` 落尾；并列回落服务端序（`Array.prototype.sort` 稳定）。
 *
 * ⛔ **不做 live 优先**：那需要 `now`，排序键一旦依赖时钟，同一份数据在两次渲染间就会自己重排。
 */
function sortByStartTime(
  cards: readonly GamePredictionCardView[],
): readonly GamePredictionCardView[] {
  return [...cards].sort((a, b) => startMs(a.startTimeIso) - startMs(b.startTimeIso));
}

/** 开赛时刻 → 毫秒；缺失 / 非法 → `+Infinity`（落尾）。 */
function startMs(iso: string | null): number {
  if (iso === null) return Number.POSITIVE_INFINITY;
  const ms = new Date(iso).getTime();
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms;
}

/**
 * **本地时区**的日期键（`2026-08-07`）——「今天有哪些场」是按用户所在时区读的，用 UTC 切会把
 * 当地晚间的比赛甩到第二天那一组。
 */
function localDateKey(iso: string | null): string {
  if (iso === null) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const month = `${date.getMonth() + 1}`.padStart(2, "0");
  const day = `${date.getDate()}`.padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** 归不了组的（`key === ""`）恒最后；其余按维度定序。 */
function compareGroups(
  a: GameRowGroup,
  b: GameRowGroup,
  by: GameRowGroupBy,
  leagueOrder: readonly string[],
): number {
  if (a.key === "" || b.key === "") return a.key === "" ? 1 : -1;
  if (by === "date") return a.key < b.key ? -1 : 1;
  return leagueRank(a.key, leagueOrder) - leagueRank(b.key, leagueOrder);
}

/** 侧栏名册里的位次；不在册 → 排在全部在册档之后（相互之间保成交量序，靠 sort 稳定性）。 */
function leagueRank(slug: string, leagueOrder: readonly string[]): number {
  const index = leagueOrder.indexOf(slug);
  return index === -1 ? leagueOrder.length : index;
}

/**
 * 日期组的组头标题（`Fri, Aug 7`）。与 `localDateKey` 同住一个文件是有意的：**键与标签必须同源**，
 * 分在一组的行印的就是这一天。无 / 非法 → null（组头退化成只印件数，不造假日期）。
 */
export function formatGameGroupDate(iso: string | null): string | null {
  if (iso === null) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(date);
}
