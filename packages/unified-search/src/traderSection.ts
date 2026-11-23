// 交易员结果的分组投影（ADR-0251）：只回答「这一档意图下该显示几条、要不要 See all」，
// 不认 React / 路由 / 行组件，两壳各自把同样的结果映射成自己的列表件。
//
//   text     —— 最多 3 条 + See all（展开后出 server 返回的全部）；
//   users    —— `@` 只搜人，全部显示，没有 See all；
//   address  —— 只有一张直达卡；
//   empty    —— 不出交易员（空态归推荐票）。
import type { SearchIntent } from "./searchIntent";

/** 文本搜索下 Traders 分组默认露出条数；完整列表点 See all 展开。 */
export const TRADER_GROUP_LIMIT = 3;

export interface TraderSection<Row> {
  /** 该档意图下要渲染的行；`address` 时最多一张。 */
  readonly rows: ReadonlyArray<Row>;
  /** server 返回的匹配总数。 */
  readonly total: number;
  /** 是否显示 See all（文本下超过 3 条且尚未展开）。 */
  readonly showSeeAll: boolean;
}

export interface TraderSectionInput<Row> {
  readonly intent: SearchIntent;
  readonly rows: ReadonlyArray<Row>;
  /** 用户已点过 See all；只对 text 意图生效。 */
  readonly expanded: boolean;
}

export function projectTraderSection<Row>({
  intent,
  rows,
  expanded,
}: TraderSectionInput<Row>): TraderSection<Row> {
  switch (intent.kind) {
    case "empty":
      return { rows: [], total: 0, showSeeAll: false };
    case "users":
      return { rows, total: rows.length, showSeeAll: false };
    case "address":
      return { rows: rows.slice(0, 1), total: Math.min(rows.length, 1), showSeeAll: false };
    case "text": {
      const showSeeAll = !expanded && rows.length > TRADER_GROUP_LIMIT;
      return {
        rows: expanded ? rows : rows.slice(0, TRADER_GROUP_LIMIT),
        total: rows.length,
        showSeeAll,
      };
    }
  }
}
