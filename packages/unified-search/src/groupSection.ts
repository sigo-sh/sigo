// Groups 结果的分组投影（ADR-0284 §4）：统一搜索里 Markets → Traders → Groups → Ask Bot，
// Groups 最多露 3 条 + See all。与 Traders 不同，See all 不原地展开，而是进带查询词的群目录页
//（ADR-0284 §5），所以投影只给「要几条、要不要 See all、目录页该带什么查询」。
//
//   text     —— 最多 3 条 + See all；
//   users    —— `@` 只搜人，没有 Groups；
//   address  —— 地址直达卡，没有 Groups；
//   empty    —— 空态不出 Groups。
import type { SearchIntent } from "./searchIntent";

/** 文本搜索下 Groups 分组默认露出条数（与 Traders 同一个上限语义，ADR-0284 §4）。 */
export const GROUP_GROUP_LIMIT = 3;

/** 群搜索的最小查询长度（与交易员搜索同一个下限，ADR-0284 §4）。 */
export const GROUP_SEARCH_MIN_QUERY_LENGTH = 2;

export interface GroupSection<Row> {
  /** 该档意图下要渲染的行。 */
  readonly rows: ReadonlyArray<Row>;
  /** server 返回的匹配总数。 */
  readonly total: number;
  /** 是否显示 See all（文本下超过 3 条）。 */
  readonly showSeeAll: boolean;
  /** See all 要跳的群目录页查询词；不显示 See all 时为 null。 */
  readonly seeAllQuery: string | null;
}

export function projectGroupSection<Row>(
  intent: SearchIntent,
  rows: ReadonlyArray<Row>,
): GroupSection<Row> {
  if (intent.kind !== "text") return { rows: [], total: 0, showSeeAll: false, seeAllQuery: null };
  const visible = rows.slice(0, GROUP_GROUP_LIMIT);
  const showSeeAll = rows.length > GROUP_GROUP_LIMIT;
  return {
    rows: visible,
    total: rows.length,
    showSeeAll,
    seeAllQuery: showSeeAll ? intent.query : null,
  };
}
