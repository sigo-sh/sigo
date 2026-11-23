// 账户历史表窗口反馈的判据（SIGLA-517）—— 纯函数与形状，与渲染分开住：
// 组件文件里混非组件导出会让 Fast Refresh 保不住组件状态（react-doctor/only-export-components）。

export interface AccountActivityWindowModel {
  /** 过滤后的匹配总数（未截断）。 */
  readonly matchingCount: number;
  /** 该表当前是否有生效筛选。 */
  readonly hasActiveFilters: boolean;
  /** 未过滤前该表有多少行——用来区分「筛没了」与「本来就没有」。 */
  readonly totalCount: number;
  readonly onClearFilters: () => void;
}

/**
 * 「筛完零命中」：有生效筛选、原本有行、筛完没了。
 * 账户本来就没有历史时不成立——那种情况清掉筛选也变不出行来，给清除入口只会误导。
 */
export function isFilteredEmpty(model: AccountActivityWindowModel): boolean {
  return model.hasActiveFilters && model.totalCount > 0 && model.matchingCount === 0;
}
